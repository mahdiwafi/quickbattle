import type { Card } from './types.ts';
import type { GameState, Pending, Player } from './state.ts';
import { drawCards } from './cards.ts';
import { rngFn } from './rng.ts';

/** Small state mutations shared by the reducer and the turn loop. */

export function log(s: GameState, text: string): void {
  s.log.push({ turn: s.turnCount, round: s.round, actor: s.turn, text });
  if (s.log.length > 400) s.log.shift();
}


export function alive(s: GameState): Player[] {
  return s.players.filter((p) => !p.eliminated);
}


export function removeFromHand(player: Player, cardId: string): Card {
  const i = player.hand.findIndex((c) => c.id === cardId);
  if (i < 0) throw new Error(`card ${cardId} not in hand`);
  return player.hand.splice(i, 1)[0];
}


export function drawOne(s: GameState): Card | null {
  const res = drawCards(s.deck, s.discard, 1, rngFn(s.rng));
  s.deck = res.drawPile;
  s.discard = res.discard;
  return res.drawn[0] ?? null;
}


export function drawIntoHand(s: GameState, player: Player): Card | null {
  const card = drawOne(s);
  if (card) player.hand.push(card);
  return card;
}


export function giveCard(s: GameState, player: Player, card: Card, replaceId?: string): void {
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


export function queue(s: GameState, p: Pending): void {
  s.pending.push(p);
}

