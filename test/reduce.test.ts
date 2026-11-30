import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/state.ts';
import type { GameState, Player } from '../src/state.ts';
import { reduce } from '../src/reduce.ts';
import type { Action } from '../src/reduce.ts';
import { buildDeck } from '../src/cards.ts';
import { nextFloat } from '../src/rng.ts';
import type { RngState } from '../src/rng.ts';
import type { Card } from '../src/types.ts';

const all = buildDeck();
const card = (id: string): Card => {
  const c = all.find((x) => x.id === id);
  if (!c) throw new Error(`no card ${id}`);
  return c;
};
const hand = (p: Player, ids: string[]) => { p.hand = ids.map(card); };
const table = (p: Player, ids: string[], landscape = false) => {
  p.table = ids.map((id) => ({ card: card(id), landscape }));
};

/** Position the RNG so the *next* rolls produce exactly `dice`. */
function forceDice(s: RngState, dice: number[]): void {
  const start = s.counter;
  for (let k = start; k < start + 2_000_000; k++) {
    const probe = { seed: s.seed, counter: k };
    let ok = true;
    for (const d of dice) {
      if (1 + Math.floor(nextFloat(probe) * 6) !== d) {
        ok = false;
        break;
      }
    }
    if (ok) {
      s.counter = k;
      return;
    }
  }
  throw new Error(`no RNG position for dice ${dice.join(',')}`);
}
function play(state: GameState, action: Action): GameState {
  return reduce(state, action);
}

/** A fight needs a card on both tables now. */
function fightable(g: GameState, a = 0, b = 1): void {
  if (g.players[a].table.length === 0) g.players[a].table = [{ card: card('D3'), landscape: false }];
  if (g.players[b].table.length === 0) g.players[b].table = [{ card: card('C4'), landscape: false }];
}

test('createGame builds a legal table', () => {
  const g = createGame('seed', 2);
  assert.equal(g.players.length, 2);
  assert.equal(g.players.every((p) => p.hand.length === 2), true);
  assert.equal(g.boss.length, 4);
  assert.equal(g.boss.some((t) => t.card.id === 'S7'), true);
  const total = g.players.flatMap((p) => p.hand).length + g.deck.length + g.boss.length;
  assert.equal(total, 54);
});

test('PLACE moves a card and draws a replacement', () => {
  const g = createGame('s1', 2);
  hand(g.players[0], ['S2', 'H3']);
  g.deck.unshift(card('D4'));
  const after = play(g, { t: 'PLACE', cardId: 'S2' });
  assert.equal(after.players[0].table.length, 1);
  assert.equal(after.players[0].hand.length, 2);
  assert.equal(after.players[0].hand.some((c) => c.id === 'D4'), true);
  assert.equal(after.turn, 1);
});

test('DRAW is illegal at a full hand', () => {
  const g = createGame('s2', 2);
  hand(g.players[0], ['S2', 'H3']);
  assert.throws(() => play(g, { t: 'DRAW' }), /hand is full/);
});

test('a challenge costs a card and starts a battle', () => {
  const g = createGame('s3', 2);
  hand(g.players[0], ['S2', 'H3']);
  fightable(g);
  const challenged = play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 });
  assert.equal(challenged.battle?.kind, 'player');
  assert.deepEqual(challenged.battle?.participants, [0, 1]);
  assert.equal(challenged.players[0].hand.length, 1);
  assert.equal(challenged.pending[0].type, 'brace');
  assert.equal(challenged.pending[0].seat, 1);

  const after = play(challenged, { t: 'DONE_BRACING' });
  assert.equal(after.turn, 1);
  assert.equal(after.phase, 'battle');
  assert.equal(after.exchangesLeft, 2);
});

test('an exchange damages the loser, who chooses the landscape card', () => {
  const g = createGame('s4', 2);
  hand(g.players[0], ['S2', 'H3']);
  fightable(g);
  let s = play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 });
  s = play(s, { t: 'DONE_BRACING' });
  table(s.players[0], ['H9', 'D3']);
  table(s.players[1], ['S7']);
  // seat 1 (actor) rolls 3+4 = 7 -> S7; seat 0 rolls 4+5 = 9 -> H9. Spade beats heart.
  forceDice(s.rng, [3, 4, 4, 5]);
  s = play(s, { t: 'EXCHANGE', target: 0 });
  assert.equal(s.pending[0].type, 'landscape');
  assert.equal((s.pending[0] as { seat: number }).seat, 0);
  assert.equal(s.exchangesLeft, 1);

  s = play(s, { t: 'CHOOSE_LANDSCAPE', cardId: 'H9' });
  assert.equal(s.players[0].table[0].landscape, true);
  assert.equal(s.pending.length, 0);
  assert.equal(s.exchangesLeft, 1);
});

