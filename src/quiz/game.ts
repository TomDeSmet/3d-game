import * as THREE from 'three';
import type { Board } from '../board/board';
import { hexEquals, startTile, type Hex } from '../hex/hexMath';
import { FIGURE_HEIGHT, type Figure } from '../piece/figure';
import type { SnowPuffs } from '../piece/snowPuff';
import type { SpeechBubble } from '../ui/speechBubble';
import { createBear } from './bear';
import { createBlizzard } from './blizzard';
import { createCandyPot } from './candyPot';
import { createConfetti } from './confetti';
import { answerPoints } from '../score/score';
import { makePath, makeStep, type Step } from './quiz';

/**
 * Runs the times-table treasure hunt on the board: shows the exercise under the
 * figure and the candidate answers on the neighbouring tiles, judges each drop
 * and plays the reward (confetti) or the penalty (sinking into the snow or a
 * bear's whack, then back to the previous tile).
 */

/** How deep the figure sinks for a wrong answer: about up to his waist. */
const SINK_DEPTH = 0.013;
/** Seconds stuck in the snow before he's hoisted back. */
const STUCK_S = 1.4;
/** Seconds of celebration before a new hunt starts. */
const WIN_S = 5;
/** Mistakes allowed per hunt; the last one sends him back to the start on a new path. */
const LIVES = 3;

type Phase =
  | { kind: 'asking' }
  | { kind: 'right' }
  | { kind: 'wrong'; back: Hex }
  | { kind: 'sinking'; back: Hex; t: number }
  | { kind: 'bear' }
  | { kind: 'returning' }
  | { kind: 'blizzard' }
  | { kind: 'won'; t: number };

export interface QuizGameOptions {
  scene: THREE.Scene;
  camera: THREE.Camera;
  canvas: HTMLCanvasElement;
  figure: Figure;
  puffs: SnowPuffs;
  bubble: SpeechBubble;
  random?: () => number;
  /** A hunt was finished with `score` points, in `seconds` total (blizzard restarts included), on a path of `steps` answers. */
  onFinish?: (score: number, seconds: number, steps: number) => void;
}

export interface QuizGame {
  /** Starts a fresh hunt on `board` with the figure on the start tile. */
  start(board: Board): void;
  /** Tiles the figure may currently be dropped on. */
  targets(): Hex[];
  canGrab(): boolean;
  /** The figure was dropped from `from` onto `to`. */
  moved(from: Hex, to: Hex): void;
  /** The figure's feet touched the snow. */
  landed(): void;
  update(dt: number): void;
  /** While paused (e.g. the name prompt is open) the figure can't be moved and the clock stands still. */
  paused: boolean;
  /** For debugging and tests: the hidden path. */
  readonly path: readonly Hex[];
  readonly step: Step | null;
}

const RIGHT_CHEERS = ['Juist!', 'Goed zo!', 'Super!', 'Knap!', 'Yes!'];
const OOPS = ['Oeps!', 'Oei oei…', 'Brrr, koud!', 'Help!'];

