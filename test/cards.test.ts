import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDeck, drawCards, isWithheld, setupMatch } from '../src/cards.ts';
import { makeRng } from '../src/rng.ts';

test('deck has 54 unique cards, 4 of each rank plus 2 jokers', () => {
  const deck = buildDeck();
  assert.equal(deck.length, 54);
  assert.equal(new Set(deck.map((c) => c.id)).size, 54);
  assert.equal(deck.filter((c) => c.kind === 'joker').length, 2);
  for (const rank of ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']) {
    assert.equal(deck.filter((c) => c.rank === rank).length, 4, `rank ${rank}`);
  }
});

test('J and Q are placeable with values 11 and 12; A and K are not', () => {
  const deck = buildDeck();
  const j = deck.find((c) => c.id === 'SJ')!;
  const q = deck.find((c) => c.id === 'SQ')!;
  const a = deck.find((c) => c.id === 'SA')!;
  const k = deck.find((c) => c.id === 'SK')!;
  assert.equal(j.value, 11);
  assert.equal(q.value, 12);
  assert.equal(j.kind, 'face');
  assert.equal(q.kind, 'face');
  assert.equal(a.kind, 'healOnly');
  assert.equal(k.kind, 'healOnly');
});

test('setup withholds both jokers and 7H from the opening deal', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const { hands, drawPile, withheld } = setupMatch(makeRng(seed), 4);
    const dealt = hands.flat();
    assert.equal(dealt.length, 8);
    assert.equal(hands.every((h) => h.length === 2), true);
    assert.equal(dealt.some(isWithheld), false);
    assert.equal(withheld.length, 3);
    assert.equal(drawPile.filter((c) => c.kind === 'joker').length, 2);
    assert.equal(drawPile.filter((c) => c.suit === 'H' && c.rank === '7').length, 1);
    // conservation: everything dealt is out of the pile, and the withheld
    // cards live inside the pile after the second shuffle
    assert.equal(dealt.length + drawPile.length, 54);
    assert.equal(withheld.every((w) => drawPile.some((c) => c.id === w.id)), true);
  }
});

test('setup is deterministic for a given seed', () => {
  const a = setupMatch(makeRng('abc'), 3);
  const b = setupMatch(makeRng('abc'), 3);
  assert.deepEqual(a.hands, b.hands);
  assert.deepEqual(a.drawPile.map((c) => c.id), b.drawPile.map((c) => c.id));
});

test('drawing reshuffles the discard pile when the draw pile is empty', () => {
  const deck = buildDeck();
  const result = drawCards([], deck.slice(0, 5), 8, makeRng(7));
  assert.equal(result.drawn.length, 5);
  assert.equal(result.drawPile.length, 0);
  assert.equal(result.discard.length, 0);
});

test('player count is bounded', () => {
  assert.throws(() => setupMatch(makeRng(1), 1));
  assert.throws(() => setupMatch(makeRng(1), 9));
});
