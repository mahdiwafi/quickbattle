import type { Card } from '../types.ts';
import type { GameState, Pending, TableCard } from '../state.ts';

export interface PlayerView {
  seat: number;
  /** Null for every seat but your own — hands never leave the server. */
  hand: Card[] | null;
  handCount: number;
  table: TableCard[];
  eliminated: boolean;
}

export interface GameView {
  seat: number;
  players: PlayerView[];
  deckCount: number;
  discardCount: number;
  discardTop: Card | null;
  boss: TableCard[];
  battle: GameState['battle'];
  turn: number;
  phase: GameState['phase'];
  exchangesLeft: number;
  /** The one pending decision, and who owns it. */
  pending: Pending | null;
  pendingSeat: number | null;
  winner: number | null;
  log: string[];
  lastExchange: GameState['lastExchange'];
}

export function pendingSeat(p: Pending): number {
  switch (p.type) {
    case 'take':
      return p.winner;
    case 'bossTake':
    case 'revive':
    case 'landscape':
      return p.seat;
  }
}

export function viewFor(state: GameState, seat: number): GameView {
  const head = state.pending[0] ?? null;
  return {
    seat,
    players: state.players.map((p) => ({
      seat: p.seat,
      hand: p.seat === seat ? p.hand : null,
      handCount: p.hand.length,
      table: p.table,
      eliminated: p.eliminated,
    })),
    deckCount: state.deck.length,
    discardCount: state.discard.length,
    discardTop: state.discard.at(-1) ?? null,
    boss: state.boss,
    battle: state.battle,
    turn: state.turn,
    phase: state.phase,
    exchangesLeft: state.exchangesLeft,
    pending: head,
    pendingSeat: head ? pendingSeat(head) : null,
    winner: state.winner,
    log: state.log.slice(-50),
    lastExchange: state.lastExchange,
  };
}
