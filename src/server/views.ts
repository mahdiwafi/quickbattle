import type { Card } from '../types.ts';
import type { GameState, Pending, TableCard } from '../state.ts';

export interface PlayerView {
  seat: number;
  name: string | null;
  /** Null for every seat but your own — hands never leave the server. */
  hand: Card[] | null;
  handCount: number;
  table: TableCard[];
  eliminated: boolean;
  shielded: boolean;
}

export interface GameView {
  seat: number;
  players: PlayerView[];
  deckCount: number;
  discardCount: number;
  boss: TableCard[];
  battle: GameState['battle'];
  turn: number;
  phase: GameState['phase'];
  exchangesLeft: number;
  /** The one pending decision, and who owns it. */
  pending: Pending | null;
  pendingSeat: number | null;
  winner: number | null;
  log: GameState['log'];
  lastExchange: GameState['lastExchange'];
  exchanges: GameState['exchangeHistory'];
}

export function pendingSeat(p: Pending): number {
  switch (p.type) {
    case 'take':
      return p.winner;
    case 'brace':
    case 'bossTake':
    case 'revive':
    case 'landscape':
      return p.seat;
  }
}

export function viewFor(
  state: GameState,
  seat: number,
  names: (string | null)[] = [],
): GameView {
  const head = state.pending[0] ?? null;
  return {
    seat,
    players: state.players.map((p) => ({
      seat: p.seat,
      name: names[p.seat] ?? null,
      hand: p.seat === seat ? p.hand : null,
      handCount: p.hand.length,
      table: p.table,
      eliminated: p.eliminated,
      shielded: p.shielded,
    })),
    deckCount: state.deck.length,
    discardCount: state.discard.length,
    boss: state.boss,
    battle: state.battle,
    turn: state.turn,
    phase: state.phase,
    exchangesLeft: state.exchangesLeft,
    pending: head,
    pendingSeat: head ? pendingSeat(head) : null,
    winner: state.winner,
    log: state.log.slice(-60),
    lastExchange: state.lastExchange,
    exchanges: state.exchangeHistory.slice(-12),
  };
}
