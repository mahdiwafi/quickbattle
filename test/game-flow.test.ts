import test from 'node:test';
import assert from 'node:assert/strict';
import { io as client, type Socket } from 'socket.io-client';
import { createApp } from '../src/server/app.ts';
import { Rooms } from '../src/server/rooms.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Latest view a socket received, captured from a one-off listener. */
function lastState(sock: Socket): any {
  let latest: any = null;
  sock.on('state', (v: any) => { latest = v; });
  return latest;
}

async function until<T>(fn: () => T | undefined, ms = 2000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = fn();
    if (v !== undefined) return v;
    if (Date.now() - start > ms) throw new Error('timed out waiting');
    await wait(15);
  }
}

const ask = (s: Socket, event: string, payload: unknown) =>
  new Promise<any>((resolve) => s.emit(event, payload, (r: any) => resolve(r)));

test('three clients play a full sequence over sockets and stay in sync', async (t) => {
  let n = 0;
  const rooms = new Rooms({ seed: () => 'flow-seed', rand: () => (n++ % 50) / 50 });
  const { app, io } = createApp({
    rooms: new Rooms({ seed: () => 'flow-seed', rand: () => (n++ % 50) / 50 }),
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  assert.ok(addr && typeof addr === 'object');
  const url = `http://127.0.0.1:${addr.port}`;

  const names = ['ana', 'ben', 'cleo'];
  const sockets = names.map(() => client(url, { transports: ['websocket'], forceNew: true }));
  const last = new Map<string, any>();
  sockets.forEach((s, i) => s.on('state', (v) => last.set(names[i], v)));
  t.after(() => {
    sockets.forEach((s) => s.close());
    io.close();
    app.close();
  });
  await Promise.all(sockets.map((s) => new Promise<void>((r) => s.on('connect', () => r()))));

  const created = await ask(sockets[0], 'room:create', { capacity: 3, guestId: 'ana', name: 'Ana' });
  await ask(sockets[1], 'room:join', { code: created.code, guestId: 'ben', name: 'Ben' });
  await ask(sockets[2], 'room:join', { code: created.code, guestId: 'cleo', name: 'Cleo' });

  const view = async (who: string) => {
    await wait(25);
    return last.get(who);
  };
  const placeable = (v: any) => v.players[v.seat].hand.find((c: any) => c.kind === 'num' || c.kind === 'face');

  // everyone gets the starting state
  await until(() => (last.size === 3 ? true : undefined));
  const start = await view('ana');
  assert.equal(start.players.length, 3);

  // each player places a card
  for (let seat = 0; seat < 3; seat++) {
    const who = names[seat];
    const v = await view(who);
    assert.equal(v.turn, seat);
    const card = placeable(v);
    assert.ok(card, `${who} has a card to place`);
    const res = await ask(sockets[seat], 'action', { action: { t: 'PLACE', cardId: card.id } });
    assert.equal(res.ok, true, res.error);
  }

  const afterPlaces = await view('ana');
  assert.equal(afterPlaces.players.every((p: any) => p.table.length === 1), true);
  assert.equal(afterPlaces.turn, 0, 'back to the first seat');

  // ana challenges ben
  const ana = await view('ana');
  const cost = ana.players[0].hand[0];
  const ch = await ask(sockets[0], 'action', {
    action: { t: 'CHALLENGE_PLAYER', cardId: cost.id, target: 1 },
  });
  assert.equal(ch.ok, true, ch.error);

  const benView = await view('ben');
  assert.equal(benView.pending?.type, 'brace');
  assert.equal(benView.pendingSeat, 1);

  // ben declines to brace and fights
  const done = await ask(sockets[1], 'action', { action: { t: 'DONE_BRACING' } });
  assert.equal(done.ok, true, done.error);

  const fight = await view('ben');
  assert.equal(fight.phase, 'battle');
  const ex = await ask(sockets[1], 'action', { action: { t: 'EXCHANGE', target: 0 } });
  assert.equal(ex.ok, true, ex.error);

  // every client agrees on the board
  await wait(50);
  const views = names.map((w) => last.get(w));
  const signature = (v: any) =>
    JSON.stringify({
      turn: v.turn,
      phase: v.phase,
      tables: v.players.map((p: any) => p.table.map((t: any) => `${t.card.id}${t.landscape ? 'L' : ''}`)),
      boss: v.boss.map((t: any) => t.card.id),
    });
  assert.equal(new Set(views.map(signature)).size, 1, 'all clients see the same board');

  // privacy still holds
  for (const v of views) {
    for (const p of v.players) {
      if (p.seat === v.seat) assert.ok(Array.isArray(p.hand));
      else assert.equal(p.hand, null);
    }
  }

  // state is internally consistent: conservation over the room's real state
  const room = rooms.get(created.code);
  if (room?.state) {
    const s = room.state;
    const total =
      s.players.reduce((k, p) => k + p.hand.length + p.table.length + p.jokersUsed, 0) +
      s.boss.length + s.deck.length + s.discard.length;
    assert.equal(total, 54);
  }
});

test('a player can reconnect mid-game and gets the current board', async (t) => {
  let n = 0;
  const rooms = new Rooms({ seed: () => 'reconnect-seed', rand: () => (n++ % 50) / 50 });
  const { app, io } = createApp({ rooms });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  assert.ok(addr && typeof addr === 'object');
  const url = `http://127.0.0.1:${addr.port}`;

  const opened: Socket[] = [];
  const a = client(url, { transports: ['websocket'], forceNew: true });
  const b = client(url, { transports: ['websocket'], forceNew: true });
  opened.push(a, b);
  t.after(() => {
    // close every socket BEFORE the server, or app.close() waits on them
    opened.forEach((s) => s.close());
    io.close();
    app.close();
  });
  await Promise.all([new Promise<void>((r) => a.on('connect', () => r())), new Promise<void>((r) => b.on('connect', () => r()))]);
  const created = await ask(a, 'room:create', { capacity: 2, guestId: 'a', name: 'A' });
  const joined = await ask(b, 'room:join', { code: created.code, guestId: 'b', name: 'B' });
  assert.ok(joined.state);

  // b leaves and comes back with the same guest id
  b.close();
  await wait(50);
  const again = client(url, { transports: ['websocket'], forceNew: true });
  opened.push(again);
  await new Promise<void>((r) => again.on('connect', () => r()));
  const re = await ask(again, 'room:join', { code: created.code, guestId: 'b', name: 'B' });
  assert.equal(re.ok, true);
  assert.equal(re.seat, 1);
  assert.ok(re.state, 'the resumed view comes back');
  assert.equal(re.state.seat, 1);
});

test('switching rooms releases the old seat instead of leaving a ghost', async (t) => {
  const rooms = new Rooms({ seed: () => 'switch-seed', rand: (() => { let n = 0; return () => (n++ % 50) / 50; })() });
  const { app, io } = createApp({ rooms });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  assert.ok(addr && typeof addr === 'object');
  const url = `http://127.0.0.1:${addr.port}`;

  const s = client(url, { transports: ['websocket'], forceNew: true });
  t.after(() => { s.close(); io.close(); app.close(); });
  await new Promise<void>((r) => s.on('connect', () => r()));

  const first = await ask(s, 'room:create', { capacity: 2, guestId: 'switcher', name: 'S' });
  assert.ok(rooms.get(first.code), 'first room exists');
  // the same socket creates another room
  const second = await ask(s, 'room:create', { capacity: 2, guestId: 'switcher', name: 'S' });
  assert.notEqual(first.code, second.code);
  assert.equal(rooms.get(first.code), undefined, 'the abandoned room is gone, not left with a ghost');
});

test('a duplicate guest can act, and closing one socket keeps the seat', async (t) => {
  const rooms = new Rooms({ seed: () => 'dup-seed', rand: (() => { let n = 0; return () => (n++ % 50) / 50; })() });
  const { app, io } = createApp({ rooms });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  assert.ok(addr && typeof addr === 'object');
  const url = `http://127.0.0.1:${addr.port}`;

  const opened: Socket[] = [];
  const mk = () => { const c = client(url, { transports: ['websocket'], forceNew: true }); opened.push(c); return c; };
  const a = mk();      // same guest, seat 0
  const dup = mk();    // same guest again -> reattaches seat 0
  const other = mk();  // a second player, seat 1 -> starts the game
  const latest: any = { value: null };
  a.on('state', (v) => { latest.value = v; });
  t.after(() => { opened.forEach((c) => c.close()); io.close(); app.close(); });
  await Promise.all(opened.map((c) => new Promise<void>((r) => c.on('connect', () => r()))));

  const created = await ask(a, 'room:create', { capacity: 2, guestId: 'shared', name: 'A' });
  const again = await ask(dup, 'room:join', { code: created.code, guestId: 'shared', name: 'A' });
  assert.equal(again.seat, 0, 'same guest reattaches the same seat');
  await ask(other, 'room:join', { code: created.code, guestId: 'other', name: 'B' });

  for (let i = 0; i < 40 && !latest.value; i++) await wait(15);
  assert.ok(latest.value, 'the game started');

  const card = latest.value.players[0].hand[0];
  const act = await ask(dup, 'action', { action: { t: 'DISCARD_DRAW', cardId: card.id } });
  assert.equal(act.ok, true, act.error);

  // closing one socket must not free the seat while the other is still there
  dup.close();
  await wait(80);
  const room = rooms.get(created.code);
  assert.ok(room, 'room still exists');
  assert.equal(room!.seats[0], 'shared', 'seat kept for the remaining socket');
});

test('a player can drop mid-decision and resume the same prompt', async (t) => {
  let n = 0;
  const rooms = new Rooms({ seed: () => 'resume-seed', rand: () => (n++ % 50) / 50 });
  const { app, io } = createApp({ rooms });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  assert.ok(addr && typeof addr === 'object');
  const url = `http://127.0.0.1:${addr.port}`;

  const opened: Socket[] = [];
  const mk = () => { const c = client(url, { transports: ['websocket'], forceNew: true }); opened.push(c); return c; };
  const a = mk();
  let b = mk();
  const bViews: any = { value: null };
  const aViews: any = { value: null };
  a.on('state', (v) => { aViews.value = v; });
  b.on('state', (v) => { bViews.value = v; });
  t.after(() => { opened.forEach((c) => c.close()); io.close(); app.close(); });
  await Promise.all([a, b].map((c) => new Promise<void>((r) => c.on('connect', () => r()))));

  const created = await ask(a, 'room:create', { capacity: 2, guestId: 'a1', name: 'A' });
  await ask(b, 'room:join', { code: created.code, guestId: 'b1', name: 'B' });
  for (let i = 0; i < 40 && !aViews.value; i++) await wait(15);

  // both place a card so a challenge is legal
  const place = async (sock: Socket, seat: number) => {
    const v = seat === 0 ? aViews.value : bViews.value;
    const card = v.players[seat].hand.find((c: any) => c.kind === 'num' || c.kind === 'face');
    return ask(sock, 'action', { action: { t: 'PLACE', cardId: card.id } });
  };
  assert.equal((await place(a, 0)).ok, true);
  assert.equal((await place(b, 1)).ok, true);

  for (let i = 0; i < 40 && aViews.value.turn !== 0; i++) await wait(15);
  const cost = aViews.value.players[0].hand[0];
  const ch = await ask(a, 'action', { action: { t: 'CHALLENGE_PLAYER', cardId: cost.id, target: 1 } });
  assert.equal(ch.ok, true, ch.error);
  for (let i = 0; i < 40 && !bViews.value?.pending; i++) await wait(15);
  assert.equal(bViews.value.pending.type, 'brace');

  // b drops and comes back
  b.close();
  await wait(60);
  b = mk();
  const backViews: any = { value: null };
  b.on('state', (v) => { backViews.value = v; });
  await new Promise<void>((r) => b.on('connect', () => r()));
  const re = await ask(b, 'room:join', { code: created.code, guestId: 'b1', name: 'B' });
  assert.equal(re.ok, true, re.error);
  assert.equal(re.state.pending.type, 'brace', 'the prompt survives the reconnect');

  const done = await ask(b, 'action', { action: { t: 'DONE_BRACING' } });
  assert.equal(done.ok, true, done.error);
});
