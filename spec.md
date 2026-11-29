# QuickBattle — spec.md

Status: **v2.0 draft** — mechanics rebuilt from the ground up. Supersedes all v0.x content.
2–8 players, turn-based, browser. Server-authoritative.
Targets: Vercel (web) + Northflank (game server) + Neon (DB).

---

## 0. Decisions

Resolved with the author:

| # | Decision |
|---|---|
| Q1 | Damage is always **1** landscape card. No crits, no counters. |
| Q2 | Join-battle reset: damage is pooled and re-split among the challengers; **each player chooses which of their own cards go landscape**. |
| Q3 | The resource enemy is a **shared pool**; a win takes any 1 of its cards. |
| Q4 | When its 4 cards are gone, the enemy is **removed**. |
| Q5 | Heal is a **free action**, usable at any time during a battle. |
| Q6 | Jokers are **revive-only** and can also be heal fodder (by colour). |
| Q7 | Challenge cost = **any** card. |
| Q8 | **One battle at a time.** |
| Q9 | Duplicate numbers: **every** matching upright card activates. A side wins if any of its suits beats any of the opponent's; the owner never picks. If each side holds a suit that beats the other's, the exchange is a **draw**. |
| Q10 | Landscape cards persist for the whole battle and **all turn upright when the battle ends**. |

## 1. Overview

Players build a 4-card table from a 54-card deck, then fight with 2d6. Your dice total must match a card's number (Catan-style) to activate it; the activated card's suit fights the opponent's suit on a fixed weakness matrix. Wins turn one of the opponent's cards sideways. When every card is sideways, you are defeated. A shared "resource enemy" holds four strong cards that anyone can attack for resources.

## 2. Deck & setup

- Deck: 54 cards (4 suits × A–K + 2 jokers).
- Remove `{JOKER×2, 7♥}` → shuffle 51 → deal 2 to each player → reinsert the 3 → shuffle → draw pile.
- Consequence: opening hands never contain a joker or 7♥.

## 3. Hand and table

- Hand ≤ 2, hidden.
- Table ≤ 4; only values 2–10, J(11), Q(12). A and K are never placed.
- `open` = upright (counts as HP and can activate). `landscape` = damaged: suit irrelevant, cannot activate.
- Landscape cards keep their slot.

## 4. Turn

Exactly one **phase** per turn:

- **Draw phase** — one action (§5). Used when you are not in a battle.
- **Battle phase** — your exchange in the battle you are part of.

## 5. Draw-phase actions

| Action | Cost | Effect |
|---|---|---|
| `PLACE` | — | hand → table (replace one of your cards if the table is full), then draw 1 |
| `DRAW` | — | draw 1 (only if hand < 2) |
| `DISCARD_DRAW` | — | discard 1, draw 1 |
| `CHALLENGE_PLAYER` | discard 1 | starts a battle vs a chosen player, then the target braces |
| `CHALLENGE_BOSS` | discard 1 | starts a battle vs the resource enemy |
| `JOIN_BATTLE` | discard 2 | enters the live battle (§8) |
| `JOKER_STRIKE` | 1 joker | turns an opponent's same-colour card landscape and locks it |

## 6. Exchange resolution

Both participants roll their own 2d6 (`s = d1 + d2`).

```
activate(player, s)  -> set of suits: { suit | table card is upright and value === s }
resolve(a, b):
  A = activate(a, a.roll); B = activate(b, b.roll)
  if A and B:
     aWins = any(x in A, y in B: BEATS[x].contains(y))
     bWins = any(y in B, x in A: BEATS[y].contains(x))
     if aWins and bWins: return DRAW        # mutual
     if aWins: winner = a
     if bWins: winner = b
  elif A: winner = a
  elif B: winner = b
  else:   return DRAW                        # battle continues
  damage(loser)                              # 1 card -> landscape (owner chooses)
```

Duplicates are the reason this is set-based: 7♠ + 7♥ on a total of 7 brings both
suits at once, so the comparison is set-vs-set. Mutual wins cancel.

- J = 11 and Q = 12 only ever activate on totals of 11 or 12 (2/36 and 1/36).
- No crits, no counters, no priority ladder, no heat.

## 7. Weakness matrix

```
BEATS = {
  SPADE:   [HEART, DIAMOND],
  HEART:   [DIAMOND, CLUB],
  DIAMOND: [CLUB],
  CLUB:    [SPADE],
}
```

Every unordered pair appears exactly once, so there is never a suit tie.

## 8. Joining a battle

- Cost: discard 2 (draw-phase action).
- All landscape cards in the battle turn upright (reset).
- The damage total that was on the table is redistributed among the challengers; the remainder goes to the joiner first, then to the battle's initiator (`⚠️ Q2`).
- The joiner then takes part in exchanges.

## 9. Healing

Discard a card whose suit matches a landscape card → turn it upright. Any card can heal; A and K have no other use.

## 10. Defeat, revive, win

