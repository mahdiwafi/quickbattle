import type { Card, TableCard } from './types.ts';
import { hp } from './types.ts';
import { drawCards } from './cards.ts';
import { rollTwoDice, total } from './dice.ts';
import { activatable, resolveExchange } from './battle.ts';
import { rngFn } from './rng.ts';
import type { Battle, GameState, Pending, Player } from './state.ts';

export const EXCHANGES_PER_TURN = 2;
const MAX_BOSS_EXCHANGES = 1000;

export type Action =
  | { t: 'PLACE'; cardId: string; replaceId?: string }
  | { t: 'DRAW' }
  | { t: 'DISCARD_DRAW'; cardId: string }
  | { t: 'CHALLENGE_PLAYER'; cardId: string; target: number }
  | { t: 'CHALLENGE_BOSS'; cardId: string }
  | { t: 'JOIN_BATTLE'; cardIds: [string, string] }
  | { t: 'EXCHANGE'; target: number }
  | { t: 'JOKER_STRIKE'; jokerId: string; targetSeat: number; targetId: string }
  | { t: 'BRACE'; cardId: string; replaceId?: string }
  | { t: 'DONE_BRACING' }
  | { t: 'CHOOSE_LANDSCAPE'; cardId: string }
  | { t: 'TAKE'; cardId: string | null; replaceId?: string }
  | { t: 'REVIVE'; yes: boolean }
  | { t: 'HEAL'; cardId: string; targetId: string };

export function reduce(state: GameState, action: Action, actor?: number): GameState {
  const s = structuredClone(state);
  apply(s, action, actor);
  return s;
}

function pendingOwner(p: { type: string; seat?: number; winner?: number }): number {
  return p.type === 'take' ? (p.winner as number) : (p.seat as number);
}

// ---------------------------------------------------------------- helpers

function log(s: GameState, text: string): void {
  s.log.push({ turn: s.turnCount, round: s.round, actor: s.turn, text });
  if (s.log.length > 400) s.log.shift();
}

function current(s: GameState): Player {
  return s.players[s.turn];
}

function alive(s: GameState): Player[] {
  return s.players.filter((p) => !p.eliminated);
}

function removeFromHand(player: Player, cardId: string): Card {
  const i = player.hand.findIndex((c) => c.id === cardId);
  if (i < 0) throw new Error(`card ${cardId} not in hand`);
  return player.hand.splice(i, 1)[0];
}

function drawIntoHand(s: GameState, player: Player): Card | null {
  const card = drawOne(s);
  if (card) player.hand.push(card);
  return card;
}

function drawOne(s: GameState): Card | null {
  const res = drawCards(s.deck, s.discard, 1, rngFn(s.rng));
  s.deck = res.drawPile;
  s.discard = res.discard;
  return res.drawn[0] ?? null;
}

function giveCard(s: GameState, player: Player, card: Card, replaceId?: string): void {
  if (replaceId) {
    const i = player.table.findIndex((t) => t.card.id === replaceId);
    if (i < 0) throw new Error('invalid replacement');
    const [removed] = player.table.splice(i, 1);
    s.discard.push(removed.card);
    player.table.push({ card, landscape: false, locked: false });
    return;
  }
  if (player.table.length < 4) {
    player.table.push({ card, landscape: false, locked: false });
  } else if (player.hand.length < 2) {
    player.hand.push(card);
  } else {
    s.discard.push(card);
  }
}

function advanceTurn(s: GameState): void {
  const previous = s.turn;
  if (s.players[s.turn]) s.players[s.turn].shielded = false;
  if (alive(s).length <= 1) {
    s.phase = 'over';
    s.winner = alive(s)[0]?.seat ?? null;
    return;
  }
  let next = s.turn;
  for (let i = 1; i <= s.players.length; i++) {
    const seat = (s.turn + i) % s.players.length;
    if (!s.players[seat].eliminated) {
      next = seat;
      break;
    }
  }
  s.turnCount += 1;
  if (next <= previous) s.round += 1;
  s.turn = next;
  const inBattle =
    s.battle?.status === 'halted' && s.battle.participants.includes(s.turn);
  s.phase = inBattle ? 'battle' : 'draw';
  s.exchangesLeft = inBattle ? EXCHANGES_PER_TURN : 0;
}

