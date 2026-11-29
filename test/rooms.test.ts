import test from 'node:test';
import assert from 'node:assert/strict';
import { Rooms } from '../src/server/rooms.ts';

function rooms(): Rooms {
  let n = 0;
  return new Rooms({ seed: (code) => `seed-${code}`, rand: () => (n++ % 100) / 100 });
}

test('a room starts when every seat is filled', () => {
  const r = rooms();
  const room = r.create(2);
  assert.equal(room.state, null);
  r.join(room.code, 'alice');
  assert.equal(room.state, null);
  r.join(room.code, 'bob');
  assert.ok(room.state);
});

test('joining twice with the same guest reattaches the same seat', () => {
  const r = rooms();
  const room = r.create(2);
  const first = r.join(room.code, 'alice');
  const again = r.join(room.code, 'alice');
  assert.equal(first.seat, again.seat);
  assert.equal(room.seats.filter((s) => s === 'alice').length, 1);
});

test('a third player is rejected from a 2-seat room', () => {
  const r = rooms();
  const room = r.create(2);
  r.join(room.code, 'a');
  r.join(room.code, 'b');
  assert.throws(() => r.join(room.code, 'c'), /full/);
});

test('actions are applied for the acting seat only', () => {
  const r = rooms();
  const room = r.create(2);
  r.join(room.code, 'a');
  r.join(room.code, 'b');
  const before = room.state!;
  const card = before.players[0].hand[0];
  const after = r.act(room.code, 0, { t: 'DISCARD_DRAW', cardId: card.id });
  assert.equal(after.turn, 1);
  assert.notEqual(after, before);
  assert.throws(() => r.act(room.code, 1, { t: 'DRAW' }), /hand is full|not legal/);
});

test('rooms accept up to 8 seats', () => {
  const r = rooms();
  const room = r.create(8);
  for (let i = 0; i < 8; i++) r.join(room.code, `p${i}`);
  assert.ok(room.state);
  assert.equal(room.state!.players.length, 8);
  assert.throws(() => r.create(9), /2\.\.8/);
});