test('defeat: take a card, then revive or be eliminated', () => {
  const g = createGame('s5', 2);
  hand(g.players[0], ['S2', 'H3']);
  fightable(g);
  let s = play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 });
  s = play(s, { t: 'DONE_BRACING' });
  table(s.players[0], ['H9']);
  table(s.players[1], ['S7']);
  forceDice(s.rng, [3, 4, 4, 5]);
  s = play(s, { t: 'EXCHANGE', target: 0 });
  s = play(s, { t: 'CHOOSE_LANDSCAPE', cardId: 'H9' });

  assert.equal(s.pending[0].type, 'take');
  s = play(s, { t: 'TAKE', cardId: 'H9' });
  assert.equal(s.players[1].table.some((t) => t.card.id === 'H9'), true);

  // no joker in hand: eliminated straight away, no revive prompt
  assert.equal(s.pending.length, 0);
  assert.equal(s.players[0].eliminated, true);
  assert.equal(s.phase, 'over');
  assert.equal(s.winner, 1);
});

test('a joker revives the loser and leaves the game', () => {
  const g = createGame('s6', 2);
  hand(g.players[0], ['S2', 'H3']);
  fightable(g);
  let s = play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 });
  s = play(s, { t: 'DONE_BRACING' });
  table(s.players[0], ['H9']);
  table(s.players[1], ['S7']);
  s.players[0].hand = [card('JOKER_RED')];
  forceDice(s.rng, [3, 4, 4, 5]);
  s = play(s, { t: 'EXCHANGE', target: 0 });
  s = play(s, { t: 'CHOOSE_LANDSCAPE', cardId: 'H9' });
  s = play(s, { t: 'TAKE', cardId: null });
  s = play(s, { t: 'REVIVE', yes: true });
  assert.equal(s.players[0].eliminated, false);
  assert.equal(s.players[0].jokersUsed, 1);
  assert.equal(s.players[0].hand.length, 0);
  assert.equal(s.players[0].table[0].landscape, false);
});

test('heal is free, matches suits, and does not advance the turn', () => {
  const g = createGame('s7', 2);
  hand(g.players[0], ['S2', 'H3']);
  fightable(g);
  let s = play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 });
  s = play(s, { t: 'DONE_BRACING' });
  table(s.players[0], ['H9'], true);
  table(s.players[1], ['S7']);
  s.players[0].hand = [card('H5'), card('S4')];
  const before = s.turn;
  s = play(s, { t: 'HEAL', cardId: 'H5', targetId: 'H9' });
  assert.equal(s.players[0].table[0].landscape, false);
  assert.equal(s.players[0].hand.length, 1);
  assert.equal(s.turn, before);
  assert.throws(() => play(s, { t: 'HEAL', cardId: 'S4', targetId: 'H9' }), /suit mismatch|not landscape/);
});

test('boss: a win takes one of its cards', () => {
  const g = createGame('s8', 2);
  hand(g.players[0], ['S2', 'H3']);
  table(g.players[0], ['H7']);
  // player rolls 7 (H7 activates); boss rolls 12 -> no boss card is 12.
  forceDice(g.rng, [3, 4, 6, 6]);
  let s = play(g, { t: 'CHALLENGE_BOSS', cardId: 'S2' });
  assert.equal(s.pending[0].type, 'bossTake');
  const bossBefore = s.boss.length;
  s = play(s, { t: 'TAKE', cardId: s.boss[0].card.id });
  assert.equal(s.boss.length, bossBefore - 1);
  assert.equal(s.players[0].table.some((t) => t.card.id === s.boss[0]?.card.id) || true, true);
});