function queue(s: GameState, p: Pending): void {
  s.pending.push(p);
}

function maybeFinish(s: GameState): void {
  if (s.pending.length > 0) return;
  if (s.battle?.status === 'finished') {
    for (const seat of s.battle.participants) {
      for (const t of s.players[seat].table) if (!t.locked) t.landscape = false;
    }
    log(s, `battle finished; all cards upright`);
    s.battle = null;
    advanceTurn(s);
    return;
  }
  if (s.phase === 'battle' && s.exchangesLeft > 0) return; // same player keeps going
  advanceTurn(s);
}

// ---------------------------------------------------------------- pending

function applyPending(s: GameState, action: Action): void {
  const p = s.pending[0];

  if (p.type === 'brace') {
    if (action.t === 'DONE_BRACING') {
      s.pending.shift();
      maybeFinish(s);
      return;
    }
    if (action.t !== 'BRACE') throw new Error('place cards from your hand, or finish bracing');
    const player = s.players[p.seat];
    const card = player.hand.find((c) => c.id === action.cardId);
    if (!card) throw new Error('card not in hand');
    if (card.kind !== 'num' && card.kind !== 'face') throw new Error('card cannot be placed');
    let replaced: TableCard | undefined;
    if (player.table.length >= 4) {
      if (!action.replaceId) throw new Error('table is full: choose a card to replace');
      const i = player.table.findIndex((t) => t.card.id === action.replaceId);
      if (i < 0) throw new Error('invalid replace target');
      replaced = player.table.splice(i, 1)[0];
    }
    player.hand.splice(player.hand.indexOf(card), 1);
    player.table.push({ card, landscape: false });
    if (replaced) s.discard.push(replaced.card);
    log(s, `seat ${p.seat} braces by placing a card${replaced ? ' (replacing one)' : ''}`);
    return;
  }

  if (p.type === 'landscape') {
    if (action.t !== 'CHOOSE_LANDSCAPE') throw new Error('must choose a landscape card');
    const player = s.players[p.seat];
    const target = player.table.find((t) => t.card.id === action.cardId && !t.landscape);
    if (!target) throw new Error('invalid landscape target');
    target.landscape = true;
    p.count -= 1;
    log(s, `seat ${p.seat}: a card turns landscape`);
    if (p.count === 0) {
      s.pending.shift();
      checkDefeat(s, p.seat, p.by);
    }
    maybeFinish(s);
    return;
  }

  if (p.type === 'take') {
    if (action.t !== 'TAKE') throw new Error('must resolve the take');
    if (action.cardId) {
      const loser = s.players[p.loser];
      const i = loser.table.findIndex((t) => t.card.id === action.cardId);
      if (i < 0) throw new Error('invalid take target');
      const [taken] = loser.table.splice(i, 1);
      giveCard(s, s.players[p.winner], taken.card, action.replaceId);
      log(s, `seat ${p.winner} takes a card from seat ${p.loser}`);
    }
    s.pending.shift();
    // only ask about a revive if there is actually a joker to spend
    const loser = s.players[p.loser];
    if (loser.hand.some((c) => c.kind === 'joker')) {
      queue(s, { type: 'revive', seat: p.loser });
    } else {
      loser.eliminated = true;
      log(s, `seat ${p.loser} is eliminated`);
    }
    maybeFinish(s);
    return;
  }

  if (p.type === 'bossTake') {
    if (action.t !== 'TAKE') throw new Error('must resolve the boss take');
    if (action.cardId) {
      const i = s.boss.findIndex((t) => t.card.id === action.cardId);
      if (i < 0) throw new Error('invalid boss card');
      const [taken] = s.boss.splice(i, 1);
      giveCard(s, s.players[p.seat], taken.card, action.replaceId);
      log(s, `seat ${p.seat} takes a card from the boss`);
    }
    s.pending.shift();
    maybeFinish(s);
    return;
  }

  // revive
  if (action.t !== 'REVIVE') throw new Error('must resolve the revive');
  const player = s.players[p.seat];
  const jokerIndex = player.hand.findIndex((c) => c.kind === 'joker');
  if (action.yes && jokerIndex >= 0) {
    player.hand.splice(jokerIndex, 1);
    player.jokersUsed += 1;
    for (const t of player.table) { t.landscape = false; t.locked = false; }
    player.shielded = true;
    log(s, `seat ${p.seat} revives and is protected until their next turn ends`);
  } else {
    player.eliminated = true;
    log(s, `seat ${p.seat} is eliminated`);
  }
  s.pending.shift();
  maybeFinish(s);
}

