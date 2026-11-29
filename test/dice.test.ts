import test from 'node:test';
import assert from 'node:assert/strict';
import { COMBINATIONS, rollTwoDice, total } from '../src/dice.ts';
import { makeRng } from '../src/rng.ts';

test('2d6 combination table matches the real distribution', () => {
  const expected: Record<number, number> = {
    2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1,
  };
  assert.deepEqual({ ...COMBINATIONS }, expected);
  const totalWays = Object.values(COMBINATIONS).reduce((a, b) => a + b, 0);
  assert.equal(totalWays, 36);
});

test('dice always land on 1..6', () => {
  const rnd = makeRng('dice-faces');
  for (let i = 0; i < 5000; i++) {
    const [a, b] = rollTwoDice(rnd);
    assert.ok(a >= 1 && a <= 6 && b >= 1 && b <= 6);
  }
});

test('empirical rolls follow the distribution within 1%', () => {
  const rnd = makeRng('dice-dist');
  const counts = new Map<number, number>();
  const n = 60_000;
  for (let i = 0; i < n; i++) {
    const t = total(rollTwoDice(rnd));
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  for (const [value, ways] of Object.entries(COMBINATIONS)) {
    const observed = (counts.get(Number(value)) ?? 0) / n;
    const expected = ways / 36;
    assert.ok(Math.abs(observed - expected) < 0.01, `total ${value}: ${observed} vs ${expected}`);
  }
});
