export type Suit = 'S' | 'H' | 'D' | 'C';

export type Rank =
  | 'A' | '2' | '3' | '4' | '5' | '6' | '7'
  | '8' | '9' | '10' | 'J' | 'Q' | 'K';

/** num = 2-10 (placeable), face = J/Q (placeable, 11/12),
 *  healOnly = A/K (never placed), joker (never placed, revives). */
export type CardKind = 'num' | 'face' | 'healOnly' | 'joker';

export type CardColor = 'red' | 'black';

export interface Card {
  readonly id: string;
  readonly rank: Rank | 'JOKER';
  readonly suit: Suit | null;
  /** 2-12 for placeable cards; null for A/K and jokers. */
  readonly value: number | null;
  readonly kind: CardKind;
  readonly color: CardColor | null;
}

/** A card sitting on a table, plus its orientation.
 *  landscape = damaged: cannot activate, suit does not count. */
export interface TableCard {
  card: Card;
  landscape: boolean;
  /** Disabled by a joker: only a same-suit card (or a same-colour joker) on
   *  a spent turn can repair it. */
  locked?: boolean;
}

export const SUITS: readonly Suit[] = ['S', 'H', 'D', 'C'] as const;

export const SUIT_NAMES: Record<Suit, string> = {
  S: 'Spade',
  H: 'Heart',
  D: 'Diamond',
  C: 'Club',
};

export function isPlaceable(card: Card): boolean {
  return card.kind === 'num' || card.kind === 'face';
}

export function openCards(table: readonly TableCard[]): TableCard[] {
  return table.filter((t) => !t.landscape);
}

export function hp(table: readonly TableCard[]): number {
  return openCards(table).length;
}
