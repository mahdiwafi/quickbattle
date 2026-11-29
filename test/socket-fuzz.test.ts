import test from 'node:test';
import assert from 'node:assert/strict';
import { io as client, type Socket } from 'socket.io-client';
import { createApp } from '../src/server/app.ts';
import { Rooms } from '../src/server/rooms.ts';
import { makeRng } from '../src/rng.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ask = (s: Socket, event: string, payload: unknown) =>
  new Promise<any>((resolve) => s.emit(event, payload, (r: any) => resolve(r)));

const pick = (xs: any[], rnd: () => number): any => xs[Math.floor(rnd() * xs.length)];

/** Build a legal-ish action purely from a client's view (what the UI has). */
function chooseAction(v: any, rnd: () => number): any {
  const me = v.players[v.seat];
  const hand = me.hand as any[];
  const placeable = hand.filter((c) => c.kind === 'num' || c.kind === 'face');

  if (v.pending) {
    const p = v.pending;
    if (p.type === 'brace') {
      if (placeable.length && rnd() < 0.6) {
        const card = pick(placeable, rnd);
        const replaceId = me.table.length >= 4 ? pick(me.table, rnd).card.id : undefined;
        return { t: 'BRACE', cardId: card.id, replaceId };
      }
      return { t: 'DONE_BRACING' };
    }
    if (p.type === 'landscape') {
      const open = me.table.filter((t: any) => !t.landscape);
      return open.length ? { t: 'CHOOSE_LANDSCAPE', cardId: pick(open, rnd).card.id } : null;
    }
    if (p.type === 'take') {
      const loser = v.players[p.loser];
      return loser.table.length && rnd() < 0.7
        ? { t: 'TAKE', cardId: pick(loser.table, rnd).card.id }
        : { t: 'TAKE', cardId: null };
    }
    if (p.type === 'bossTake') {
      return v.boss.length ? { t: 'TAKE', cardId: pick(v.boss, rnd).card.id } : { t: 'TAKE', cardId: null };
    }
    if (p.type === 'revive') return { t: 'REVIVE', yes: rnd() < 0.7 };
    return null;
  }

  if (v.phase === 'battle') {
    const foes = v.battle.participants.filter((s: number) => s !== v.seat);
    return foes.length ? { t: 'EXCHANGE', target: pick(foes, rnd) } : null;
  }
  if (v.phase === 'over' || v.turn !== v.seat) return null;

  const options: any[] = [];
  for (const card of placeable) {
    const replaceId = me.table.length >= 4 ? pick(me.table, rnd).card.id : undefined;
    options.push({ t: 'PLACE', cardId: card.id, replaceId });
  }
  if (hand.length < 2) options.push({ t: 'DRAW' });
  for (const card of hand) options.push({ t: 'DISCARD_DRAW', cardId: card.id });

  if (!v.battle) {
    for (const other of v.players) {
      if (other.seat === v.seat || other.eliminated || other.shielded) continue;
      if (me.table.length === 0 || other.table.length === 0) continue;
      if (Math.abs(me.table.length - other.table.length) > 1) continue;
      for (const card of hand) options.push({ t: 'CHALLENGE_PLAYER', cardId: card.id, target: other.seat });
    }
    if (v.boss.length) for (const card of hand) options.push({ t: 'CHALLENGE_BOSS', cardId: card.id });
    for (const joker of hand.filter((c) => c.kind === 'joker')) {
      for (const other of v.players) {
        if (other.seat === v.seat || other.eliminated) continue;
        if (other.table.filter((t: any) => !t.landscape).length < 2) continue;
        for (const t of other.table) {
          if (!t.landscape && t.card.color === joker.color) {
            options.push({ t: 'JOKER_STRIKE', jokerId: joker.id, targetSeat: other.seat, targetId: t.card.id });
          }
        }
      }
    }
  } else if (!v.battle.participants.includes(v.seat) && hand.length >= 2 && me.table.length > 0) {
    options.push({ t: 'JOIN_BATTLE', cardIds: [hand[0].id, hand[1].id] });
  }

  for (const t of me.table) {
    if (!t.landscape) continue;
    for (const card of hand) {
      const suit = !!card.suit && card.suit === t.card.suit;
      const colour = card.kind === 'joker' && card.color === t.card.color;
      if (suit || colour) options.push({ t: 'HEAL', cardId: card.id, targetId: t.card.id });
    }
  }
  return options.length ? pick(options, rnd) : null;
}

