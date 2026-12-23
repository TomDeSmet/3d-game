import * as THREE from 'three';
import type { Hex } from '../hex/hexMath';
import { FIGURE_HEIGHT, GRAB_POINT, HIP_Y, createRig, type Joints } from './rig';
import { Pendulum } from './pendulum';

export { FIGURE_HEIGHT, GRAB_POINT };

/**
 * Hand speed (m/s) at release below which the adventurer always lands on his
 * feet, and above which he always trips onto his belly. In between, the chance
 * ramps up smoothly.
 */
export const FACEPLANT_SPEED = { safe: 0.25, certain: 0.7 } as const;
/** How fast (1/s) the remembered hand speed fades once the hand slows down. */
const SHAKE_DECAY = 4;

export type FigureEvent =
  /** Snatched up by the hand. */
  | 'pickup'
  /** Feet touch the snow after a drop. */
  | 'land'
  /** Belly hits the snow. */
  | 'impact'
  /** Lifts his head out of the snow and swears. */
  | 'swear'
  /** Back on his feet, dusting off the snow. */
  | 'grumble';

export type FigureMode = 'idle' | 'carried' | 'falling' | 'landing' | 'faceplant';

export interface FigureOptions {
  random?: () => number;
  onEvent?(event: FigureEvent): void;
}