export function createQuizGame(o: QuizGameOptions): QuizGame {
  const random = o.random ?? Math.random;
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  const { figure, puffs, bubble, scene } = o;

  const confetti = createConfetti(scene, random);
  const pot = createCandyPot(random);
  const bear = createBear();
  scene.add(pot.object, bear.object);

  const labels = document.createElement('div');
  labels.className = 'quiz-labels';
  document.body.append(labels);
  let labelEls: { el: HTMLElement; tile: Hex; question: boolean }[] = [];

  const hearts = document.createElement('div');
  hearts.className = 'quiz-hearts';
  hearts.setAttribute('role', 'status');
  const heartEls = Array.from({ length: LIVES }, () => {
    const el = document.createElement('span');
    el.className = 'quiz-heart';
    el.textContent = '❤';
    hearts.append(el);
    return el;
  });
  const scoreEl = document.createElement('span');
  scoreEl.className = 'quiz-score';
  hearts.append(scoreEl);
  document.body.append(hearts);
  let shownScore = -1;
  let lives = LIVES;
  const blizzard = createBlizzard(document.body, random);

  function showLives(): void {
    heartEls.forEach((el, i) => el.classList.toggle('lost', i >= lives));
    hearts.setAttribute('aria-label', `${lives} van ${LIVES} levens`);
  }

  let board: Board | null = null;
  let path: Hex[] = [];
  let index = 0;
  let step: Step | null = null;
  let phase: Phase = { kind: 'asking' };
  /** Seconds spent on the current hunt; keeps running through a blizzard restart. */
  let clock = 0;
  let paused = false;
  /** Points earned on the current path, and seconds spent on the current question. */
  let earned = 0;
  let questionClock = 0;

  function showLabels(): void {
    labels.replaceChildren();
    labelEls = [];
    if (!step) return;
    const add = (tile: Hex, text: string, question: boolean) => {
      const el = document.createElement('div');
      el.className = question ? 'quiz-label quiz-question' : 'quiz-label quiz-answer';
      el.textContent = text;
      labels.append(el);
      labelEls.push({ el, tile, question });
    };
    add(path[index], `${step.exercise.text} = ?`, true);
    for (const { tile, value } of step.options.values()) add(tile, String(value), false);
  }

  function hideLabels(): void {
    labels.replaceChildren();
    labelEls = [];
  }

  function ask(): void {
    step = makeStep(path, index, board!.radius, random);
    questionClock = 0;
    phase = { kind: 'asking' };
    showLabels();
  }

  /** A point above the middle of a tile. */
  const above = (tile: Hex, height: number) => board!.cellCentre(tile).add(new THREE.Vector3(0, height, 0));

  function sendBack(to: Hex, faceplant: boolean): void {
    figure.sink = 0;
    figure.setTile(to);
    figure.forceFaceplant = faceplant;
    figure.drop(board!.cellCentre(to), true);
    phase = { kind: 'returning' };
  }

  return {
    get path() {
      return path;
    },
    get step() {
      return step;
    },
    get paused() {
      return paused;
    },
    set paused(v) {
      paused = v;
    },
    start(b) {
      board = b;
      const start = startTile(b.radius);
      path = makePath(start, b.radius, random);
      index = 0;
      clock = 0;
      earned = 0;
      lives = LIVES;
      showLives();
      figure.placeOn(start, b.cellCentre(start));
      pot.open(false);
      // Just behind the tile centre, where the figure will stand.
      const goal = b.cellCentre(path[path.length - 1]);
      goal.z -= 0.013;
      goal.y = b.standAt(goal.x, goal.z);
      pot.placeAt(goal);
      ask();
    },
    targets() {
      return !paused && phase.kind === 'asking' && step ? [...step.options.values()].map((x) => x.tile) : [];
    },
    canGrab() {
      return !paused && phase.kind === 'asking';
    },
    moved(from, to) {
      if (phase.kind !== 'asking') return;
      hideLabels();
      if (hexEquals(to, path[index + 1])) {
        phase = { kind: 'right' };
        earned += answerPoints(path.length - 1, questionClock);
      } else {
        figure.forceFaceplant = false; // he lands on his feet, then the trouble starts
        phase = { kind: 'wrong', back: from };
        lives--;
        showLives();
      }
    },
    landed() {
      if (!board) return;
      if (phase.kind === 'right') {
        index++;
        const here = path[index];
        confetti.burst(above(here, FIGURE_HEIGHT * 1.6), 80);
        if (index === path.length - 1) {
          pot.open(true);
          bubble.say('Joepie! Snoepjes!', 3);
          for (let i = 0; i < 3; i++) setTimeout(() => confetti.burst(above(here, FIGURE_HEIGHT * (1.4 + i * 0.4)), 140, 1.3), i * 450);
          step = null;
          phase = { kind: 'won', t: 0 };
          o.onFinish?.(Math.round(earned), clock, path.length - 1);
        } else {
          bubble.say(pick(RIGHT_CHEERS), 1.1);
          ask();
        }
      } else if (phase.kind === 'wrong') {
        const back = phase.back;
        if (random() < 0.5) {
          bubble.say(pick(OOPS), 1.4);
          phase = { kind: 'sinking', back, t: 0 };
        } else {
          phase = { kind: 'bear' };
          const here = board.cellCentre(figure.tile);
          // The bear pops up beyond the figure, away from where he came from.
          const away = here.clone().sub(board.cellCentre(back)).setY(0).normalize();
          const side = new THREE.Vector3(-away.z, 0, away.x);
          if (side.z > 0) side.negate(); // behind him as seen from the camera, so neither hides the other
          const spot = here.clone().addScaledVector(away, 0.014).addScaledVector(side, 0.012);
          spot.y = board.standAt(spot.x, spot.z);
          bear.attack(spot, here, () => {
            puffs.burst(here, 0.8);
            sendBack(back, true);
          });
        }
      }
    },
    update(dt) {
      confetti.update(dt);
      pot.update(dt);
      bear.update(dt);
      blizzard.update(dt);
      if (!paused && phase.kind !== 'won') {
        clock += dt;
        questionClock += dt;
      }
      const live = Math.round(earned);
      if (live !== shownScore) {
        shownScore = live;
        scoreEl.textContent = String(live);
      }
      if (phase.kind === 'sinking') {
        phase.t += dt;
        const k = Math.min(1, phase.t / 0.4);
        if (phase.t - dt <= 0) puffs.burst(figure.object.position, 0.9);
        figure.sink = SINK_DEPTH * (1 - (1 - k) ** 3) + Math.sin(phase.t * 30) * 0.0003 * (phase.t > 0.4 ? 1 : 0);
        if (phase.t >= STUCK_S) {
          puffs.burst(figure.object.position, 0.7);
          sendBack(phase.back, false);
        }
      } else if (phase.kind === 'returning' && figure.mode === 'idle' && board) {
        if (lives > 0) {
          phase = { kind: 'asking' };
          showLabels(); // same exercise again
        } else {
          // Out of hearts: a blizzard whites out the screen and, hidden by it,
          // he's back at the start on a fresh hidden path.
          const b = board;
          phase = { kind: 'blizzard' };
          bubble.hide();
          blizzard.start(
            () => {
              if (board !== b) return; // board rebuilt meanwhile; that already restarted the hunt
              const spent = clock;
              this.start(b);
              clock = spent; // the time lost before the blizzard still counts
              hideLabels();
              phase = { kind: 'blizzard' };
            },
            () => {
              if (phase.kind !== 'blizzard') return;
              phase = { kind: 'asking' };
              showLabels();
              bubble.say('Opnieuw!', 1.6);
            },
          );
        }
      } else if (phase.kind === 'won') {
        phase.t += dt;
        if (phase.t >= WIN_S && figure.mode === 'idle' && board) this.start(board);
      }

      // Pin the HTML labels to their tiles.
      if (!board || labelEls.length === 0) return;
      const rect = o.canvas.getBoundingClientRect();
      for (const { el, tile, question } of labelEls) {
        const p = board.cellCentre(tile);
        if (question) p.z += 0.016; // in front of his feet, so he doesn't hide it
        p.project(o.camera);
        el.style.transform = `translate(${rect.left + ((p.x + 1) / 2) * rect.width}px, ${rect.top + ((1 - p.y) / 2) * rect.height}px) translate(-50%, -50%)`;
      }
    },
  };
}
