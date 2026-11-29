import type { Suit, TableCard } from './types.ts';

/**
 * Weakness matrix. A suit beats everything listed under it.
 *   Spade beats Heart, Diamond (loses only to Club)
 *   Heart beats Diamond, Club (loses only to Spade)
 *   Diamond beats Club (loses to Spade, Heart)
 *   Club beats Spade (loses to Heart, Diamond)
 */
export const BEATS: Readonly<Record<Suit, readonly Suit[]>> = {
  S: ['H', 'D'],
  H: ['D', 'C'],
  D: ['C'],
  C: ['S'],
};

export function beats(a: Suit, b: Suit): boolean {
  return BEATS[a].includes(b);
}

/** Upright cards whose number equals the dice total (Catan-style activation). */
export function activatable(table: readonly TableCard[], total: number): TableCard[] {
  return table.filter((t) => !t.landscape && t.card.value === total);
}

/** Distinct suits among the activated cards. Duplicates of one number can bring
 *  several suits at once — the owner never has to pick. */
export function activatedSuits(cards: readonly TableCard[]): Suit[] {
  const seen = new Set<Suit>();
  for (const t of cards) {
    if (!t.landscape && t.card.suit) seen.add(t.card.suit);
  }
  return [...seen];
}

export type Outcome =
  | { kind: 'draw'; reason: 'nobody-activated' | 'mutual' }
  | {
      kind: 'hit';
      winner: 'a' | 'b';
      reason: 'suit' | 'only-activated';
      aSuits: Suit[];
      bSuits: Suit[];
    };

/**
 * Resolve one exchange from both sides' activated cards.
 *
 * A side wins if any of its suits beats any of the opponent's. If both sides
 * qualify (each holds something that beats the other), the exchange is a draw.
 */
export function resolveExchange(
  a: readonly TableCard[],
  b: readonly TableCard[],
): Outcome {
  const aSuits = activatedSuits(a);
  const bSuits = activatedSuits(b);

  if (aSuits.length === 0 && bSuits.length === 0) {
    return { kind: 'draw', reason: 'nobody-activated' };
  }
  if (bSuits.length === 0) {
    return { kind: 'hit', winner: 'a', reason: 'only-activated', aSuits, bSuits };
  }
  if (aSuits.length === 0) {
    return { kind: 'hit', winner: 'b', reason: 'only-activated', aSuits, bSuits };
  }

  const aWins = aSuits.some((x) => bSuits.some((y) => beats(x, y)));
  const bWins = bSuits.some((y) => aSuits.some((x) => beats(y, x)));

  if (aWins && bWins) return { kind: 'draw', reason: 'mutual' };
  if (aWins) return { kind: 'hit', winner: 'a', reason: 'suit', aSuits, bSuits };
  if (bWins) return { kind: 'hit', winner: 'b', reason: 'suit', aSuits, bSuits };
  return { kind: 'draw', reason: 'nobody-activated' };
}