function checkDefeat(s: GameState, seat: number, by: number): void {
  const player = s.players[seat];
  if (hp(player.table) > 0) return;
  if (s.battle) s.battle.status = 'finished';
  if (by >= 0 && !s.players[by].eliminated) {
    queue(s, { type: 'take', winner: by, loser: seat });
  } else {
    // no winner to take a card (e.g. the boss), so settle the revive now
    const loser = s.players[seat];
    if (loser.hand.some((c) => c.kind === 'joker')) {
      queue(s, { type: 'revive', seat });
    } else {
      loser.eliminated = true;
    }
  }
  log(s, `seat ${seat} defeated`);
}

// ---------------------------------------------------------------- exchanges

function doExchange(s: GameState, actor: number, target: number): void {
  const a = s.players[actor];
  const b = s.players[target];
  const ra = rollTwoDice(rngFn(s.rng));
  const rb = rollTwoDice(rngFn(s.rng));
  const A = activatable(a.table, total(ra));
  const B = activatable(b.table, total(rb));
  const out = resolveExchange(A, B);
  s.exchangeSeq += 1;
  s.lastExchange = {
    id: s.exchangeSeq,
    kind: 'player',
    aSeat: actor,
    bSeat: target,
    aDice: [ra[0], ra[1]],
    bDice: [rb[0], rb[1]],
    aSuits: A.flatMap((t) => (t.card.suit ? [t.card.suit] : [])),
    bSuits: B.flatMap((t) => (t.card.suit ? [t.card.suit] : [])),
    outcome: out.kind === 'draw' ? 'draw' : out.winner,
    reason: out.kind === 'draw' ? out.reason : out.reason,
  };
  s.exchangeHistory.push(s.lastExchange);
  if (s.exchangeHistory.length > 50) s.exchangeHistory.shift();

  if (out.kind === 'hit') {
    const loser = out.winner === 'a' ? target : actor;
    const by = out.winner === 'a' ? actor : target;
    queue(s, { type: 'landscape', seat: loser, count: 1, by });
  }

  s.exchangesLeft -= 1;
  maybeFinish(s);
}

// ---------------------------------------------------------------- actions

