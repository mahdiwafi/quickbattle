import type { Card, Rank, Suit } from './types.ts';
import { SUITS } from './types.ts';
import type { Rng } from './rng.ts';
import { shuffleInPlace } from './rng.ts';

const RANKS: readonly Rank[] = [
  'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K',
] as const;

function rankValue(rank: Rank): number | null {
  if (rank === 'A' || rank === 'K') return null; // heal fodder only
  if (rank === 'J') return 11;
  if (rank === 'Q') return 12;
  return Number(rank);
}

function rankKind(rank: Rank): Card['kind'] {
  if (rank === 'A' || rank === 'K') return 'healOnly';
  if (rank === 'J' || rank === 'Q') return 'face';
  return 'num';
}

/** Full 54-card deck: 4 suits x A-K plus two jokers. */
export function buildDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({
        id: `${suit}${rank}`,
        rank,
        suit: suit as Suit,
        value: rankValue(rank),
        kind: rankKind(rank),
        color: suit === 'H' || suit === 'D' ? 'red' : 'black',
      });
    }
  }
  deck.push({ id: 'JOKER_RED', rank: 'JOKER', suit: null, value: null, kind: 'joker', color: 'red' });
  deck.push({ id: 'JOKER_BLACK', rank: 'JOKER', suit: null, value: null, kind: 'joker', color: 'black' });
  return deck;
}

/** Cards kept out of the opening deal: both jokers and 7 of hearts. */
export function isWithheld(card: Card): boolean {
  return card.kind === 'joker' || (card.suit === 'H' && card.rank === '7');
}

export interface Setup {
  hands: Card[][];
  drawPile: Card[];
  withheld: Card[];
}

/**
 * 1. remove jokers + 7H
 * 2. shuffle the rest, deal 2 per player
 * 3. put the 3 withheld cards back in and reshuffle -> draw pile
 */
export function setupMatch(rng: Rng, playerCount: number): Setup {
  if (!Number.isInteger(playerCount) || playerCount < 2 || playerCount > 8) {
    throw new Error(`playerCount out of range: ${playerCount}`);
  }
  const deck = buildDeck();
  const withheld = deck.filter(isWithheld);
  const rest = shuffleInPlace(deck.filter((c) => !isWithheld(c)), rng);

  if (playerCount * 2 > rest.length) throw new Error('not enough cards to deal');

  const hands: Card[][] = [];
  for (let p = 0; p < playerCount; p++) hands.push(rest.splice(0, 2));

  const drawPile = shuffleInPlace([...rest, ...withheld], rng);
  return { hands, drawPile, withheld };
}

export interface DrawResult {
  drawn: Card[];
  drawPile: Card[];
  discard: Card[];
}

/** Draw n cards, reshuffling the discard pile into the deck when it runs dry. */
export function drawCards(
  drawPile: Card[],
  discard: Card[],
  n: number,
  rng: Rng,
): DrawResult {
  const pile = [...drawPile];
  const disc = [...discard];
  const drawn: Card[] = [];
  for (let i = 0; i < n; i++) {
    if (pile.length === 0) {
      if (disc.length === 0) break; // nothing left anywhere
      pile.push(...shuffleInPlace(disc.splice(0), rng));
    }
    drawn.push(pile.shift()!);
  }
  return { drawn, drawPile: pile, discard: disc };
}
