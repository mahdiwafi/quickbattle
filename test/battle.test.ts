import test from 'node:test';
import assert from 'node:assert/strict';
import { BEATS, activatable, beats, resolveExchange } from '../src/battle.ts';
import { buildDeck } from '../src/cards.ts';
import type { Suit, TableCard } from '../src/types.ts';
import { SUITS } from '../src/types.ts';

const deck = buildDeck();
function tc(suit: Suit, rank: string, landscape = false): TableCard {
  const card = deck.find((c) => c.suit === suit && c.rank === rank);
  if (!card) throw new Error(`no card ${suit}${rank}`);
  return { card, landscape };
}

test('every pair of suits resolves exactly once', () => {
  for (const a of SUITS) {
    for (const b of SUITS) {
      if (a === b) continue;
      assert.equal(beats(a, b) !== beats(b, a), true, `${a} vs ${b}`);
    }
  }
});

test('weakness matrix matches the design sheet', () => {
  assert.deepEqual([...BEATS.S], ['H', 'D']);
  assert.deepEqual([...BEATS.H], ['D', 'C']);
  assert.deepEqual([...BEATS.D], ['C']);
  assert.deepEqual([...BEATS.C], ['S']);
});

test('activation matches only upright cards equal to the dice total', () => {
  const table = [tc('S', '7'), tc('H', '9'), tc('D', '4', true)];
  assert.equal(activatable(table, 7).length, 1);
  assert.equal(activatable(table, 9).length, 1);
  assert.equal(activatable(table, 4).length, 0);
  assert.equal(activatable(table, 5).length, 0);
});

test('both activate: suit decides', () => {
  const out = resolveExchange([tc('C', '7')], [tc('S', '7')]);
  assert.equal(out.kind, 'hit');
  if (out.kind !== 'hit') return;
  assert.equal(out.winner, 'a');
  assert.equal(out.reason, 'suit');
});

test('only one activates: that player lands the hit', () => {
  const a = resolveExchange([tc('D', '8')], []);
  assert.equal(a.kind, 'hit');
  if (a.kind !== 'hit') return;
  assert.equal(a.winner, 'a');
  assert.equal(a.reason, 'only-activated');

  const b = resolveExchange([], [tc('H', '6')]);
  assert.equal(b.kind, 'hit');
  if (b.kind !== 'hit') return;
  assert.equal(b.winner, 'b');
});

test('neither activates: draw', () => {
  assert.deepEqual(resolveExchange([], []), {
    kind: 'draw',
    reason: 'nobody-activated',
  });
});

test('landscape cards cannot be brought into an exchange', () => {
  assert.equal(resolveExchange([tc('S', '7', true)], []).kind, 'draw');
});

test('J and Q activate only on 11 and 12', () => {
  const table = [tc('S', 'J'), tc('H', 'Q')];
  assert.equal(activatable(table, 11)[0].card.id, 'SJ');
  assert.equal(activatable(table, 12)[0].card.id, 'HQ');
  assert.equal(activatable(table, 10).length, 0);
});

// --- Q9: duplicate numbers bring several suits at once ---

test('a duplicate number brings both suits; the winning one counts', () => {
  // 7S + 7H vs 7D: S beats D, so A wins even though H would lose to D.
  const out = resolveExchange([tc('S', '7'), tc('H', '7')], [tc('D', '7')]);
  assert.equal(out.kind, 'hit');
  if (out.kind !== 'hit') return;
  assert.equal(out.winner, 'a');
});

test('a duplicate number cannot beat a suit that beats all of them', () => {
  // H + D both lose to S.
  const out = resolveExchange([tc('H', '7'), tc('D', '7')], [tc('S', '7')]);
  assert.equal(out.kind, 'hit');
  if (out.kind !== 'hit') return;
  assert.equal(out.winner, 'b');
});

test('mutual wins cancel the exchange', () => {
  // A has S (beats H) and C; B has H (beats C) and D -> both qualify.
  const out = resolveExchange(
    [tc('S', '9'), tc('C', '9')],
    [tc('H', '9'), tc('D', '9')],
  );
  assert.deepEqual(out, { kind: 'draw', reason: 'mutual' });
});

test('only upright duplicates count', () => {
  const out = resolveExchange([tc('C', '7'), tc('S', '7', true)], [tc('S', '7')]);
  // C beats S; the landscape S is ignored.
  assert.equal(out.kind, 'hit');
  if (out.kind !== 'hit') return;
  assert.equal(out.winner, 'a');
  assert.deepEqual(out.aSuits, ['C']);
});