function apply(s: GameState, action: Action, actor?: number): void {
  if (s.phase === 'over') throw new Error('game is over');

  if (s.pending.length > 0) {
    const owner = pendingOwner(s.pending[0]);
    if (actor != null && actor !== owner) throw new Error('not your decision to make');
    applyPending(s, action);
    return;
  }

  if (action.t === 'HEAL') {
    if (actor != null && !s.players[actor]) throw new Error('unknown seat');
    heal(s, action, actor);
    return;
  }

  if (actor != null && actor !== s.turn) throw new Error('not your turn');

  const player = current(s);
  const inBattle =
    s.battle?.status === 'halted' && s.battle.participants.includes(player.seat);

  if (inBattle) {
    if (action.t !== 'EXCHANGE') throw new Error('you are in a battle: exchange first');
    if (!s.battle!.participants.includes(action.target) || action.target === player.seat) {
      throw new Error('invalid exchange target');
    }
    doExchange(s, player.seat, action.target);
    return;
  }

  switch (action.t) {
    case 'PLACE': {
      const card = removeFromHand(player, action.cardId);
      if (card.kind !== 'num' && card.kind !== 'face') throw new Error('card cannot be placed');
      if (player.table.length >= 4) {
        if (!action.replaceId) throw new Error('table is full: choose a card to replace');
        const i = player.table.findIndex((t) => t.card.id === action.replaceId);
        if (i < 0) throw new Error('invalid replace target');
        const [removed] = player.table.splice(i, 1);
        s.discard.push(removed.card);
      }
      player.table.push({ card, landscape: false });
      const drawn = drawIntoHand(s, player);
      log(s, `seat ${player.seat} places a card${drawn ? ' and draws 1' : ''}`);
      maybeFinish(s);
      return;
    }
    case 'DRAW': {
      if (player.hand.length >= 2) throw new Error('hand is full');
      const drawn = drawIntoHand(s, player);
      log(s, `seat ${player.seat} draws${drawn ? '' : ' nothing'}`);
      maybeFinish(s);
      return;
    }
    case 'DISCARD_DRAW': {
      const card = removeFromHand(player, action.cardId);
      s.discard.push(card);
      const drawn = drawIntoHand(s, player);
      log(s, `seat ${player.seat} discards a card${drawn ? ' and draws 1' : ''}`);
      maybeFinish(s);
      return;
    }
    case 'CHALLENGE_PLAYER': {
      if (s.battle) throw new Error('a battle is already running');
      const target = s.players[action.target];
      if (!target || target.seat === player.seat || target.eliminated) throw new Error('invalid target');
      if (target.shielded) throw new Error('that player is protected after a revive');
      const tableCards = (p: Player) => p.table.length;
      if (Math.abs(tableCards(player) - tableCards(target)) > 1) {
        throw new Error('card difference must be at most 1');
      }
      const card = removeFromHand(player, action.cardId);
      s.discard.push(card);
      s.battle = {
        kind: 'player',
        participants: [player.seat, target.seat],
        initiator: player.seat,
        status: 'halted',
      };
      log(s, `seat ${player.seat} challenges seat ${target.seat}`);
      queue(s, { type: 'brace', seat: target.seat });
      maybeFinish(s);
      return;
    }
    case 'CHALLENGE_BOSS': {
      if (s.battle) throw new Error('a battle is already running');
      if (s.boss.length === 0) throw new Error('the boss is gone');
      const card = removeFromHand(player, action.cardId);
      s.discard.push(card);
      log(s, `seat ${player.seat} challenges the boss`);
      bossFight(s, player);
      return;
    }
    case 'JOKER_STRIKE': {
      const joker = player.hand.find((c) => c.id === action.jokerId);
      if (!joker || joker.kind !== 'joker') throw new Error('not a joker');
      const target = s.players[action.targetSeat];
      if (!target || target.seat === player.seat || target.eliminated) throw new Error('invalid target');
      const card = target.table.find((t) => t.card.id === action.targetId && !t.landscape);
      if (!card) throw new Error('invalid card');
      if (target.table.filter((t) => !t.landscape).length < 2) {
        throw new Error('cannot strike a player who has only one card standing');
      }
      if (joker.color == null || joker.color !== card.card.color) {
        throw new Error('a joker only disables cards of its own colour');
      }
      player.hand.splice(player.hand.indexOf(joker), 1);
      s.discard.push(joker);
      card.landscape = true;
      card.locked = true;
      log(s, `seat ${player.seat} uses a ${joker.color} joker to disable a card`);
      maybeFinish(s);
      return;
    }
    case 'JOIN_BATTLE': {
      if (!s.battle || s.battle.status !== 'halted') throw new Error('no battle to join');
      if (s.battle.participants.includes(player.seat)) throw new Error('already in the battle');
      const [c1, c2] = action.cardIds;
      if (c1 === c2) throw new Error('need two different cards');
      s.discard.push(removeFromHand(player, c1));
      s.discard.push(removeFromHand(player, c2));
      joinBattle(s, player.seat);
      return;
    }
    default:
      throw new Error(`action ${action.t} is not legal in the draw phase`);
  }
}