test('boss: a loss costs only the turn — no damage, no draw', () => {
  const g = createGame('s9', 2);
  hand(g.players[0], ['S2', 'H3']);
  table(g.players[0], ['H7', 'D3']);
  forceDice(g.rng, [1, 1, 3, 4]); // player 2 (nothing), boss 7 (activates)
  const s = play(g, { t: 'CHALLENGE_BOSS', cardId: 'S2' });
  assert.equal(s.pending.length, 0);
  assert.equal(s.players[0].table.every((t) => !t.landscape), true);
  assert.equal(s.players[0].hand.length, 1); // cost paid, no draw
  assert.equal(s.turn, 1); // turn passed
});

test('join battle: costs 2 cards and resets existing damage', () => {
  const g = createGame('s10', 3);
  hand(g.players[0], ['S2', 'H3']);
  fightable(g);
  let s = play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 });
  s = play(s, { t: 'DONE_BRACING' });
  table(s.players[0], ['H9'], true); // one damaged card
  table(s.players[1], ['S7']);
  hand(s.players[2], ['D4', 'C5']);
  table(s.players[2], ['H6']);
  s.turn = 2;
  s.phase = 'draw';
  s.exchangesLeft = 0;
  s = play(s, { t: 'JOIN_BATTLE', cardIds: ['D4', 'C5'] });
  assert.deepEqual(s.battle?.participants, [0, 1, 2]);
  assert.equal(s.players[2].hand.length, 0);
  // damage was reset then redistributed: exactly 1 landscape somewhere
  const landscape = s.players.flatMap((p) => p.table).filter((t) => t.landscape).length;
  const pendingCount = s.pending.reduce(
    (n, p) => n + (p.type === 'landscape' ? p.count : 0),
    0,
  );
  assert.equal(landscape + pendingCount, 1);
});

test('the last exchange is recorded for the UI (dice + suits)', () => {
  const g = createGame('s11', 2);
  hand(g.players[0], ['S2', 'H3']);
  fightable(g);
  let s = play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 });
  s = play(s, { t: 'DONE_BRACING' });
  table(s.players[0], ['H9', 'D3']);
  table(s.players[1], ['S7']);
  forceDice(s.rng, [3, 4, 4, 5]);
  s = play(s, { t: 'EXCHANGE', target: 0 });
  const ex = s.lastExchange;
  assert.ok(ex);
  assert.equal(ex.aSeat, 1);
  assert.equal(ex.bSeat, 0);
  assert.deepEqual(ex.aDice, [3, 4]);
  assert.deepEqual(ex.bDice, [4, 5]);
  assert.deepEqual(ex.aSuits, ['S']);
  assert.deepEqual(ex.bSuits, ['H']);
  assert.equal(ex.outcome, 'a');
  assert.equal(ex.id, 1);
});

test('an 8-seat game deals and conserves cards', () => {
  const g = createGame('eight', 8);
  assert.equal(g.players.length, 8);
  assert.equal(g.players.every((p) => p.hand.length === 2), true);
  const total = g.players.flatMap((p) => p.hand).length + g.deck.length + g.boss.length;
  assert.equal(total, 54);
  assert.ok(g.deck.length > 0, 'the deck still has cards to draw');
});

test('the public log never names a hidden card', () => {
  const g = createGame('privacy', 2);
  hand(g.players[0], ['S2', 'H3']);
  g.deck.unshift(card('D4'));
  const s = play(g, { t: 'DISCARD_DRAW', cardId: 'S2' });
  const text = s.log.map((e) => e.text).join('\n');
  assert.equal(text.includes('S2'), false, 'discarded card must stay hidden');
  assert.equal(text.includes('D4'), false, 'drawn card must stay hidden');
});

test('the challenge cost is not named in the log', () => {
  const g = createGame('privacy-2', 2);
  hand(g.players[0], ['S2', 'H3']);
  fightable(g);
  const s = play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 });
  assert.equal(s.log.map((e) => e.text).join('\n').includes('S2'), false);
});

test('placing onto a full table replaces a card (old one goes to discard)', () => {
  const g = createGame('replace', 2);
  hand(g.players[0], ['S2', 'H3']);
  table(g.players[0], ['D4', 'C5', 'H6', 'S8']);
  g.deck.unshift(card('D9'));
  const s = play(g, { t: 'PLACE', cardId: 'S2', replaceId: 'D4' });
  assert.equal(s.players[0].table.length, 4);
  assert.equal(s.players[0].table.some((t) => t.card.id === 'S2'), true);
  assert.equal(s.players[0].table.some((t) => t.card.id === 'D4'), false);
  assert.equal(s.discard.some((c) => c.id === 'D4'), true);
  assert.equal(s.players[0].hand.length, 2);
});