- Defeat = all of a player's table cards landscape.
- Winner takes one of the loser's cards onto their own table.
- Loser may discard a joker to revive: all cards turn upright, joker leaves the game. Otherwise eliminated.
- Last player standing wins.

## 11. Resource enemy

- Built at setup: `7♠`, `6` (non-spade, ≠8 suit), `8` (non-spade, ≠6 suit), `5 or 9` (remaining suit).
- Its four numbers are the highest-probability dice totals (5/6/7/8/9), so it activates often; 7♠ is the strongest suit.
- Challenge by discarding 1. Exchanges repeat until a hit lands (draws repeat). Win → take any 1 of its cards. Lose → nothing at all: no damage, no draw, just the end of the turn.

## 12. Invariants

- Card conservation: hands + tables + boss + deck + discard + jokers = 54.
- Hand ≤ 2; table ≤ 4; only 2–10/J/Q can be placed.
- Landscape cards stay in the table array with `landscape: true`.
- One battle at a time (`⚠️ Q8`).
- A battle ends only on a defeat or a boss hit.

## 13. Engine design

```
packages/engine/
  cards.ts    deck model, setup (jokers + 7♥ withheld), deal, draw
  dice.ts     seeded 2d6 per participant
  battle.ts   activate(), resolve(), BEATS matrix
  state.ts    GameState, PlayerState, Battle, Boss
  actions.ts  Action union (zod)
  reduce.ts   reduce(state, action) -> { state, events }
```

```ts
type Suit = 'S' | 'H' | 'D' | 'C';
type Phase = 'draw' | 'battle' | 'defeat' | 'over';

interface Card { id: string; kind: 'num' | 'face' | 'joker'; value: number | null; suit: Suit | null; landscape: boolean }

interface Battle {
  id: string;
  kind: 'player' | 'boss';
  participants: string[];      // seats; boss battles have the boss pseudo-seat
  status: 'halted' | 'finished';
}

type Action =
  | { t: 'PLACE'; cardId: string }
  | { t: 'DRAW' }
  | { t: 'DISCARD_DRAW'; cardId: string }
  | { t: 'CHALLENGE_PLAYER'; cardId: string; targetSeat: number }
  | { t: 'CHALLENGE_BOSS'; cardId: string }
  | { t: 'JOIN_BATTLE'; cardIds: [string, string] }
  | { t: 'HEAL'; cardId: string; targetId: string }
  | { t: 'TAKE'; cardId: string | null }
  | { t: 'REVIVE'; yes: boolean };
```

## 14. Acceptance criteria

- **AC1** Setup: opening hands contain no joker and no 7♥; the deck afterwards contains both jokers and 7♥.
- **AC2** Activation: rolling 4+5 activates only the card numbered 9; rolling 1+1 activates only a 2.
- **AC3** J/Q: a J activates only on 11, a Q only on 12.
- **AC4** Suit matrix: ♠ beats ♥ and ♦; ♥ beats ♦ and ♣; ♦ beats ♣; ♣ beats ♠.
- **AC5** One player activates, the other does not → the activating player lands the hit.
- **AC6** Neither activates → no damage, battle continues.
- **AC7** Losing an exchange turns exactly 1 card landscape, chosen by its owner.
- **AC8** All cards landscape → defeat → winner takes 1 card → joker revive or elimination.
- **AC9** Boss: first hit ends the fight; a win takes 1 boss card; a loss ends the turn with no draw and no damage.
- **AC10** Join: costs 2 cards, resets landscapes, redistributes the damage total.
- **AC11** Heal: discard a matching suit → that card turns upright; A/K can only be used this way.

## 14b. Protocol (implemented)

Socket.IO on the same port as Fastify.

| Event | Dir | Payload |
|---|---|---|
| `room:create` | C→S | `{ capacity: 2..6, guestId }` → `{ ok, code, seat }` |
| `room:join` | C→S | `{ code, guestId }` → `{ ok, seat, state }` (rejoining with the same guestId reattaches the seat) |
| `action` | C→S | `{ action }` → `{ ok }` or `{ ok: false, error }` |
| `view` | C→S | → `{ ok, state }` (re-sync after a reconnect) |
| `state` | S→C | personalised `GameView` after every accepted action |

`GameView` carries **your hand** (an array) and every other seat's `hand: null` with only a `handCount`, plus `deckCount` and `discardTop` — never the deck. It also carries `pending` and `pendingSeat`, so a client that reconnects mid-decision knows exactly what it owes.

REST: `GET /healthz`, `GET /rooms/:code`.

Actions are validated by the reducer; illegal ones throw and come back as `{ ok: false, error }` without mutating the room. Rooms live in memory in v1; Neon persistence is the next layer.

## 15. Deployment (unchanged)

```
Browser ──HTTPS──> Vercel (Vite + React SPA)
   └────WSS──────> Northflank (Node 22 + Fastify + Socket.IO)
                        └──TCP──> Neon Postgres (pooled)
```

Events + snapshots in Neon; server owns the RNG and all visibility filtering.
