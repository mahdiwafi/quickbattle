import type { Card, Suit, TableCard } from './types.ts';
import { buildDeck, isWithheld } from './cards.ts';
import type { Rng, RngState } from './rng.ts';
import { rngFn, seedRng, shuffleInPlace } from './rng.ts';

export interface Player {
  seat: number;
  hand: Card[];
  table: TableCard[];
  eliminated: boolean;
  jokersUsed: number;
  /** Protected from challenges until the end of their next turn. */
  shielded: boolean;
}

export interface Battle {
  kind: 'player' | 'boss';
  participants: number[];
  initiator: number;
  status: 'halted' | 'finished';
}

export type Pending =
  | { type: 'brace'; seat: number }
  | { type: 'landscape'; seat: number; count: number; by: number }
  | { type: 'take'; winner: number; loser: number }
  | { type: 'bossTake'; seat: number }
  | { type: 'revive'; seat: number };

export interface LogEntry {
  turn: number;
  round: number;
  actor: number;
  text: string;
}

export interface ExchangeRecord {
  id: number;
  kind: 'player' | 'boss';
  aSeat: number;
  bSeat: number | 'boss';
  aDice: [number, number];
  bDice: [number, number];
  aSuits: Suit[];
  bSuits: Suit[];
  outcome: 'a' | 'b' | 'draw';
  reason: string;
}

export interface GameState {
  players: Player[];
  deck: Card[];
  discard: Card[];
  boss: TableCard[];
  battle: Battle | null;
  turn: number;
  phase: 'draw' | 'battle' | 'over';
  exchangesLeft: number;
  pending: Pending[];
  rng: RngState;
  winner: number | null;
  log: LogEntry[];
  turnCount: number;
  round: number;
  exchangeSeq: number;
  lastExchange: ExchangeRecord | null;
  exchangeHistory: ExchangeRecord[];
}

const OTHER_SUITS: readonly Suit[] = ['H', 'D', 'C'] as const;

/** 7S, a 6 and an 8 in two different non-spade suits, and 5/9 in the third. */
export function buildBoss(deck: Card[], rand: Rng): { boss: Card[]; rest: Card[] } {
  const byId = new Map(deck.map((c) => [c.id, c]));
  const suits = shuffleInPlace([...OTHER_SUITS], rand);
  const rank = rand() < 0.5 ? '5' : '9';
  const ids = ['S7', `${suits[0]}6`, `${suits[1]}8`, `${suits[2]}${rank}`];
  const boss = ids.map((id) => {
    const card = byId.get(id);
    if (!card) throw new Error(`boss card missing: ${id}`);
    return card;
  });
  const taken = new Set(boss.map((c) => c.id));
  return { boss, rest: deck.filter((c) => !taken.has(c.id)) };
}

export function createGame(seed: string | number, playerCount: number): GameState {
  if (!Number.isInteger(playerCount) || playerCount < 2 || playerCount > 8) {
    throw new Error('playerCount must be a whole number 2..8');
  }
  const rng = seedRng(seed);
  const rand = rngFn(rng);

  const built = buildDeck();
  const { boss, rest } = buildBoss(built, rand);

  const withheld = rest.filter(isWithheld);
  const pool = shuffleInPlace(rest.filter((c) => !isWithheld(c)), rand);

  const players: Player[] = [];
  for (let seat = 0; seat < playerCount; seat++) {
    players.push({
      seat,
      hand: pool.splice(0, 2),
      table: [],
      eliminated: false,
      jokersUsed: 0,
      shielded: false,
    });
  }

  const deck = shuffleInPlace([...pool, ...withheld], rand);

  return {
    players,
    deck,
    discard: [],
    boss: boss.map((card) => ({ card, landscape: false })),
    battle: null,
    turn: 0,
    phase: 'draw',
    exchangesLeft: 0,
    pending: [],
    rng,
    winner: null,
    log: [],
    turnCount: 1,
    round: 1,
    exchangeSeq: 0,
    lastExchange: null,
    exchangeHistory: [],
  };
}