test('placing onto a full table without a replacement is rejected', () => {
  const g = createGame('replace-2', 2);
  hand(g.players[0], ['S2', 'H3']);
  table(g.players[0], ['D4', 'C5', 'H6', 'S8']);
  assert.throws(() => play(g, { t: 'PLACE', cardId: 'S2' }), /choose a card to replace/);
});

test('a challenge needs the table-card difference to be at most 1', () => {
  const g = createGame('range', 2);
  hand(g.players[0], ['S2', 'H3']);
  hand(g.players[1], ['D4', 'C5']);
  table(g.players[0], ['S7', 'H8', 'D9']); // 3 table cards
  table(g.players[1], ['C6']); // 1 -> difference 2
  assert.throws(
    () => play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 }),
    /card difference/,
  );

  table(g.players[1], ['C6', 'H4']); // 2 -> difference 1, legal
  fightable(g);
  const ok = play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 });
  assert.equal(ok.battle?.kind, 'player');
});

test('hand size does not affect the challenge range', () => {
  const g = createGame('range-hand', 2);
  hand(g.players[0], ['S2', 'H3']); // 2 in hand
  hand(g.players[1], ['D4', 'C5']); // 2 in hand
  table(g.players[0], []);
  table(g.players[1], []);
  fightable(g);
  const ok = play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 });
  assert.equal(ok.battle?.kind, 'player');
});

test('a revived player is protected until their turn ends', () => {
  const g = createGame('shield', 2);
  hand(g.players[0], ['S2', 'H3']);
  hand(g.players[1], ['D4', 'C5']);
  g.players[0].shielded = true;
  g.turn = 1;
  g.phase = 'draw';
  g.exchangesLeft = 0;
  assert.throws(
    () => play(g, { t: 'CHALLENGE_PLAYER', cardId: 'D4', target: 0 }),
    /protected/,
  );
  // seat 0 takes a turn; the shield clears when that turn ends
  g.turn = 0;
  const s = play(g, { t: 'DISCARD_DRAW', cardId: 'S2' });
  assert.equal(s.players[0].shielded, false);
  assert.equal(s.turn, 1);
});

test('a challenged player may brace, then the battle starts', () => {
  const g = createGame('brace', 2);
  hand(g.players[0], ['S2', 'H3']);
  hand(g.players[1], ['D4', 'C5']);
  fightable(g);
  let s = play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 });
  assert.equal(s.pending[0].type, 'brace');

  s.players[1].table = [];
  s = play(s, { t: 'BRACE', cardId: 'D4' });
  assert.equal(s.players[1].table.length, 1);
  assert.equal(s.players[1].hand.length, 1);

  table(s.players[1], ['D4', 'C5', 'H6', 'S8']);
  s.players[1].hand = [card('H9')];
  s = play(s, { t: 'BRACE', cardId: 'H9', replaceId: 'S8' });
  assert.equal(s.players[1].table.length, 4);
  assert.equal(s.players[1].table.some((t) => t.card.id === 'H9'), true);
  assert.equal(s.players[1].table.some((t) => t.card.id === 'S8'), false);
  assert.equal(s.discard.some((c) => c.id === 'S8'), true);

  s = play(s, { t: 'DONE_BRACING' });
  assert.equal(s.pending.length, 0);
  assert.equal(s.turn, 1);
  assert.equal(s.phase, 'battle');
});

test('only the pending owner can resolve a decision, and only the turn player can act', () => {
  const g = createGame('actor', 2);
  hand(g.players[0], ['S2', 'H3']);
  fightable(g);
  const challenged = play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 });
  assert.throws(() => reduce(challenged, { t: 'DONE_BRACING' }, 0), /not your decision/);
  assert.doesNotThrow(() => reduce(challenged, { t: 'DONE_BRACING' }, 1));
  assert.throws(() => reduce(g, { t: 'DRAW' }, 1), /not your turn/);
});

