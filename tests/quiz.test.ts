import { describe, expect, it } from 'vitest';
import { hexDistance, hexKey, isOnBoard, startTile } from '../src/hex/hexMath';
import { makeExercise, makePath, makeStep, wrongAnswers } from '../src/quiz/quiz';

function seeded(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

describe('exercises', () => {
  it('are times or division tables up to 10 with a whole answer', () => {
    const random = seeded(1);
    for (let i = 0; i < 500; i++) {
      const e = makeExercise(random);
      const [a, op, b] = e.text.split(' ');
      if (op === '×') {
        expect(Number(a) * Number(b)).toBe(e.answer);
        expect(Number(a)).toBeLessThanOrEqual(10);
        expect(Number(b)).toBeLessThanOrEqual(10);
      } else {
        expect(op).toBe(':');
        expect(Number(a) / Number(b)).toBe(e.answer);
        expect(e.answer).toBeLessThanOrEqual(10);
      }
    }
  });

  it('wrong answers are distinct, non-negative and never the answer', () => {
    const random = seeded(2);
    for (let i = 0; i < 300; i++) {
      const e = makeExercise(random);
      const wrong = wrongAnswers(e, 3, random);
      expect(new Set(wrong).size).toBe(3);
      for (const w of wrong) {
        expect(w).not.toBe(e.answer);
        expect(w).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe('hidden path', () => {
  for (const radius of [1, 2, 3]) {
    it(`radius ${radius}: walks tile by tile from the start to a far tile, without shortcuts`, () => {
      for (let seed = 0; seed < 50; seed++) {
        const random = seeded(seed);
        const start = startTile(radius);
        const path = makePath(start, radius, random);
        expect(path[0]).toEqual(start);
        expect(hexDistance(start, path[path.length - 1])).toBeGreaterThanOrEqual(Math.max(2, Math.round(radius * 1.5)));
        expect(new Set(path.map(hexKey)).size).toBe(path.length);
        path.forEach((h, i) => {
          expect(isOnBoard(h, radius)).toBe(true);
          if (i > 0) expect(hexDistance(path[i - 1], h)).toBe(1);
          for (let j = i + 2; j < path.length; j++) expect(hexDistance(h, path[j])).toBeGreaterThan(1);
        });

        for (let i = 0; i < path.length - 1; i++) {
          const step = makeStep(path, i, radius, random);
          const right = [...step.options.values()].filter((x) => x.value === step.exercise.answer);
          expect(right).toHaveLength(1);
          expect(right[0].tile).toEqual(path[i + 1]);
          expect(step.options.size).toBeGreaterThanOrEqual(2);
          if (i > 0) expect(step.options.has(hexKey(path[i - 1]))).toBe(false);
        }
      }
    });
  }
});
