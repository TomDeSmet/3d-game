/**
 * A full-screen snow storm: flakes whip across the screen and a white-out
 * builds until nothing can be seen, then the storm dies down again. Used to
 * hide the reset to the start after the last heart is lost.
 */

export interface Blizzard {
  /** Starts the storm; `onCovered` fires while the screen is fully white. `onDone` when it has cleared. */
  start(onCovered: () => void, onDone?: () => void): void;
  readonly active: boolean;
  update(dt: number): void;
  dispose(): void;
}

/** Timeline, seconds: storm builds, holds the white-out, clears. */
const T = { covered: 1.4, clearFrom: 1.9, end: 3.4 } as const;
const FLAKES = 700;

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

export function createBlizzard(parent: HTMLElement = document.body, random: () => number = Math.random): Blizzard {
  const canvas = document.createElement('canvas');
  canvas.className = 'blizzard';
  canvas.setAttribute('aria-hidden', 'true');
  parent.append(canvas);
  const g = canvas.getContext('2d')!;

  const flakes = Array.from({ length: FLAKES }, () => ({ x: random(), y: random(), size: 0.5 + random() * 2.5, speed: 0.6 + random() * 0.9, wobble: random() * 6 }));
  let time = -1;
  let covered: (() => void) | null = null;
  let done: (() => void) | undefined;

  function resize(): void {
    const dpr = Math.min(window.devicePixelRatio, 2);
    canvas.width = Math.round(innerWidth * dpr);
    canvas.height = Math.round(innerHeight * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  return {
    get active() {
      return time >= 0;
    },
    start(onCovered, onDone) {
      resize();
      time = 0;
      covered = onCovered;
      done = onDone;
      canvas.style.display = 'block';
    },
    update(dt) {
      if (time < 0) return;
      time += dt;
      // Storm strength 0 → 1 → 0; the white-out lags a little behind the wind.
      const storm = smooth(time / (T.covered * 0.8)) * (1 - smooth((time - T.clearFrom) / (T.end - T.clearFrom)));
      const white = smooth((time - 0.4) / (T.covered - 0.4)) * (1 - smooth((time - T.clearFrom) / ((T.end - T.clearFrom) * 0.7)));
      if (covered && time >= T.covered) {
        const c = covered;
        covered = null;
        c();
      }

      const w = innerWidth;
      const h = innerHeight;
      g.clearRect(0, 0, w, h);
      const fog = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.hypot(w, h) / 2);
      fog.addColorStop(0, `rgba(240,246,255,${white})`);
      fog.addColorStop(1, `rgba(214,226,240,${Math.min(1, white * 1.1 + storm * 0.25)})`);
      g.fillStyle = fog;
      g.fillRect(0, 0, w, h);

      // Wind-driven flakes, drawn as streaks.
      const wind = 1.6 * storm;
      g.strokeStyle = '#fff';
      g.lineCap = 'round';
      g.globalAlpha = Math.min(1, storm * 1.3);
      for (const f of flakes) {
        f.x += (wind * f.speed + Math.sin(time * 3 + f.wobble) * 0.05) * dt;
        f.y += (0.35 + 0.5 * storm) * f.speed * dt;
        if (f.x > 1.05) f.x -= 1.1;
        if (f.y > 1.05) f.y -= 1.1;
        const x = f.x * w;
        const y = f.y * h;
        g.lineWidth = f.size;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x - wind * f.speed * 18, y - (0.35 + 0.5 * storm) * f.speed * 18);
        g.stroke();
      }
      g.globalAlpha = 1;

      if (time >= T.end) {
        time = -1;
        g.clearRect(0, 0, w, h);
        canvas.style.display = 'none';
        done?.();
      }
    },
    dispose() {
      canvas.remove();
    },
  };
}
