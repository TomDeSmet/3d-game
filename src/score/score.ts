/**
 * Scoring: a full hunt is worth MAX_SCORE, shared evenly over its correct
 * answers, so an 8-step path and a 10-step path can earn the same total. Each
 * answer's share loses DECAY of its value for every DECAY_INTERVAL_S seconds the
 * player takes on that question (wrong attempts included).
 */

export const MAX_SCORE = 10000;
/** Seconds per decay step. */
export const DECAY_INTERVAL_S = 5;
/** Fraction of an answer's points kept after each decay step. */
export const DECAY = 0.85;

/** Points for one correct answer on a path of `steps` answers, given `seconds` spent on it. */
export function answerPoints(steps: number, seconds: number): number {
  if (steps <= 0) return 0;
  const decaySteps = Math.floor(Math.max(0, seconds) / DECAY_INTERVAL_S);
  return (MAX_SCORE / steps) * DECAY ** decaySteps;
}
