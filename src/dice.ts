import type { Rng } from './rng.ts';

export type Dice = readonly [number, number];

export function rollTwoDice(rng: Rng): Dice {
  const a = 1 + Math.floor(rng() * 6);
  const b = 1 + Math.floor(rng() * 6);
  return [a, b] as const;
}

export function total([a, b]: Dice): number {
  return a + b;
}

/** Number of 2d6 combinations producing each total (2..12). */
export const COMBINATIONS: Readonly<Record<number, number>> = {
  2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6,
  8: 5, 9: 4, 10: 3, 11: 2, 12: 1,
};