export interface Figure {
  readonly object: THREE.Group;
  /** The tile the figure currently stands on (or is heading to). */
  readonly tile: Hex;
  readonly mode: FigureMode;
  /** Sets the tile and snaps the figure, standing idle, to `at` (the snow at the tile's centre). */
  placeOn(tile: Hex, at: THREE.Vector3): void;
  /** Sets the tile without moving the figure. */
  setTile(tile: Hex): void;
  /** World position of the backpack loop the hand pinches. */
  grabPoint(target: THREE.Vector3): THREE.Vector3;
  /** World position just above the hat, for the speech bubble. */
  headTop(target: THREE.Vector3): THREE.Vector3;
  /** Starts dangling from the hand; follow up with `carry` every time the hand moves. */
  pickUp(): void;
  /** Moves the point the figure hangs from (world space). */
  carry(anchor: THREE.Vector3): void;
  /**
   * Lets go: the figure falls onto `at` (the snow at a tile centre). With `arc`
   * it is tossed back in a hop instead of dropping straight down.
   */
  drop(at: THREE.Vector3, arc?: boolean): void;
  /** Forces (true) or forbids (false) the belly flop on the next landing; null = decided by how hard he was moved. */
  forceFaceplant: boolean | null;
  /** How deep (metres) the figure is sunk into the snow while on the ground. */
  sink: number;
  /** Advances the animation; dt in seconds. */
  update(dt: number): void;
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Poses: a flat set of joint angles (radians) and offsets (mm).

const CHANNELS = [
  'tumble', 'tumbleY', 'hipsY', 'hipsX', 'hipsZ', 'spineX', 'spineY', 'spineZ', 'neckX', 'neckY', 'neckZ',
  'shLX', 'shLY', 'shLZ', 'elL', 'shRX', 'shRY', 'shRZ', 'elR',
  'legLX', 'legLZ', 'kneeL', 'ankleL', 'legRX', 'legRZ', 'kneeR', 'ankleR',
  'brow', 'blink', 'mouth',
] as const;
type Channel = (typeof CHANNELS)[number];
type Pose = Record<Channel, number>;
type PartialPose = Partial<Pose>;

/** Standing relaxed, the lantern held out a little in the left hand. */
const REST: Pose = Object.assign(Object.fromEntries(CHANNELS.map((c) => [c, 0])) as Pose, {
  shLX: -0.3,
  shLZ: 0.16,
  elL: -0.85,
  shRZ: -0.16,
  elR: -0.2,
});

const pose = (p: PartialPose): Pose => ({ ...REST, ...p });

function lerpPose(a: Pose, b: Pose, t: number, out: Pose): Pose {
  for (const c of CHANNELS) out[c] = a[c] + (b[c] - a[c]) * t;
  return out;
}

/** Overrides the channels in `p` on top of `base`, weighted by `w`. */
function mix(base: Pose, p: PartialPose, w: number): Pose {
  const out = { ...base };
  for (const k in p) {
    const c = k as Channel;
    out[c] = base[c] + (p[c]! - base[c]) * w;
  }
  return out;
}

const { sin, abs, max, min, PI } = Math;
const pos = (x: number) => max(0, x);
const clamp01 = (x: number) => min(1, max(0, x));
const smooth = (x: number) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
/** Foot rotation that keeps the sole flat for a given hip swing and knee bend. */
const flat = (legX: number, knee: number) => -(legX + knee);

// --- Idle.

function idleBase(t: number): Pose {
  const b = sin((t * 2 * PI) / 3.4);
  const sway = sin(t * 0.6);
  return pose({
    hipsY: 0.08 * b,
    hipsZ: 0.025 * sway,
    legLZ: -0.025 * sway,
    legRZ: -0.025 * sway,
    spineX: -0.015 * b,
    spineZ: -0.02 * sway,
    neckX: 0.02 * b + 0.04 * sin(t * 0.9),
    neckY: 0.18 * sin(t * 0.37) + 0.08 * sin(t * 0.83),
    shLZ: 0.16 + 0.02 * b,
    shRZ: -0.16 - 0.02 * b,
    shRX: 0.05 * sway,
  });
}

interface Fidget {
  name: string;
  duration: number;
  /** u: 0 → 1 over the fidget, t: seconds since it started. */
  pose(u: number, t: number): PartialPose;
}

/** Waiting movements while nobody touches him. */
export const FIDGETS: readonly Fidget[] = [
  {
    name: 'look around',
    duration: 3.4,
    pose: (u) => ({ neckY: 0.95 * sin(2 * PI * u), spineY: 0.25 * sin(2 * PI * u), neckX: -0.08 }),
  },
  {
    name: 'stretch and yawn',
    duration: 2.8,
    pose: (u) => {
      const k = smooth(u / 0.3) * (1 - smooth((u - 0.75) / 0.25));
      return {
        shLZ: 0.16 + 2.5 * k,
        shRZ: -0.16 - 2.5 * k,
        shLX: -0.3 + 0.1 * k,
        elL: -0.85 + 0.45 * k,
        elR: -0.2 - 0.2 * k,
        spineX: -0.18 * k,
        neckX: -0.45 * k,
        mouth: k,
        blink: k,
        hipsY: 0.35 * k,
        ankleL: 0.3 * k,
        ankleR: 0.3 * k,
      };
    },
  },
  {
    name: 'shiver',
    duration: 2.0,
    pose: (_u, t) => ({
      shLX: -0.45,
      shLZ: 0.1,
      shLY: -0.75 + 0.15 * sin(t * 18),
      elL: -1.75,
      shRX: -0.4,
      shRZ: -0.1,
      shRY: 0.75 - 0.15 * sin(t * 18 + 1),
      elR: -1.75,
      spineX: 0.12,
      neckX: 0.18,
      hipsY: -0.2,
      hipsZ: 0.04 * sin(t * 55),
      spineZ: 0.04 * sin(t * 55 + 1),
      brow: -0.3,
      mouth: 0.25,
    }),
  },
  {
    name: 'tap foot',
    duration: 2.6,
    pose: (_u, t) => ({
      legRX: -0.28,
      legRZ: -0.1,
      ankleR: 0.28 - 0.45 * pos(sin(t * 12)),
      shRZ: -0.8,
      shRX: 0.35,
      elR: -1.9,
      neckX: -0.05,
      neckY: -0.25,
      brow: 0.55,
    }),
  },
  {
    name: 'raise lantern',
    duration: 3.0,
    pose: (u) => ({
      shLX: -2.1,
      shLZ: 0.25,
      elL: -0.35,
      shRX: -2.3,
      shRZ: 0.55,
      elR: -2.1,
      neckY: 0.55 * sin(2 * PI * u) + 0.1,
      neckX: -0.15,
      spineX: 0.08,
      hipsY: 0.15,
    }),
  },
  {
    name: 'stamp feet',
    duration: 1.8,
    pose: (_u, t) => {
      const ph = t * 9;
      const l = pos(sin(ph));
      const r = pos(-sin(ph));
      return {
        legLX: -0.9 * l,
        kneeL: 1.4 * l,
        ankleL: flat(-0.9 * l, 1.4 * l),
        legRX: -0.9 * r,
        kneeR: 1.4 * r,
        ankleR: flat(-0.9 * r, 1.4 * r),
        hipsY: -0.15 * abs(sin(ph)),
        shRX: 0.45 * sin(ph),
        shLX: -0.3 - 0.3 * sin(ph),
        brow: -0.2,
        mouth: 0.3,
      };
    },
  },
  {
    name: 'adjust hat',
    duration: 1.8,
    pose: (u) => ({
      shRX: -2.5,
      shRZ: -0.35,
      elR: -1.6,
      neckX: 0.15,
      neckZ: -0.12 * sin(2 * PI * u),
    }),
  },
];

function stepping(t: number): PartialPose {
  const ph = t * 14;
  const l = pos(sin(ph));
  const r = pos(-sin(ph));
  return {
    legLX: -0.35 * l,
    kneeL: 0.7 * l,
    ankleL: flat(-0.35 * l, 0.7 * l),
    legRX: -0.35 * r,
    kneeR: 0.7 * r,
    ankleR: flat(-0.35 * r, 0.7 * r),
    hipsY: -0.1 * abs(sin(ph)),
  };
}

// --- Carried.

/** Pedalling and flailing in the air. */
function flail(t: number): Pose {
  const w = 15;
  return pose({
    legLX: -0.5 + 0.75 * sin(w * t),
    kneeL: max(0.05, 0.8 + 0.7 * sin(w * t + 1.6)),
    legRX: -0.5 + 0.75 * sin(w * t + PI),
    kneeR: max(0.05, 0.8 + 0.7 * sin(w * t + PI + 1.6)),
    ankleL: 0.3,
    ankleR: 0.3,
    shLZ: 1.3 + 0.5 * sin(11 * t),
    shLX: -0.7 + 0.5 * sin(11 * t + 1),
    elL: -0.7 + 0.3 * sin(13 * t),
    shRZ: -1.3 - 0.5 * sin(11 * t + 2),
    shRX: -0.7 + 0.5 * sin(11 * t + 3),
    elR: -0.7,
    neckX: 0.3,
    neckY: 0.2 * sin(3 * t),
    mouth: 0.7 + 0.3 * sin(20 * t),
    brow: -0.5,
  });
}

/** Given up: arms crossed, sulking, one foot tapping in the air. */
function sulk(t: number): Pose {
  return pose({
    shLX: -0.4,
    shLZ: 0.1,
    shLY: -0.8,
    elL: -1.8,
    shRX: -0.5,
    shRZ: -0.1,
    shRY: 0.8,
    elR: -1.7,
    legLX: 0.1 * sin(1.8 * t),
    kneeL: 0.25 + 0.1 * sin(1.8 * t),
    legRX: -0.1 * sin(1.8 * t),
    kneeR: 0.3,
    ankleR: 0.2 - 0.4 * pos(sin(10 * t)),
    ankleL: 0.25,
    neckY: 0.5,
    neckX: -0.1,
    brow: 1,
  });
}

// --- Falling and landing.

function falling(t: number): Pose {
  return pose({
    shLZ: 2.3 + 0.25 * sin(24 * t),
    shRZ: -2.3 - 0.25 * sin(24 * t + 1),
    shLX: -0.2,
    elL: -0.3,
    elR: -0.3,
    legLZ: 0.35,
    legRZ: -0.35,
    legLX: -0.4 + 0.4 * sin(22 * t),
    legRX: -0.4 - 0.4 * sin(22 * t),
    kneeL: 0.5,
    kneeR: 0.5,
    mouth: 1,
    brow: -0.6,
  });
}

const LANDING_S = 0.42;

function landing(u: number): Pose {
  const k = u < 0.2 ? easeOutCubic(u / 0.2) : 1 - smooth((u - 0.2) / 0.8);
  return pose({
    hipsY: -1.5 * k,
    legLX: -0.6 * k,
    kneeL: 1.2 * k,
    ankleL: flat(-0.6 * k, 1.2 * k),
    legRX: -0.6 * k,
    kneeR: 1.2 * k,
    ankleR: flat(-0.6 * k, 1.2 * k),
    spineX: 0.35 * k,
    neckX: -0.2 * k,
    shLZ: 0.16 + 0.9 * k,
    shRZ: -0.16 - 0.9 * k,
  });
}

// --- Belly flop: trip, fall flat, kick and swear, get up, dust off.

const FLAT = PI / 2;
export const FACEPLANT = { trip: 0.14, impact: 0.42, lookUp: 1.0, swear: 1.05, getUp: 2.2, dust: 3.0, end: 3.7 } as const;

/** Returns the segment name (for crossfading between segments) and its pose. */
function faceplant(T: number): [string, Pose] {
  const F = FACEPLANT;
  if (T < F.trip) {
    const k = T / F.trip;
    return ['trip', pose({ tumble: 0.25 * k * k, kneeL: 0.4 * k, kneeR: 0.25 * k, shLX: -0.6 * k, shRX: -0.6 * k, mouth: k, brow: -0.6 })];
  }
  if (T < F.impact) {
    const f = (T - F.trip) / (F.impact - F.trip);
    return [
      'fall',
      pose({
        tumble: 0.25 + (FLAT - 0.25) * f * f,
        shLX: -0.6 - 2.3 * f,
        shRX: -0.6 - 2.3 * f,
        shLZ: 0.35,
        shRZ: -0.35,
        elL: -0.2,
        elR: -0.2,
        legLZ: 0.12,
        legRZ: -0.12,
        mouth: 1,
        brow: -0.6,
      }),
    ];
  }
  if (T < F.lookUp) {
    const s = T - F.impact;
    const bounce = 0.09 * sin(min(1, s / 0.2) * PI) * (s < 0.2 ? 1 : 0);
    return [
      'splat',
      pose({
        tumble: FLAT - bounce,
        tumbleY: 0.4,
        shLX: -2.9,
        shRX: -2.9,
        shLZ: 0.5,
        shRZ: -0.5,
        elL: -0.1,
        elR: -0.1,
        legLZ: 0.15,
        legRZ: -0.15,
        kneeL: 0.3 * pos(sin(s * 6)),
        kneeR: 0.3 * pos(sin(s * 6 + 2)),
        blink: 1,
      }),
    ];
  }
  if (T < F.getUp) {
    const s = T - F.lookUp;
    return [
      'tantrum',
      pose({
        tumble: FLAT,
        tumbleY: 0.4,
        neckX: -0.85,
        shLX: 0.2 + 0.9 * pos(sin(s * 11)),
        shRX: 0.2 + 0.9 * pos(sin(s * 11 + PI)),
        shLZ: 0.35,
        shRZ: -0.35,
        elL: -0.7,
        elR: -0.7,
        kneeL: 0.9 + 0.8 * sin(s * 12),
        kneeR: 0.9 + 0.8 * sin(s * 12 + PI),
        brow: 1,
        mouth: 0.55 + 0.45 * sin(s * 22),
      }),
    ];
  }
  if (T < F.dust) {
    const g = smooth((T - F.getUp) / (F.dust - F.getUp));
    const crouch = sin(PI * g);
    return [
      'get up',
      pose({
        tumble: FLAT * (1 - g),
        tumbleY: 0.4 * (1 - g),
        legLX: -1.1 * crouch,
        kneeL: 1.5 * crouch,
        legRX: -0.9 * crouch,
        kneeR: 1.3 * crouch,
        shLX: -1.1 * (1 - g),
        shRX: -1.1 * (1 - g),
        elL: -0.3,
        elR: -0.3,
        neckX: -0.5 * (1 - g),
        brow: 1,
      }),
    ];
  }
  const s = T - F.dust;
  return [
    'dust off',
    pose({
      spineX: 0.25,
      neckX: 0.35,
      shLX: -0.8,
      shLZ: -0.2,
      elL: -1.3 + 0.35 * sin(s * 28),
      shRX: -0.7 + 0.2 * sin(s * 28 + 1),
      shRZ: 0.25,
      elR: -1.2,
      brow: 0.7,
      mouth: 0.15 + 0.15 * sin(s * 17),
    }),
  ];
}

// ---------------------------------------------------------------------------

function applyPose(j: Joints, p: Pose): void {
  j.tumble.rotation.x = p.tumble;
  j.tumble.position.y = p.tumbleY;
  j.hips.position.y = HIP_Y + p.hipsY;
  j.hips.rotation.set(p.hipsX, 0, p.hipsZ);
  j.spine.rotation.set(p.spineX, p.spineY, p.spineZ);
  j.neck.rotation.set(p.neckX, p.neckY, p.neckZ);
  j.shoulderL.rotation.set(p.shLX, p.shLY, p.shLZ);
  j.shoulderR.rotation.set(p.shRX, p.shRY, p.shRZ);
  j.elbowL.rotation.x = p.elL;
  j.elbowR.rotation.x = p.elR;
  j.legL.rotation.set(p.legLX, 0, p.legLZ);
  j.legR.rotation.set(p.legRX, 0, p.legRZ);
  j.kneeL.rotation.x = p.kneeL;
  j.kneeR.rotation.x = p.kneeR;
  j.ankleL.rotation.x = p.ankleL;
  j.ankleR.rotation.x = p.ankleR;
  j.browL.rotation.z = 0.45 * p.brow;
  j.browR.rotation.z = -0.45 * p.brow;
  j.browL.position.y = j.browR.position.y = 1.45 - 0.15 * p.brow;
  for (const eye of j.eyes) eye.scale.y = max(0.1, 1 - p.blink);
  j.mouth.scale.y = 0.15 + 0.9 * p.mouth;
}

const CROSSFADE_S = 0.16;
const UP = new THREE.Vector3(0, 1, 0);
/** Gravity for drops, in "miniature time" like the pendulum. */
const DROP_GRAVITY = 0.45;

export function createFigure(o: FigureOptions = {}): Figure {
  const random = o.random ?? Math.random;
  const emit = (e: FigureEvent) => o.onEvent?.(e);
  const rig = createRig();
  const { object, joints } = rig;

  let tile: Hex = { q: 0, r: 0 };
  let mode: FigureMode = 'idle';
  let modeTime = 0;
  let clock = 0;
  /** Facing angle around +y; 0 faces the camera (+z). */
  let yaw = 0;
  let yawTarget = 0;
  /** Where the feet rest while on the ground. */
  const rest = new THREE.Vector3();

  // Crossfading between pose sources.
  let sourceKey = 'idle';
  let fadeFrom: Pose = { ...REST };
  let fadeTime = CROSSFADE_S;
  const current: Pose = { ...REST };

  // Idle.
  let fidget: { def: Fidget; start: number } | null = null;
  let nextFidgetAt = 1.5 + random() * 2;
  let nextBlinkAt = 2 + random() * 3;
  let turnTime = 0;

  // Carried.
  const pendulum = new Pendulum(GRAB_POINT.length());
  const anchor = new THREE.Vector3();
  let agitation = 1;
  const lastAnchor = new THREE.Vector3();
  /** Recent peak hand speed, decaying; decides whether a drop trips him. */
  let shake = 0;

  // Falling.
  const dropFrom = new THREE.Vector3();
  const dropFromQ = new THREE.Quaternion();
  let dropDuration = 0.3;
  let dropArc = 0;

  // Face-plant.
  let plantYawFrom = 0;
  let plantYawTo = 0;
  const fired = new Set<FigureEvent>();

  const yawQ = new THREE.Quaternion();
  const scratchQ = new THREE.Quaternion();
  const scratchV = new THREE.Vector3();
  const scratchV2 = new THREE.Vector3();

  function setMode(m: FigureMode): void {
    mode = m;
    modeTime = 0;
    fired.clear();
  }

  function goIdle(turnToCamera: boolean): void {
    setMode('idle');
    fidget = null;
    nextFidgetAt = clock + 1.2 + random() * 2.5;
    if (turnToCamera) yawTarget = (random() - 0.5) * 0.9;
  }

  function land(): void {
    emit('land');
    const { safe, certain } = FACEPLANT_SPEED;
    const chance = smooth((shake - safe) / (certain - safe));
    const plant = figure.forceFaceplant ?? (chance > 0 && random() < chance);
    figure.forceFaceplant = null;
    if (plant) {
      setMode('faceplant');
      plantYawFrom = yaw;
      const side = random() < 0.5 ? -1 : 1;
      plantYawTo = yaw + side * (0.5 + random() * 0.6);
    } else {
      setMode('landing');
    }
  }

  function targetPose(dt: number): [string, Pose] {
    switch (mode) {
      case 'idle': {
        let p = idleBase(clock);
        const diff = yawTarget - yaw;
        if (abs(diff) > 0.03) {
          // Shuffle round to face the table edge again.
          yaw += Math.sign(diff) * min(abs(diff), 2.2 * dt);
          turnTime += dt;
          p = mix(p, stepping(turnTime), 1);
          fidget = null;
          nextFidgetAt = max(nextFidgetAt, clock + 1);
          return ['turn', p];
        }
        turnTime = 0;
        if (!fidget && clock >= nextFidgetAt) {
          let def = FIDGETS[Math.floor(random() * FIDGETS.length)];
          if (def === lastFidget) def = FIDGETS[(FIDGETS.indexOf(def) + 1) % FIDGETS.length];
          lastFidget = def;
          fidget = { def, start: clock };
        }
        if (fidget) {
          const t = clock - fidget.start;
          const u = t / fidget.def.duration;
          if (u >= 1) {
            fidget = null;
            nextFidgetAt = clock + 2 + random() * 3.5;
          } else {
            const env = smooth(u / 0.18) * (1 - smooth((u - 0.82) / 0.18));
            p = mix(p, fidget.def.pose(u, t), env);
          }
        }
        return ['idle', p];
      }
      case 'carried': {
        const excite = modeTime < 1.6 ? 1 : 0;
        const wanted = max(excite, clamp01(pendulum.speed / 0.07));
        agitation += (wanted - agitation) * (1 - Math.exp(-dt * (wanted > agitation ? 10 : 1.5)));
        return ['carried', lerpPose(sulk(modeTime), flail(modeTime), agitation, { ...REST })];
      }
      case 'falling':
        return ['falling', falling(modeTime)];
      case 'landing':
        return ['landing', landing(modeTime / LANDING_S)];
      case 'faceplant':
        return faceplant(modeTime);
    }
  }

  let lastFidget: Fidget | null = null;

  function placeObject(): void {
    switch (mode) {
      case 'carried': {
        yawQ.setFromAxisAngle(UP, yaw + 0.25 * sin(clock * 1.3) * (1 - agitation * 0.5));
        const restAxis = scratchV.copy(GRAB_POINT).applyQuaternion(yawQ).normalize();
        const hang = scratchV2.subVectors(anchor, pendulum.bob).normalize();
        scratchQ.setFromUnitVectors(restAxis, hang);
        object.quaternion.multiplyQuaternions(scratchQ, yawQ);
        object.position.copy(anchor).sub(scratchV.copy(GRAB_POINT).applyQuaternion(object.quaternion));
        break;
      }
      case 'falling': {
        const u = min(1, modeTime / dropDuration);
        const k = easeOutCubic(u);
        object.position.set(
          THREE.MathUtils.lerp(dropFrom.x, rest.x, k),
          THREE.MathUtils.lerp(dropFrom.y, rest.y, u * u) + dropArc * 4 * u * (1 - u),
          THREE.MathUtils.lerp(dropFrom.z, rest.z, k),
        );
        yawQ.setFromAxisAngle(UP, yaw);
        object.quaternion.slerpQuaternions(dropFromQ, yawQ, easeOutCubic(min(1, u * 1.6)));
        break;
      }
      case 'faceplant': {
        const k = smooth(modeTime / FACEPLANT.impact);
        yaw = THREE.MathUtils.lerp(plantYawFrom, plantYawTo, k);
        object.position.copy(rest);
        object.quaternion.setFromAxisAngle(UP, yaw);
        break;
      }
      default:
        object.position.copy(rest);
        object.quaternion.setFromAxisAngle(UP, yaw);
    }
    if (mode !== 'carried' && mode !== 'falling') object.position.y -= figure.sink;
  }

  /** Keeps the lantern hanging straight down whatever the arm does. */
  function hangLantern(): void {
    object.updateMatrixWorld(true);
    const parent = joints.lantern.parent!;
    parent.getWorldQuaternion(scratchQ).invert();
    joints.lantern.quaternion.copy(scratchQ).multiply(yawQ.setFromAxisAngle(UP, yaw));
  }

  const figure: Figure = {
    object,
    forceFaceplant: null,
    sink: 0,
    get tile() {
      return tile;
    },
    get mode() {
      return mode;
    },
    placeOn(h, at) {
      tile = h;
      figure.sink = 0;
      rest.copy(at);
      yaw = yawTarget = 0;
      goIdle(false);
      placeObject();
    },
    setTile(h) {
      tile = h;
    },
    grabPoint(target) {
      object.updateMatrixWorld(true);
      return object.localToWorld(target.copy(GRAB_POINT));
    },
    headTop(target) {
      object.updateMatrixWorld(true);
      return joints.neck.localToWorld(target.set(0, 10, 0));
    },
    pickUp() {
      figure.grabPoint(anchor);
      pendulum.reset(anchor, object.position);
      agitation = 1;
      shake = 0;
      lastAnchor.copy(anchor);
      fidget = null;
      setMode('carried');
      emit('pickup');
    },
    carry(a) {
      anchor.copy(a);
    },
    drop(at, arc = false) {
      rest.copy(at);
      dropFrom.copy(object.position);
      dropFromQ.copy(object.quaternion);
      const height = max(0, dropFrom.y - at.y);
      dropArc = arc ? 0.012 : 0;
      dropDuration = arc ? 0.45 : THREE.MathUtils.clamp(Math.sqrt((2 * height) / DROP_GRAVITY), 0.16, 0.5);
      setMode('falling');
    },
    update(dt) {
      dt = min(dt, 0.05);
      clock += dt;
      modeTime += dt;

      if (mode === 'carried') {
        if (dt > 0) shake = max(shake * Math.exp(-dt * SHAKE_DECAY), anchor.distanceTo(lastAnchor) / dt);
        lastAnchor.copy(anchor);
        pendulum.step(anchor, dt);
      }
      if (mode === 'falling' && modeTime >= dropDuration) land();
      if (mode === 'landing' && modeTime >= LANDING_S) goIdle(true);
      if (mode === 'faceplant') {
        const once = (e: FigureEvent, at: number) => {
          if (modeTime >= at && !fired.has(e)) {
            fired.add(e);
            emit(e);
          }
        };
        once('impact', FACEPLANT.impact);
        once('swear', FACEPLANT.swear);
        once('grumble', FACEPLANT.dust);
        if (modeTime >= FACEPLANT.end) goIdle(true);
      }

      const [key, target] = targetPose(dt);
      if (key !== sourceKey) {
        sourceKey = key;
        fadeFrom = { ...current };
        fadeTime = 0;
      }
      fadeTime += dt;
      lerpPose(fadeFrom, target, smooth(fadeTime / CROSSFADE_S), current);

      // Blinking, unless the pose already closes the eyes.
      if (clock >= nextBlinkAt) {
        if (clock >= nextBlinkAt + 0.13) nextBlinkAt = clock + 2 + random() * 3.5;
        else current.blink = max(current.blink, 1);
      }

      applyPose(joints, current);
      placeObject();
      hangLantern();
      // Lantern flicker.
      rig.lanternLight.intensity = 0.0009 * (0.9 + 0.1 * sin(clock * 23) * sin(clock * 7.3));
    },
    dispose: rig.dispose,
  };
  // Pose the rig once so it is not in a T-pose before the first frame.
  applyPose(joints, current);
  return figure;
}