const signature = (v: any) => JSON.stringify({
  turn: v.turn,
  phase: v.phase,
  pending: v.pending,
  boss: v.boss.map((t: any) => t.card.id),
  tables: v.players.map((p: any) => p.table.map((t: any) => `${t.card.id}${t.landscape ? 'L' : ''}${t.locked ? 'K' : ''}`)),
  hands: v.players.map((p: any) => p.handCount),
});

test('random play from client views keeps everyone in sync', async (t) => {
  let n = 0;
  const rooms = new Rooms({ seed: () => 'socket-fuzz', rand: () => (n++ % 97) / 97 });
  const { app, io } = createApp({ rooms });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  assert.ok(addr && typeof addr === 'object');
  const url = `http://127.0.0.1:${addr.port}`;

  const seats = 4;
  const names = Array.from({ length: seats }, (_, i) => `p${i}`);
  const sockets = names.map(() => client(url, { transports: ['websocket'], forceNew: true }));
  const last = new Map<string, any>();
  sockets.forEach((s, i) => s.on('state', (v) => last.set(names[i], v)));
  t.after(() => {
    sockets.forEach((s) => s.close());
    io.close();
    app.close();
  });
  await Promise.all(sockets.map((s) => new Promise<void>((r) => s.on('connect', () => r()))));

  const converged = async (): Promise<boolean> => {
    for (let i = 0; i < 60; i++) {
      const views = names.map((x) => last.get(x)).filter(Boolean);
      if (views.length === seats && new Set(views.map(signature)).size === 1) return true;
      await wait(5);
    }
    return false;
  };

  const rnd = makeRng('socket-fuzz-actions');
  let applied = 0;
  let rejected = 0;
  const rejections = new Map<string, number>();

  for (let game = 0; game < 3; game++) {
    last.clear();
    const created = await ask(sockets[0], 'room:create', {
      capacity: seats,
      guestId: `${names[0]}-${game}`,
      name: 'P0',
    });
    for (let i = 1; i < seats; i++) {
      const res = await ask(sockets[i], 'room:join', {
        code: created.code,
        guestId: `${names[i]}-${game}`,
        name: `P${i}`,
      });
      assert.equal(res.ok, true, res.error);
    }
    assert.ok(await converged(), `game ${game}: initial states converge`);

    for (let step = 0; step < 400; step++) {
      const views = names.map((x) => last.get(x));
      if (views.some((v) => !v)) break;
      if (views.every((v) => v.phase === 'over')) break;

      const actor = views.findIndex((v) =>
        v.pending ? v.pendingSeat === v.seat : v.turn === v.seat,
      );
      if (actor < 0) break;

      const action = chooseAction(views[actor], rnd);
      if (!action) break;

      const res = await ask(sockets[actor], 'action', { action });
      if (!res.ok) {
        rejected += 1;
        rejections.set(res.error, (rejections.get(res.error) ?? 0) + 1);
      } else {
        applied += 1;
      }
      if (!(await converged())) {
        assert.fail(`game ${game}: clients diverged after ${JSON.stringify(action)}`);
      }

      const room = rooms.get(created.code);
      if (room?.state) {
        const st = room.state;
        const total =
          st.players.reduce((k, p) => k + p.hand.length + p.table.length + p.jokersUsed, 0) +
          st.boss.length + st.deck.length + st.discard.length;
        assert.equal(total, 54, `game ${game}: conservation broken at step ${step}`);
      }
    }
  }

  console.log(`socket fuzz: ${applied} actions applied, ${rejected} rejected`);
  if (rejections.size) {
    console.log('  rejections:', [...rejections].map(([m, c]) => `${c}x ${m}`).join(' | '));
  }
  assert.ok(applied > 150, `expected real games, applied ${applied}`);
  assert.ok(
    rejected / Math.max(1, applied + rejected) < 0.15,
    `too many rejections: ${rejected}. ${[...rejections].map(([m, c]) => `${c}x ${m}`).join(' | ')}`,
  );
});
