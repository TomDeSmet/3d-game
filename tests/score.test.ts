import { describe, expect, it } from 'vitest';
import { DECAY, DECAY_INTERVAL_S, MAX_SCORE, answerPoints } from '../src/score/score';

describe('answerPoints', () => {
  it('splits the maximum evenly over the answers, whatever the path length', () => {
    expect(answerPoints(8, 0) * 8).toBeCloseTo(MAX_SCORE);
    expect(answerPoints(10, 0) * 10).toBeCloseTo(MAX_SCORE);
  });
  it('degrades by the factor for every full interval', () => {
    expect(answerPoints(10, DECAY_INTERVAL_S - 0.01)).toBeCloseTo(MAX_SCORE / 10);
    expect(answerPoints(10, DECAY_INTERVAL_S)).toBeCloseTo((MAX_SCORE / 10) * DECAY);
    expect(answerPoints(10, DECAY_INTERVAL_S * 3.5)).toBeCloseTo((MAX_SCORE / 10) * DECAY ** 3);
  });
  it('is zero without steps', () => {
    expect(answerPoints(0, 1)).toBe(0);
  });
});
