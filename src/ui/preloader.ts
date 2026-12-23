/**
 * Full-screen preloader declared in index.html (so it shows before any script
 * runs). The bar eases towards the reported progress and the overlay fades out
 * once the game is ready.
 */
export interface Preloader {
  /** Overall progress, 0…1. Never moves backwards. */
  setProgress(fraction: number): void;
  /** Fills the bar, then fades the overlay out and removes it. */
  finish(): Promise<void>;
}

export function createPreloader(): Preloader {
  const root = document.querySelector<HTMLElement>('#preloader');
  const fill = root?.querySelector<HTMLElement>('.preloader-fill');
  const label = root?.querySelector<HTMLElement>('.preloader-percent');
  let target = 0;
  let shown = 0;
  let frame = 0;

  const draw = () => {
    shown += (target - shown) * 0.12;
    if (target - shown < 0.001) shown = target;
    if (fill) fill.style.transform = `scaleX(${shown})`;
    if (label) label.textContent = `${Math.round(shown * 100)}%`;
    frame = shown < target ? requestAnimationFrame(draw) : 0;
  };

  const setProgress = (fraction: number) => {
    target = Math.max(target, Math.min(1, fraction));
    if (!frame) frame = requestAnimationFrame(draw);
  };

  return {
    setProgress,
    async finish() {
      if (!root) return;
      setProgress(1);
      await new Promise<void>((resolve) => {
        const wait = () => (shown >= 1 ? resolve() : requestAnimationFrame(wait));
        wait();
      });
      root.classList.add('done');
      await new Promise((resolve) => setTimeout(resolve, 600));
      root.remove();
    },
  };
}
