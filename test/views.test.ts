import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/state.ts';
import { pendingSeat, viewFor } from '../src/server/views.ts';

test('a view exposes only your own hand', () => {
  const g = createGame('view-seed', 3);
  for (let seat = 0; seat < 3; seat++) {
    const v = viewFor(g, seat);
    for (const p of v.players) {
      if (p.seat === seat) {
        assert.ok(Array.isArray(p.hand), 'own hand is visible');
      } else {
        assert.equal(p.hand, null, `seat ${p.seat} hand must be hidden from ${seat}`);
        assert.equal(typeof p.handCount, 'number');
      }
    }
  }
});

test('a view never carries the deck contents', () => {
  const g = createGame('view-seed-2', 2);
  const v = viewFor(g, 0);
  assert.equal(v.deckCount, g.deck.length);
  assert.equal(JSON.stringify(v).includes(g.deck[0].id), false);
});

test('pending decisions are attributed to a seat', () => {
  const g = createGame('view-seed-3', 2);
  g.pending = [{ type: 'landscape', seat: 1, count: 1, by: 0 }];
  const v = viewFor(g, 0);
  assert.equal(v.pendingSeat, 1);
  assert.equal(v.pending?.type, 'landscape');
});

test('the view no longer exposes the discard pile contents', () => {
  const g = createGame('view-seed-4', 2);
  const v = viewFor(g, 0) as unknown as Record<string, unknown>;
  assert.equal('discardTop' in v, false);
  assert.equal(typeof v.discardCount, 'number');
});

test('names ride along with the view', () => {
  const g = createGame('names', 2);
  const v = viewFor(g, 0, ['Alice', 'Bob']);
  assert.equal(v.players[0].name, 'Alice');
  assert.equal(v.players[1].name, 'Bob');
});

test('every pending type reports its owner', () => {
  const g = createGame('pending-owner', 3);
  const cases = [
    { type: 'brace', seat: 1 } as const,
    { type: 'landscape', seat: 2, count: 1, by: 0 } as const,
    { type: 'take', winner: 1, loser: 0 } as const,
    { type: 'bossTake', seat: 2 } as const,
    { type: 'revive', seat: 0 } as const,
  ];
  for (const pending of cases) {
    g.pending = [pending as never];
    assert.equal(viewFor(g, 0).pendingSeat, pendingSeat(pending as never));
  }
});
