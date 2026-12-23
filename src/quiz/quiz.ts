import { hexDistance, hexEquals, hexKey, neighbors, type Hex } from '../hex/hexMath';

/**
 * The treasure hunt: a hidden path leads from the start tile to a far tile with
 * a pot of sweets. On every tile of the path the figure gets a times-table or
 * division exercise (tables up to 10); the next tile of the path carries the
 * right answer, a few other neighbours carry wrong ones.
 */

export interface Exercise {
  /** e.g. "7 × 8" or "56 : 7". */
  readonly text: string;
  readonly answer: number;
}

export interface Step {
  readonly exercise: Exercise;
  /** Tile → number shown on it. Exactly one tile (the next on the path) holds the answer. */
  readonly options: ReadonlyMap<string, { tile: Hex; value: number }>;
}

export type Random = () => number;

const int = (random: Random, lo: number, hi: number) => lo + Math.floor(random() * (hi - lo + 1));

function shuffle<T>(list: T[], random: Random): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

export function makeExercise(random: Random): Exercise {
  const a = int(random, 1, 10);
  const b = int(random, 1, 10);
  return random() < 0.5 ? { text: `${a} × ${b}`, answer: a * b } : { text: `${a * b} : ${a}`, answer: b };
}

/** `count` distinct, plausible wrong answers: neighbouring table values and near misses. */
export function wrongAnswers(e: Exercise, count: number, random: Random): number[] {
  const near = [e.answer - 1, e.answer + 1, e.answer - 2, e.answer + 2, e.answer + 10, e.answer - 10];
  const [x, y] = e.text.split(/ [×:] /).map(Number);
  if (e.text.includes('×')) near.push((x + 1) * y, (x - 1) * y, x * (y + 1), x * (y - 1));
  const pool = shuffle([...new Set(near)].filter((n) => n >= 0 && n !== e.answer), random);
  while (pool.length < count) pool.push(e.answer + pool.length + 3);
  return pool.slice(0, count);
}

/**
 * A random self-avoiding path from `start` to a tile at least `minDistance`
 * away (as far as the board allows). Each tile after the first touches the
 * path only through its predecessor and successor, so the path never offers a
 * shortcut and every step has fresh neighbours for wrong answers.
 */
export function makePath(start: Hex, radius: number, random: Random): Hex[] {
  const minDistance = Math.max(2, Math.round(radius * 1.5));
  const path: Hex[] = [start];
  const onPath = new Set([hexKey(start)]);
  let best: Hex[] = [start];

  const touchesPathElsewhere = (h: Hex) =>
    neighbors(h, radius).some((n) => onPath.has(hexKey(n)) && !hexEquals(n, path[path.length - 1]));

  let budget = 20000;
  const walk = (): boolean => {
    if (--budget < 0) return false;
    const here = path[path.length - 1];
    if (hexDistance(start, here) > hexDistance(start, best[best.length - 1])) best = [...path];
    if (hexDistance(start, here) >= minDistance && path.length > minDistance) return true;
    for (const next of shuffle(neighbors(here, radius), random)) {
      if (onPath.has(hexKey(next)) || touchesPathElsewhere(next)) continue;
      path.push(next);
      onPath.add(hexKey(next));
      if (walk()) return true;
      onPath.delete(hexKey(next));
      path.pop();
    }
    return false;
  };
  return walk() ? path : best;
}

/** The exercise and answer tiles while standing on `path[index]` (not the last tile). */
export function makeStep(path: readonly Hex[], index: number, radius: number, random: Random): Step {
  const here = path[index];
  const next = path[index + 1];
  const previous = index > 0 ? path[index - 1] : null;
  const exercise = makeExercise(random);
  const others = shuffle(
    neighbors(here, radius).filter((n) => !hexEquals(n, next) && !(previous && hexEquals(n, previous))),
    random,
  ).slice(0, 3);
  const values = wrongAnswers(exercise, others.length, random);
  const options = new Map<string, { tile: Hex; value: number }>();
  options.set(hexKey(next), { tile: next, value: exercise.answer });
  others.forEach((tile, i) => options.set(hexKey(tile), { tile, value: values[i] }));
  return { exercise, options };
}
