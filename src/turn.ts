import type { GameState } from './state.ts';
import { EXCHANGES_PER_TURN } from './actions.ts';
import { alive, log } from './effects.ts';

/** Turn order, battle halting and the end-of-battle reset. */

export function advanceTurn(s: GameState): void {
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


export function maybeFinish(s: GameState): void {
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