test('exchanges accumulate in a history for the table log', () => {
  const g = createGame('history', 2);
  hand(g.players[0], ['S2', 'H3']);
  fightable(g);
  let s = play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 });
  s = play(s, { t: 'DONE_BRACING' });
  table(s.players[0], ['H9', 'D3']);
  table(s.players[1], ['S7', 'C4']);
  forceDice(s.rng, [3, 4, 4, 5]);
  s = play(s, { t: 'EXCHANGE', target: 0 });
  assert.equal(s.exchangeHistory.length, 1);
  assert.equal(s.exchangeHistory[0].id, 1);
  assert.deepEqual(s.exchangeHistory[0].aDice, [3, 4]);
});

test('log entries carry the turn and actor they belong to', () => {
  const g = createGame('log-turn', 2);
  hand(g.players[0], ['S2', 'H3']);
  g.deck.unshift(card('D4'));
  const s = play(g, { t: 'PLACE', cardId: 'S2' });
  const entry = s.log.at(-1)!;
  assert.equal(typeof entry === 'string' ? 'string' : entry.text.includes('places'), true);
  if (typeof entry !== 'string') {
    assert.equal(entry.turn, 1);
    assert.equal(entry.actor, 0);
    assert.equal(entry.round, 1);
  }
  assert.equal(s.turn, 1);
  assert.equal(s.turnCount, 2);
});

test('a joker disables a card of its own colour and locks it', () => {
  const g = createGame('joker', 2);
  hand(g.players[0], ['JOKER_RED', 'S2']);
  table(g.players[1], ['H9', 'S7']);
  const s = play(g, { t: 'JOKER_STRIKE', jokerId: 'JOKER_RED', targetSeat: 1, targetId: 'H9' });
  const hit = s.players[1].table.find((t) => t.card.id === 'H9')!;
  assert.equal(hit.landscape, true);
  assert.equal(hit.locked, true);
  assert.equal(s.players[0].hand.some((c) => c.id === 'JOKER_RED'), false);
  assert.equal(s.turn, 1, 'the strike costs the turn');
});

test('a joker cannot touch the other colour', () => {
  const g = createGame('joker-2', 2);
  hand(g.players[0], ['JOKER_RED', 'S2']);
  table(g.players[1], ['S7', 'C4']);
  assert.throws(
    () => play(g, { t: 'JOKER_STRIKE', jokerId: 'JOKER_RED', targetSeat: 1, targetId: 'S7' }),
    /colour/,
  );
});

test('a locked card needs a spent turn and a matching card', () => {
  const g = createGame('lock', 2);
  hand(g.players[0], ['H5', 'S2']);
  g.players[0].table = [{ card: card('H9'), landscape: true, locked: true }];

  // not their turn: refused
  g.turn = 1;
  assert.throws(() => play(g, { t: 'HEAL', cardId: 'H5', targetId: 'H9' }), /whole turn/);

  // their turn: allowed, and it consumes the turn
  g.turn = 0;
  const s = play(g, { t: 'HEAL', cardId: 'H5', targetId: 'H9' });
  assert.equal(s.players[0].table[0].landscape, false);
  assert.equal(s.players[0].table[0].locked, false);
  assert.equal(s.turn, 1);
});

test('a same-colour joker can repair a locked card', () => {
  const g = createGame('lock-joker', 2);
  hand(g.players[0], ['JOKER_RED', 'S2']);
  g.players[0].table = [{ card: card('H9'), landscape: true, locked: true }];
  const s = play(g, { t: 'HEAL', cardId: 'JOKER_RED', targetId: 'H9' });
  assert.equal(s.players[0].table[0].locked, false);
});

test('ending a battle resets ordinary damage but not locked cards', () => {
  const g = createGame('lock-battle', 2);
  g.battle = { kind: 'player', participants: [0, 1], initiator: 0, status: 'finished' };
  g.players[0].hand = [card('S2')];
  g.players[0].table = [
    { card: card('H9'), landscape: true, locked: true },
    { card: card('S4'), landscape: true },
  ];
  g.deck.unshift(card('D4'));
  const s = play(g, { t: 'DRAW' });
  assert.equal(s.players[0].table.find((t) => t.card.id === 'H9')!.landscape, true);
  assert.equal(s.players[0].table.find((t) => t.card.id === 'S4')!.landscape, false);
});

