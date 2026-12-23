/** Minimal time-based tweens, advanced once per frame from the render loop. */

export interface Tween {
  cancel(): void;
}

interface Active {
  start: number;
  duration: number;
  update(t: number): void;
  done?(): void;
}

export class Tweens {
  private readonly active = new Set<Active>();
  private now = 0;

  /** Runs `update(t)` with t going 0 → 1 over `duration` ms, starting on the next frame. */
  add(duration: number, update: (t: number) => void, done?: () => void): Tween {
    const entry: Active = { start: this.now, duration, update, done };
    this.active.add(entry);
    return { cancel: () => this.active.delete(entry) };
  }

  /** Call once per frame with a monotonic timestamp in ms. */
  update(now: number): void {
    this.now = now;
    for (const a of [...this.active]) {
      if (a.start === 0) a.start = now; // added before the first frame
      const t = a.duration <= 0 ? 1 : Math.min(1, (now - a.start) / a.duration);
      a.update(t);
      if (t >= 1) {
        this.active.delete(a);
        a.done?.();
      }
    }
  }
}

export const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
export const easeInQuad = (t: number) => t * t;
