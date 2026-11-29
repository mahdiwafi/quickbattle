import test from 'node:test';
import assert from 'node:assert/strict';
import { io as client, type Socket } from 'socket.io-client';
import { createApp } from '../src/server/app.ts';
import { Rooms } from '../src/server/rooms.ts';

type Ack = (res: any) => void;
const ask = (s: Socket, event: string, payload: unknown) =>
  new Promise<any>((resolve) => s.emit(event, payload, ((res: any) => resolve(res)) as Ack));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('two clients create, join, and play a turn over sockets', async (t) => {
  let n = 0;
  const rooms = new Rooms({ seed: () => 'fixed-seed', rand: () => (n++ % 50) / 50 });
  const { app, io } = createApp({ rooms });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  assert.ok(addr && typeof addr === 'object');
  const url = `http://127.0.0.1:${addr.port}`;

  const alice = client(url, { transports: ['websocket'], forceNew: true });
  const bob = client(url, { transports: ['websocket'], forceNew: true });
  t.after(() => {
    alice.close();
    bob.close();
    io.close();
    app.close();
  });
  await Promise.all([new Promise<void>((r) => alice.on('connect', () => r())), new Promise<void>((r) => bob.on('connect', () => r()))]);

  const created = await ask(alice, 'room:create', { capacity: 2, guestId: 'alice' });
  assert.equal(created.ok, true);
  assert.equal(created.seat, 0);

  const views: any[] = [];
  alice.on('state', (s) => views.push({ who: 'alice', s }));
  bob.on('state', (s) => views.push({ who: 'bob', s }));

  const joined = await ask(bob, 'room:join', { code: created.code, guestId: 'bob' });
  assert.equal(joined.ok, true);
  assert.equal(joined.seat, 1);
  assert.ok(joined.state, 'a full room starts the game');

  await wait(50);
  const aliceView = views.find((v) => v.who === 'alice')?.s;
  const bobView = views.find((v) => v.who === 'bob')?.s;
  assert.ok(aliceView && bobView);

  // hands are private
  assert.ok(Array.isArray(aliceView.players[0].hand));
  assert.equal(aliceView.players[1].hand, null);
  assert.equal(bobView.players[0].hand, null);
  assert.ok(Array.isArray(bobView.players[1].hand));

  // alice discards and draws; both sides see the turn move
  const card = aliceView.players[0].hand[0];
  const acted = await ask(alice, 'action', { action: { t: 'DISCARD_DRAW', cardId: card.id } });
  assert.equal(acted.ok, true);

  await wait(50);
  const latest = views.at(-1)!.s;
  assert.equal(latest.turn, 1);
  assert.equal(latest.phase, 'draw');
});

test('an out-of-turn action is rejected with a message', async (t) => {
  let n = 0;
  const rooms = new Rooms({ seed: () => 'fixed-seed-2', rand: () => (n++ % 50) / 50 });
  const { app, io } = createApp({ rooms });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  assert.ok(addr && typeof addr === 'object');
  const url = `http://127.0.0.1:${addr.port}`;

  const a = client(url, { transports: ['websocket'], forceNew: true });
  const b = client(url, { transports: ['websocket'], forceNew: true });
  t.after(() => {
    a.close();
    b.close();
    io.close();
    app.close();
  });
  await Promise.all([new Promise<void>((r) => a.on('connect', () => r())), new Promise<void>((r) => b.on('connect', () => r()))]);

  const created = await ask(a, 'room:create', { capacity: 2, guestId: 'a' });
  await ask(b, 'room:join', { code: created.code, guestId: 'b' });
  await wait(30);

  const bad = await ask(b, 'action', { action: { t: 'DRAW' } });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /not your turn/);
});

test('a 4-seat room fills and every client keeps its own hand private', async (t) => {
  let n = 0;
  const rooms = new Rooms({ seed: () => 'four-seat', rand: () => (n++ % 50) / 50 });
  const { app, io } = createApp({ rooms });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  assert.ok(addr && typeof addr === 'object');
  const url = `http://127.0.0.1:${addr.port}`;

  const clients = [0, 1, 2, 3].map(() =>
    client(url, { transports: ['websocket'], forceNew: true }),
  );
  t.after(() => {
    clients.forEach((c) => c.close());
    io.close();
    app.close();
  });
  await Promise.all(clients.map((c) => new Promise<void>((r) => c.on('connect', () => r()))));

  const created = await ask(clients[0], 'room:create', { capacity: 4, guestId: 'p0' });
  assert.equal(created.ok, true);

  let last = null;
  for (let i = 1; i < 4; i++) {
    last = await ask(clients[i], 'room:join', { code: created.code, guestId: `p${i}` });
    assert.equal(last.ok, true);
    assert.equal(last.seat, i);
  }
  assert.equal(last.state.players.length, 4);

  const views = last.state.players.map((p: any) => p.hand);
  assert.equal(views.filter((h: any) => h === null).length, 3, 'three hands hidden');
  assert.equal(views.filter((h: any) => Array.isArray(h)).length, 1, 'only your own hand');
});

test('a disconnect before the first move sends the room back to waiting', async (t) => {
  let n = 0;
  const rooms = new Rooms({ seed: () => 'waiting-seat', rand: () => (n++ % 50) / 50 });
  const { app, io } = createApp({ rooms });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  assert.ok(addr && typeof addr === 'object');
  const url = `http://127.0.0.1:${addr.port}`;

  const a = client(url, { transports: ['websocket'], forceNew: true });
  const b = client(url, { transports: ['websocket'], forceNew: true });
  t.after(() => {
    a.close();
    b.close();
    io.close();
    app.close();
  });
  await Promise.all([new Promise<void>((r) => a.on('connect', () => r())), new Promise<void>((r) => b.on('connect', () => r()))]);

  const created = await ask(a, 'room:create', { capacity: 2, guestId: 'a' });
  const joined = await ask(b, 'room:join', { code: created.code, guestId: 'b' });
  assert.ok(joined.state, 'the game starts when full');

  const waiting = new Promise<any>((resolve) => a.on('room:waiting', resolve));
  b.close();
  const res = await Promise.race([waiting, wait(1500).then(() => 'timeout')]);
  assert.notEqual(res, 'timeout', 'the remaining player is told the room is waiting');
});