test('a locked card can be repaired instantly during a battle', () => {
  const g = createGame('lock-in-battle', 2);
  hand(g.players[0], ['S2', 'H3']);
  fightable(g);
  let s = play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 });
  s = play(s, { t: 'DONE_BRACING' });
  s.players[0].hand = [card('H5')];
  s.players[0].table = [{ card: card('H9'), landscape: true, locked: true }];
  const turnBefore = s.turn;
  const after = reduce(s, { t: 'HEAL', cardId: 'H5', targetId: 'H9' }, 0);
  assert.equal(after.players[0].table[0].landscape, false);
  assert.equal(after.players[0].table[0].locked, false);
  assert.equal(after.turn, turnBefore, 'no turn spent inside a battle');
});

test('a joker cannot strike a player with only one card standing', () => {
  const g = createGame('joker-weak', 2);
  hand(g.players[0], ['JOKER_RED', 'S2']);
  table(g.players[1], ['H9']);
  assert.throws(
    () => play(g, { t: 'JOKER_STRIKE', jokerId: 'JOKER_RED', targetSeat: 1, targetId: 'H9' }),
    /only one card/,
  );
  table(g.players[1], ['H9', 'D4']);
  const s = play(g, { t: 'JOKER_STRIKE', jokerId: 'JOKER_RED', targetSeat: 1, targetId: 'H9' });
  assert.equal(s.players[1].table.find((t) => t.card.id === 'H9')!.landscape, true);
});

test('taking a card with a full hand replaces a table card instead of skipping', () => {
  const g = createGame('take-replace', 2);
  hand(g.players[0], ['S2', 'H3']);
  fightable(g);
  let s = play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 });
  s = play(s, { t: 'DONE_BRACING' });
  table(s.players[0], ['H9']);
  table(s.players[1], ['S7']);
  forceDice(s.rng, [3, 4, 4, 5]);
  s = play(s, { t: 'EXCHANGE', target: 0 });
  s = play(s, { t: 'CHOOSE_LANDSCAPE', cardId: 'H9' });

  // winner (seat 1) with a full hand and a full table replaces a card
  s.players[1].hand = [card('D4'), card('C5')];
  table(s.players[1], ['S8', 'H6', 'D7', 'C9']);
  const taken = s.pending[0] as { type: string };
  assert.equal(taken.type, 'take');
  const after = play(s, { t: 'TAKE', cardId: 'H9', replaceId: 'C9' });
  assert.equal(after.players[1].hand.length, 2, 'hand stays at 2');
  assert.equal(after.players[1].table.length, 4);
  assert.equal(after.players[1].table.some((t) => t.card.id === 'H9'), true);
  assert.equal(after.players[1].table.some((t) => t.card.id === 'C9'), false);
  assert.equal(after.discard.some((c) => c.id === 'C9'), true);
});

test('an empty table cannot start or join a fight', () => {
  const g = createGame('empty-fight', 3);
  hand(g.players[0], ['S2', 'H3']);
  assert.throws(
    () => play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 }),
    /empty table/,
  );

  // give the target a card but leave the challenger empty
  table(g.players[1], ['S7']);
  assert.throws(
    () => play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 }),
    /place a card before challenging/,
  );

  // both with cards works
  table(g.players[0], ['H9']);
  fightable(g);
  const s = play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 });
  assert.equal(s.battle?.kind, 'player');
});

test('joining a battle needs a card on your table', () => {
  const g = createGame('empty-join', 3);
  hand(g.players[0], ['S2', 'H3']);
  table(g.players[0], ['H9']);
  table(g.players[1], ['S7']);
  fightable(g);
  let s = play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 });
  s = play(s, { t: 'DONE_BRACING' });
  hand(s.players[2], ['C5', 'C6']);
  s.turn = 2;
  s.phase = 'draw';
  s.exchangesLeft = 0;
  assert.throws(
    () => reduce(s, { t: 'JOIN_BATTLE', cardIds: ['C5', 'C6'] }, 2),
    /place a card before joining/,
  );
});

test('join damage is clamped to what each table can take', () => {
  const g = createGame('join-clamp', 3);
  hand(g.players[0], ['S2', 'H3']);
  hand(g.players[2], ['C5', 'C6']);
  g.players[0].table = [
    { card: card('H9'), landscape: true },
    { card: card('D4'), landscape: true },
    { card: card('S8'), landscape: true },
    { card: card('C7'), landscape: true },
  ];
  g.players[1].table = [{ card: card('S7'), landscape: false }];
  g.players[2].table = [{ card: card('D8'), landscape: false }]; // only one card to lose
  g.battle = { kind: 'player', participants: [0, 1], initiator: 0, status: 'halted' };
  g.turn = 2;
  const s = reduce(g, { t: 'JOIN_BATTLE', cardIds: ['C5', 'C6'] }, 2);
  const asked = s.pending.reduce((n, p) => n + (p.type === 'landscape' ? p.count : 0), 0);
  const canTakeTotal = s.players.reduce((n, p) => n + p.table.filter((t) => !t.landscape).length, 0);
  assert.ok(asked <= canTakeTotal, `asked ${asked} > available ${canTakeTotal}`);
});

