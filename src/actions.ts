/** Number of exchanges a participant resolves on their own battle turn. */
export const EXCHANGES_PER_TURN = 2;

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
