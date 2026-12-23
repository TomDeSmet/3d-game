/** Number of tile rings around the centre tile: 1 → 7 tiles, 2 → 19, 3 → 37. */
export type BoardRadius = 1 | 2 | 3;

function parseRadius(value: string): BoardRadius {
  const radius = Number(value);
  if (radius === 1 || radius === 2 || radius === 3) return radius;
  throw new Error(`Unsupported board size: ${value}`);
}

/** Calls `onChange` once with the initial selection, then on every change. */
export function bindSizeSelect(select: HTMLSelectElement, onChange: (radius: BoardRadius) => void): void {
  select.addEventListener('change', () => onChange(parseRadius(select.value)));
  onChange(parseRadius(select.value));
}