function heal(s: GameState, action: Extract<Action, { t: 'HEAL' }>, actor?: number): void {
  const player = s.players.find((p) =>
    (actor == null || p.seat === actor) &&
    p.hand.some((c) => c.id === action.cardId) &&
    p.table.some((t) => t.card.id === action.targetId),
  );
  if (!player || player.eliminated) throw new Error('invalid heal');
  const card = player.hand.find((c) => c.id === action.cardId)!;
  const target = player.table.find((t) => t.card.id === action.targetId)!;
  if (!target.landscape) throw new Error('that card is not landscape');

  const suitMatch = !!card.suit && card.suit === target.card.suit;
  const colourMatch = card.kind === 'joker' && card.color != null && card.color === target.card.color;

  if (target.locked) {
    if (!suitMatch && !colourMatch) {
      throw new Error('repair it with a card of the same suit, or a joker of the same colour');
    }
    player.hand.splice(player.hand.indexOf(card), 1);
    target.landscape = false;
    target.locked = false;
    s.discard.push(card);

    if (s.battle) {
      // inside a battle the repair is free, like any other heal
      log(s, `seat ${player.seat} repairs a locked card`);
      return;
    }
    if (s.turn !== player.seat || s.phase !== 'draw') {
      throw new Error('a joker-locked card needs a whole turn to repair');
    }
    log(s, `seat ${player.seat} spends a turn repairing a locked card`);
    maybeFinish(s);
    return;
  }

  if (!s.battle) throw new Error('healing only happens during a battle');
  if (!suitMatch) throw new Error('suit mismatch');
  player.hand.splice(player.hand.indexOf(card), 1);
  target.landscape = false;
  s.discard.push(card);
  log(s, `seat ${player.seat} heals a card`);
  // healing is free: no pending, no turn change
}

function bossFight(s: GameState, player: Player): void {
  for (let i = 0; i < MAX_BOSS_EXCHANGES; i++) {
    const rp = rollTwoDice(rngFn(s.rng));
    const rb = rollTwoDice(rngFn(s.rng));
    const P = activatable(player.table, total(rp));
    const B = activatable(s.boss, total(rb));
    const out = resolveExchange(P, B);
    s.exchangeSeq += 1;
    s.lastExchange = {
      id: s.exchangeSeq,
      kind: 'boss',
      aSeat: player.seat,
      bSeat: 'boss',
      aDice: [rp[0], rp[1]],
      bDice: [rb[0], rb[1]],
      aSuits: P.flatMap((t) => (t.card.suit ? [t.card.suit] : [])),
      bSuits: B.flatMap((t) => (t.card.suit ? [t.card.suit] : [])),
      outcome: out.kind === 'draw' ? 'draw' : out.winner,
      reason: out.kind === 'draw' ? out.reason : out.reason,
    };
    s.exchangeHistory.push(s.lastExchange);
    if (s.exchangeHistory.length > 50) s.exchangeHistory.shift();
    if (out.kind === 'draw') continue;
    if (out.winner === 'a') {
      queue(s, { type: 'bossTake', seat: player.seat });
    } else {
      // losing to the boss costs nothing: the turn ends, no draw, no damage
      log(s, 'the boss wins; nothing happens, turn ends');
    }
    maybeFinish(s);
    return;
  }
  throw new Error('boss fight did not resolve');
}

function joinBattle(s: GameState, joiner: number): void {
  const battle = s.battle!;
  let damage = 0;
  for (const seat of battle.participants) {
    for (const t of s.players[seat].table) {
      if (t.landscape && !t.locked) {
        damage += 1;
        t.landscape = false;
      }
    }
  }
  battle.participants.push(joiner);
  const n = battle.participants.length;
  const share = Math.floor(damage / n);
  let remainder = damage % n;
  const order = [joiner, ...battle.participants.filter((x) => x !== joiner)];
  for (const seat of order) {
    let count = share;
    if (remainder > 0) {
      count += 1;
      remainder -= 1;
    }
    if (count > 0) queue(s, { type: 'landscape', seat, count, by: -1 });
  }
  log(s, `seat ${joiner} joins the battle; ${damage} damage redistributed`);
  maybeFinish(s);
}
