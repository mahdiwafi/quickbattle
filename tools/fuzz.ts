/** Random-play fuzzer: drives thousands of legal-ish actions and checks invariants. */
import { createGame } from '../src/state.ts';
import type { GameState, Pending } from '../src/state.ts';
import { reduce } from '../src/reduce.ts';
import type { Action } from '../src/reduce.ts';
import { makeRng } from '../src/rng.ts';

const owner = (p: Pending): number =>
  p.type === 'take' ? p.winner : p.seat;

function pick<T>(xs: T[], rnd: () => number): T {
  return xs[Math.floor(rnd() * xs.length)];
}

function candidates(s: GameState, rnd: () => number): { action: Action; actor: number }[] {
  const out: { action: Action; actor: number }[] = [];
  if (s.pending.length) {
    const p = s.pending[0];
    const actor = owner(p);
    const player = s.players[actor];
    if (p.type === 'brace') {
      const placeable = player.hand.filter((c) => c.kind === 'num' || c.kind === 'face');
      if (placeable.length) {
        const card = pick(placeable, rnd);
        const replaceId = player.table.length >= 4 && player.table.length
          ? pick(player.table, rnd).card.id : undefined;
        out.push({ action: { t: 'BRACE', cardId: card.id, replaceId }, actor });
      }
      out.push({ action: { t: 'DONE_BRACING' }, actor });
    } else if (p.type === 'landscape') {
      const open = player.table.filter((t) => !t.landscape);
      if (open.length) out.push({ action: { t: 'CHOOSE_LANDSCAPE', cardId: pick(open, rnd).card.id }, actor });
    } else if (p.type === 'take') {
      const loser = s.players[p.loser];
      out.push({ action: { t: 'TAKE', cardId: null }, actor });
      if (loser.table.length) out.push({ action: { t: 'TAKE', cardId: pick(loser.table, rnd).card.id }, actor });
    } else if (p.type === 'bossTake') {
      out.push({ action: { t: 'TAKE', cardId: null }, actor });
      if (s.boss.length) out.push({ action: { t: 'TAKE', cardId: pick(s.boss, rnd).card.id }, actor });
    } else if (p.type === 'revive') {
      out.push({ action: { t: 'REVIVE', yes: true }, actor });
      out.push({ action: { t: 'REVIVE', yes: false }, actor });
    }
    return out;
  }

  const actor = s.turn;
  const me = s.players[actor];
  // healing is legal for the turn player in both branches
  for (const t of me.table) {
    if (!t.landscape) continue;
    for (const card of me.hand) {
      const suit = !!card.suit && card.suit === t.card.suit;
      const colour = card.kind === 'joker' && card.color === t.card.color;
      if (suit || colour) out.push({ action: { t: 'HEAL', cardId: card.id, targetId: t.card.id }, actor });
    }
  }

  const inBattle = s.battle?.status === 'halted' && s.battle.participants.includes(actor);
  if (inBattle) {
    for (const seat of s.battle!.participants) {
      if (seat !== actor) out.push({ action: { t: 'EXCHANGE', target: seat }, actor });
    }
    return out;
  }

  const placeable = me.hand.filter((c) => c.kind === 'num' || c.kind === 'face');
  for (const card of placeable) {
    const replaceId = me.table.length >= 4 && me.table.length
      ? pick(me.table, rnd).card.id : undefined;
    out.push({ action: { t: 'PLACE', cardId: card.id, replaceId }, actor });
  }
  if (me.hand.length < 2) out.push({ action: { t: 'DRAW' }, actor });
  for (const card of me.hand) out.push({ action: { t: 'DISCARD_DRAW', cardId: card.id }, actor });

  if (!s.battle) {
    for (const other of s.players) {
      if (other.seat === actor || other.eliminated || other.shielded) continue;
      if (me.table.length === 0 || other.table.length === 0) continue;
      if (Math.abs(me.table.length - other.table.length) > 1) continue;
      for (const card of me.hand) {
        out.push({ action: { t: 'CHALLENGE_PLAYER', cardId: card.id, target: other.seat }, actor });
      }
    }
    if (s.boss.length) {
      for (const card of me.hand) out.push({ action: { t: 'CHALLENGE_BOSS', cardId: card.id }, actor });
    }
  }
  for (const joker of me.hand.filter((c) => c.kind === 'joker')) {
    for (const other of s.players) {
      if (other.seat === actor || other.eliminated) continue;
      if (other.table.filter((t) => !t.landscape).length < 2) continue;
      for (const t of other.table) {
        if (!t.landscape && t.card.color === joker.color) {
          out.push({ action: { t: 'JOKER_STRIKE', jokerId: joker.id, targetSeat: other.seat, targetId: t.card.id }, actor });
        }
      }
    }
  }
  if (s.battle && !s.battle.participants.includes(actor) && me.hand.length >= 2 && me.table.length > 0) {
    out.push({ action: { t: 'JOIN_BATTLE', cardIds: [me.hand[0].id, me.hand[1].id] }, actor });
  }

  return out;
}

function check(s: GameState, where: string): void {
  const total =
    s.players.reduce((n, p) => n + p.hand.length + p.table.length + p.jokersUsed, 0) +
    s.boss.length + s.deck.length + s.discard.length;
  if (total !== 54) throw new Error(`${where}: card conservation broken (${total})`);
  for (const p of s.players) {
    if (p.hand.length > 2) throw new Error(`${where}: hand > 2`);
    if (p.table.length > 4) throw new Error(`${where}: table > 4`);
  }
  if (s.battle && s.battle.participants.length < 2) throw new Error(`${where}: battle with <2 participants`);
}

let games = 0;
let actions = 0;
let last: GameState | null = null;
const seen = new Set<string>();
const SEEDS = Number(process.env.SEEDS ?? 60);
for (let seed = 1; seed <= SEEDS; seed++) {
  const players = 2 + (seed % 5); // 2..6
  const rnd = makeRng(`fuzz-${seed}`);
  let s = createGame(`fuzz-${seed}`, players);
  if (seed % 3 === 0) {
    const joker = s.deck.find((c) => c.kind === 'joker');
    if (joker && s.players[0].hand.length) {
      s.deck.splice(s.deck.indexOf(joker), 1);
      s.discard.push(s.players[0].hand[0]);
      s.players[0].hand[0] = joker;
    }
  }
  check(s, 'setup');
  for (let step = 0; step < 400; step++) {
    if (s.phase === 'over') break;
    const options = candidates(s, rnd);
    if (!options.length) break;
    const { action, actor } = options[Math.floor(rnd() * options.length)];
    try {
      s = reduce(s, action, actor);
      actions += 1;
      seen.add(action.t);
      check(s, `seed ${seed} step ${step} ${action.t}`);
    } catch (err) {
      const msg = (err as Error).message;
      if (err instanceof TypeError) throw err;
      // rejected actions are fine; note unexpected rejections
      if (!/not your|invalid|full|hand is|battle|suit|colour|protected|difference|nothing|pending|choose|resolve|locked|empty table|place a card|no cards on the table|only one card/i.test(msg)) {
        throw new Error(`unexpected rejection: ${msg} (${action.t})`);
      }
    }
  }
  last = s;
  games += 1;
}
let checksum = 0;
if (last) {
  for (const p of last.players) checksum = (checksum * 31 + p.hand.length + p.table.length) >>> 0;
  checksum = (checksum + last.deck.length + last.discard.length * 7 + last.turnCount) >>> 0;
}
console.log(`ok: ${games} games, ${actions} applied actions, ${seen.size} action types, checksum ${checksum}`);
console.log('types exercised:', [...seen].sort().join(', '));
