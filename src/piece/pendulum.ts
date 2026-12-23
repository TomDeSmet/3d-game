import * as THREE from 'three';

/**
 * A weight on a rigid rod hanging from a moving anchor (Verlet integration).
 * Used for the adventurer dangling from the hand: the bob is his feet.
 *
 * Gravity is "miniature time": much weaker than 9.81 m/s² so a 2 cm figure
 * swings with a readable period (~0.7 s) instead of a jittery 0.3 s.
 */
export class Pendulum {
  readonly bob = new THREE.Vector3();
  private readonly previous = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  private readonly rod = new THREE.Vector3();
  private lastStep = 1 / 120;

  constructor(
    public length: number,
    public gravity = 1.7,
    /** Fraction of velocity lost per second. */
    public damping = 1.4,
    /** Furthest the rod may swing from hanging straight down, in radians. */
    public maxAngle = THREE.MathUtils.degToRad(75),
  ) {}

  /** Places the bob at rest (no velocity). */
  reset(anchor: THREE.Vector3, bob?: THREE.Vector3): void {
    if (bob) this.bob.copy(bob);
    else this.bob.copy(anchor).y -= this.length;
    this.constrain(anchor);
    this.previous.copy(this.bob);
  }

  step(anchor: THREE.Vector3, dt: number): void {
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    const keep = Math.exp(-this.damping * h);
    for (let i = 0; i < steps; i++) {
      this.velocity.subVectors(this.bob, this.previous).multiplyScalar(keep);
      this.previous.copy(this.bob);
      this.bob.add(this.velocity);
      this.bob.y -= this.gravity * h * h;
      this.constrain(anchor);
    }
    this.lastStep = h;
  }

  /** Speed of the bob in m/s. */
  get speed(): number {
    return this.bob.distanceTo(this.previous) / this.lastStep;
  }

  private constrain(anchor: THREE.Vector3): void {
    const d = this.rod.subVectors(this.bob, anchor);
    if (d.lengthSq() < 1e-14) d.set(0, -1, 0);
    d.normalize();
    // Clamp the swing angle so a fast flick can't loop the figure over the hand.
    const minDown = Math.cos(this.maxAngle);
    if (-d.y < minDown) {
      const horizontal = Math.hypot(d.x, d.z) || 1;
      const s = Math.sin(this.maxAngle) / horizontal;
      d.set(d.x * s, -minDown, d.z * s);
    }
    this.bob.copy(anchor).addScaledVector(d, this.length);
  }
}