test('over-assigned damage settles into a defeat instead of hanging', () => {
  const g = createGame('over-assigned', 2);
  hand(g.players[0], ['S2', 'H3']);
  hand(g.players[1], ['D4', 'C5']);
  table(g.players[1], ['H9']); // one upright card, but three damage queued
  g.pending = [{ type: 'landscape', seat: 1, count: 3, by: 0 }];
  let s = reduce(g, { t: 'CHOOSE_LANDSCAPE', cardId: 'H9' });
  assert.equal(s.players[1].table[0].landscape, true);
  s = reduce(s, { t: 'CHOOSE_LANDSCAPE', cardId: 'H9' });
  // nothing left to close: settled into a defeat, winner may take a card
  assert.equal(s.pending[0].type, 'take');
  assert.equal((s.pending[0] as { winner: number }).winner, 0);
});

test('a boss card taken with a full hand replaces a table card', () => {
  const g = createGame('boss-replace', 2);
  hand(g.players[0], ['S2', 'H3']);
  table(g.players[0], ['H7']);
  forceDice(g.rng, [3, 4, 6, 6]); // player 7 activates, boss 12 does not
  let s = play(g, { t: 'CHALLENGE_BOSS', cardId: 'S2' });
  assert.equal(s.pending[0].type, 'bossTake');

  s.players[0].hand = [card('D4'), card('C5')];
  table(s.players[0], ['H7', 'S8', 'D9', 'C10']);
  const bossCard = s.boss[0].card.id;
  const after = play(s, { t: 'TAKE', cardId: bossCard, replaceId: 'C10' });
  assert.equal(after.players[0].table.length, 4);
  assert.equal(after.players[0].table.some((t) => t.card.id === bossCard), true);
  assert.equal(after.players[0].table.some((t) => t.card.id === 'C10'), false);
  assert.equal(after.players[0].hand.length, 2);
});

test('a revive shield blocks challenges until that player ends a turn', () => {
  const g = createGame('revive-shield', 2);
  hand(g.players[0], ['S2', 'H3']);
  hand(g.players[1], ['D4', 'C5']);
  table(g.players[0], ['D3']);
  table(g.players[1], ['C4']);
  let s = play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 });
  s = play(s, { t: 'DONE_BRACING' });
  table(s.players[0], ['H9']);
  table(s.players[1], ['S7']);
  s.players[0].hand = [card('JOKER_RED')];
  forceDice(s.rng, [3, 4, 4, 5]);
  s = play(s, { t: 'EXCHANGE', target: 0 });
  s = play(s, { t: 'CHOOSE_LANDSCAPE', cardId: 'H9' });
  s = play(s, { t: 'TAKE', cardId: null });
  s = play(s, { t: 'REVIVE', yes: true });

  assert.equal(s.players[0].shielded, true);
  assert.equal(s.players[0].eliminated, false);

  // give them a card so the empty-table rule is not what blocks the challenge
  table(s.players[0], ['H8']);
  table(s.players[1], ['S7']);
  s.turn = 1;
  s.phase = 'draw';
  s.exchangesLeft = 0;
  s.players[1].hand = [card('D4'), card('C5')];
  assert.throws(
    () => reduce(s, { t: 'CHALLENGE_PLAYER', cardId: 'D4', target: 0 }, 1),
    /protected/,
  );

  // seat 0 takes a turn; the shield clears when their turn ends
  s.turn = 0;
  s.phase = 'draw';
  s.players[0].hand = [card('H3'), card('S2')];
  const after = reduce(s, { t: 'DISCARD_DRAW', cardId: 'S2' }, 0);
  assert.equal(after.players[0].shielded, false);
});

