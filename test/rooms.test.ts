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

test('a seat is released when the guest leaves before the game starts', () => {
  const r = rooms();
  const room = r.create(2);
  r.join(room.code, 'alice');
  r.join(room.code, 'bob');
  assert.throws(() => r.join(room.code, 'carol'), /full/);
  r.release(room.code, 'bob');
  assert.equal(room.state, null, 'no moves made, so the deal is reset');
  const seat = r.join(room.code, 'carol');
  assert.equal(seat.seat, 1);
  assert.ok(room.state, 'the room starts once refilled');
});

test('an empty unstarted room is deleted', () => {
  const r = rooms();
  const room = r.create(2);
  r.join(room.code, 'alice');
  r.release(room.code, 'alice');
  assert.equal(r.get(room.code), undefined);
});

test('seats stay bound once a move has been made', () => {
  const r = rooms();
  const room = r.create(2);
  r.join(room.code, 'alice');
  r.join(room.code, 'bob');
  const card = room.state!.players[0].hand[0];
  r.act(room.code, 0, { t: 'DISCARD_DRAW', cardId: card.id });
  r.release(room.code, 'bob');
  assert.equal(room.seats[1], 'bob', 'mid-game seats stay bound for reconnects');
});

test('joins carry a display name, released seats drop it', () => {
  const r = rooms();
  const room = r.create(2);
  r.join(room.code, 'alice', 'Alice');
  r.join(room.code, 'bob', 'Bob');
  assert.deepEqual(room.names, ['Alice', 'Bob']);
  r.release(room.code, 'bob');
  assert.equal(room.names[1], null);
});

test('a missing name falls back to a seat label', () => {
  const r = rooms();
  const room = r.create(3);
  r.join(room.code, 'a');
  assert.equal(room.names[0], 'Player 1');
});

test('abandoned rooms are swept once they age out', () => {
  let now = 1_000_000;
  let n = 0;
  const r = new Rooms({ seed: () => 's', rand: () => ((n++ * 7) % 997) / 997, now: () => now });
  const old = r.create(2);
  r.join(old.code, 'alice', 'Alice');
  now += 7 * 60 * 60 * 1000; // seven hours later
  const fresh = r.create(2);
  assert.equal(r.get(old.code), undefined, 'stale room dropped on the next create');
  assert.ok(r.get(fresh.code));
});

test('capacities must be whole numbers in range', () => {
  const r = rooms();
  assert.throws(() => r.create(2.5), /whole number/);
  assert.throws(() => r.create(Number.NaN), /whole number/);
  assert.throws(() => r.create(1), /whole number/);
  assert.throws(() => r.create(9), /whole number/);
});

test('lookups tolerate junk codes', () => {
  const r = rooms();
  assert.equal(r.get(undefined as never), undefined);
  assert.equal(r.get(42 as never), undefined);
  assert.equal(r.get('nope'), undefined);
});