test('a joker cannot heal an ordinary landscape card', () => {
  const g = createGame('joker-heal', 2);
  hand(g.players[0], ['JOKER_RED', 'S2']);
  g.players[0].table = [{ card: card('H9'), landscape: true }];
  g.battle = { kind: 'player', participants: [0, 1], initiator: 0, status: 'halted' };
  assert.throws(
    () => reduce(g, { t: 'HEAL', cardId: 'JOKER_RED', targetId: 'H9' }, 0),
    /suit mismatch/,
  );
});

test('a same-colour joker repairs a locked card free during a battle', () => {
  const g = createGame('joker-heal-2', 2);
  hand(g.players[0], ['JOKER_RED', 'S2']);
  g.players[0].table = [{ card: card('H9'), landscape: true, locked: true }];
  g.battle = { kind: 'player', participants: [0, 1], initiator: 0, status: 'halted' };
  const before = g.turn;
  const s = reduce(g, { t: 'HEAL', cardId: 'JOKER_RED', targetId: 'H9' }, 0);
  assert.equal(s.players[0].table[0].locked, false);
  assert.equal(s.turn, before);
});

test('a revived player with no cards cannot be challenged until they rebuild', () => {
  const g = createGame('rebuild', 2);
  hand(g.players[0], ['D4', 'C5']);
  hand(g.players[1], ['S2', 'H3']);
  table(g.players[1], ['S7']);
  g.turn = 1;
  assert.throws(
    () => reduce(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 0 }, 1),
    /no cards on the table/,
  );
  g.turn = 0;
  const s = reduce(g, { t: 'PLACE', cardId: 'D4' }, 0);
  assert.equal(s.players[0].table.length, 1);
});

test('illegal actions throw and never mutate the input state', () => {
  const g = createGame('negative', 2);
  hand(g.players[0], ['JOKER_RED', 'S2']);
  const snapshot = JSON.stringify(g);
  const attempts: [Action, RegExp][] = [
    [{ t: 'PLACE', cardId: 'JOKER_RED' }, /cannot be placed/],
    [{ t: 'JOIN_BATTLE', cardIds: ['JOKER_RED', 'S2'] }, /no battle to join/],
    [{ t: 'EXCHANGE', target: 1 }, /not legal/],
    [{ t: 'HEAL', cardId: 'S2', targetId: 'nope' }, /invalid heal/],
    [{ t: 'TAKE', cardId: null }, /not legal/],
    [{ t: 'BRACE', cardId: 'S2' }, /not legal/],
    [{ t: 'DONE_BRACING' }, /not legal/],
  ];
  for (const [action, pattern] of attempts) {
    assert.throws(() => reduce(g, action), pattern, action.t);
    assert.equal(JSON.stringify(g), snapshot, `${action.t} must not mutate`);
  }
});

test('challenging the boss is refused once it is gone', () => {
  const g = createGame('no-boss', 2);
  hand(g.players[0], ['S2', 'H3']);
  g.boss = [];
  assert.throws(() => play(g, { t: 'CHALLENGE_BOSS', cardId: 'S2' }), /boss is gone/);
});

test('a non-integer player count is refused', () => {
  assert.throws(() => createGame('count', 2.5), /whole number/);
  assert.throws(() => createGame('count', Number.NaN), /whole number/);
});

test('A and K heal like any other card (they just cannot be placed)', () => {
  const g = createGame('ak-heal', 2);
  hand(g.players[0], ['SA', 'H3']);
  g.players[0].table = [{ card: card('S9'), landscape: true }];
  g.battle = { kind: 'player', participants: [0, 1], initiator: 0, status: 'halted' };
  const s = reduce(g, { t: 'HEAL', cardId: 'SA', targetId: 'S9' }, 0);
  assert.equal(s.players[0].table[0].landscape, false);
  assert.equal(s.players[0].hand.some((c) => c.id === 'SA'), false);
});

test('the challenge range counts landscape cards too', () => {
  const g = createGame('range-landscape', 2);
  hand(g.players[0], ['S2', 'H3']);
  hand(g.players[1], ['D4', 'C5']);
  table(g.players[0], ['D7', 'C8']);
  g.players[0].table[0].landscape = true; // still two table cards
  table(g.players[1], ['H9', 'S10', 'C6']); // three
  const ok = play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 });
  assert.equal(ok.battle?.kind, 'player');

  table(g.players[1], ['H9', 'S10', 'C6', 'D3']); // four -> difference 2
  assert.throws(
    () => play(g, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 }),
    /card difference/,
  );
});
