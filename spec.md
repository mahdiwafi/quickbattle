# QuickBattle — spec.md

Status: **v2.1** — matches the implemented engine, server and UI.
2–8 players, turn-based, browser. Server-authoritative, Node + Socket.IO.

---

## 0. Decisions

| # | Decision |
|---|---|
| Q1 | Damage is always **1** landscape card. No crits, no counters. |
| Q2 | Join-battle: ordinary damage is pooled and re-split among the challengers; **each player chooses which of their own cards go landscape**; the remainder goes to the joiner first, then the initiator. Locked cards are untouched. |
| Q3 | The resource enemy is a **shared pool**; a win takes any 1 of its cards. |
| Q4 | When its 4 cards are gone the enemy is removed. |
| Q5 | Healing outside a battle is free during a battle, and does not use the turn. |
| Q6 | Jokers do three things: **disable** a same-colour card, **repair** a locked one, **revive**. |
| Q7 | Challenge cost = any card; join cost = 2 cards. |
| Q8 | **One battle at a time.** |
| Q9 | Duplicate numbers: every matching upright card activates; a side wins if any of its suits beats any of the opponent's; mutual wins cancel into a draw. |
| Q10 | Landscape cards persist through a battle and reset when it ends — **except locked cards**. |
| Q11 | Challenge range: the target's **table-card count** must be within **1** of the challenger's. |
| Q12 | A revived player is **shielded** from challenges until the end of their next turn. |
| Q13 | The challenged player **braces** (places hand cards, or replaces one when full) before the battle starts. |
| Q14 | Filling a full table is a **replace**; the replaced card goes to the discard. |

## 1. Overview

Players build a 4-card table from a 54-card deck, then fight with 2d6. Your dice total must match a card's number (Catan-style) to activate it; the activated card's suit fights the opponent's suit on a fixed weakness matrix. Wins turn one of the opponent's cards sideways. When every card is sideways, you are defeated. A shared "resource enemy" holds four strong cards that anyone can attack for resources.

## 2. Deck & setup

- Deck: 54 cards (4 suits × A–K + 2 jokers, one red and one black).
- Remove `{JOKER_RED, JOKER_BLACK, 7♥}` → shuffle 51 → deal 2 to each player → reinsert the 3 → shuffle → draw pile.
- Opening hands never contain a joker or 7♥.

## 3. Hand, table, damage

- Hand ≤ 2, hidden. Table ≤ 4; only 2–10, J(11), Q(12) can be placed.
- `open` (upright) = HP and can activate.
- `landscape` = damage: suit irrelevant, cannot activate, keeps its slot.
- `locked` = disabled by a joker. Survives the battle-end reset; repaired by a same-suit card or a same-colour joker (free during a battle, a whole turn outside).

## 4. Turn

One phase per turn:

- **Draw phase** — one action (§5). Used when you are not in a battle.
- **Battle phase** — **two exchanges** with one chosen opponent, then the turn passes.

## 5. Actions

| Action | Phase | Cost | Effect |
|---|---|---|---|
| `PLACE` | draw | — | hand → table (`replaceId` when full), then draw 1 |
| `DRAW` | draw | — | draw 1 (hand < 2) |
| `DISCARD_DRAW` | draw | 1 card | discard, draw 1 |
| `CHALLENGE_PLAYER` | draw | 1 card | starts a battle (both tables need ≥ 1 card), then the target braces |
| `CHALLENGE_BOSS` | draw | 1 card | fights the enemy to the first hit |
| `JOIN_BATTLE` | draw | 2 cards | enters the live battle, needs ≥ 1 card on your table (§13) |
| `JOKER_STRIKE` | draw | 1 joker | disables a same-colour card; the target must have ≥ 2 upright cards |
| `BRACE` / `DONE_BRACING` | pending | — | place/replace, then start the battle |
| `EXCHANGE` | battle | — | one exchange vs a chosen participant |
| `HEAL` | any | 1 card | repairs a landscape card (§9) |
| `CHOOSE_LANDSCAPE` / `TAKE` / `REVIVE` | pending | — | resolve the open decision |

## 6. Exchange resolution

Each side rolls its own 2d6; totals activate cards; activation is set-based.

```
activate(player, s) -> { suit | card is upright and value === s }
resolve(a, b):
  A = activate(a, a.roll); B = activate(b, b.roll)
  if A and B:
     aWins = any(x in A, y in B: BEATS[x].contains(y))
     bWins = any(y in B, x in A: BEATS[y].contains(x))
     aWins and bWins -> DRAW (mutual)
     aWins -> a hits, bWins -> b hits
  elif A: a hits
  elif B: b hits
  else:   DRAW (battle continues)
  the loser's owner picks which card turns landscape
```

- J = 11 and Q = 12 only activate on totals of 11 (2/36) and 12 (1/36).
- No crits, no counters, no priority ladder, no heat.

### 6.1 2d6 distribution

| Total | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Ways | 1 | 2 | 3 | 4 | 5 | 6 | 5 | 4 | 3 | 2 | 1 |
| % | 3 | 6 | 8 | 11 | 14 | 17 | 14 | 11 | 8 | 6 | 3 |

A card's number *is* its activation chance, so 7 is the premium table card, 6/8 next, and 11/12 are nearly dead. The UI shows this distribution with the totals your own table covers highlighted.

## 7. Weakness matrix

```
BEATS = {
  SPADE:   [HEART, DIAMOND],
  HEART:   [DIAMOND, CLUB],
  DIAMOND: [CLUB],
  CLUB:    [SPADE],
}
```

Every unordered pair resolves exactly once — no suit ties.

## 8. Challenge pipeline

```
CHALLENGE_PLAYER → BRACE* → DONE_BRACING → two EXCHANGEs (on participants' turns)
```

1. Cost paid; range and shield validated.
2. Target braces: `BRACE` per card (fill, or replace when full), `DONE_BRACING` to start.
3. Battle phase: each participant's turn resolves up to two exchanges, then halts.
4. Battle ends on defeat (or when only one participant remains); survivors' unlocked landscapes reset.

## 9. Healing

- Ordinary landscape: free, any time during a battle, matching suit.
- Locked: matching suit **or** a same-colour joker; free during a battle, otherwise it costs your whole turn in the draw phase.
- Healing is not allowed once defeated.

## 10. Jokers

- Two per game (red, black).
- **Disable**: draw-phase action; turns an opponent's upright card of the same colour landscape and locks it. Refused against a player with only one upright card left.
- **Repair / Revive**: see §9 and §11.
- A joker spent on a revive leaves the game; ones spent on disable/repair go to the discard.

## 11. Defeat, revive, win

- Defeat = all of a player's table cards landscape.
- The winner takes one of the loser's cards: to their table if it has room, else to their hand; if both are full the taken card **replaces** a table card (`TAKE { cardId, replaceId }`).
- If the loser holds a joker they may revive: all cards upright (locks cleared), joker removed from the game, and they gain a **shield** until the end of their next turn.
- Without a joker they are eliminated immediately — no revive prompt.
- Last player standing wins.

## 12. Resource enemy

- Built at setup: `7♠`, `6` (non-spade, ≠8 suit), `8` (non-spade, ≠6 suit), `5 or 9` (remaining suit).
- Its numbers are the highest-probability totals (5/6/7/8/9), and 7♠ is the strongest suit.
- Challenge by discarding 1. Exchanges repeat until the first hit. Win → take any 1 of its cards. Lose → nothing: no damage, no draw, turn ends.

## 13. Joining a battle

- Cost: discard 2 (draw phase), only while a battle is halted.
- Ordinary landscape cards reset; the damage total is redistributed with the remainder to the joiner, then the initiator.
- Locked cards are untouched. The joiner fights normally afterwards.

## 14. Invariants

- Card conservation: hands + tables + boss + deck + discard + revive markers (`jokersUsed`) = 54. A joker spent on a revive leaves play and is counted by the marker.
- Hand ≤ 2; table ≤ 4; only 2–10/J/Q placed.
- One battle at a time; a battle ends on defeat or a boss hit.
- `reduce(state, action, actor)` rejects wrong-owner and out-of-turn actions.
- Pending decisions block everything until their owner resolves them.

## 15. Engine layout (implemented)

```
src/
  types.ts    Card, TableCard, Suit, CardColor, hp(), openCards()
  rng.ts      counter-based seeded RNG, shuffle
  cards.ts    buildDeck(), setupMatch(), drawCards()
  dice.ts     rollTwoDice(), total(), COMBINATIONS
  battle.ts   BEATS, activatable(), activatedSuits(), resolveExchange()
  state.ts    GameState, Player, Battle, Pending, createGame(), buildBoss()
  actions.ts  the Action union + EXCHANGES_PER_TURN
  effects.ts  small mutators: log, draw, giveCard, queue, removeFromHand
  turn.ts     advanceTurn, maybeFinish (battle halting + reset)
  reduce.ts   apply / applyPending / exchanges / boss / join / heal
  server/     app.ts (Fastify + Socket.IO), rooms.ts, views.ts, index.ts
public/
  app.js      session state, rendering, handlers, bootstrap
  js/dom.js   pure DOM + card primitives ($, esc, cardHTML, dice glyphs)
test/         108 tests: engine, rooms, sockets, socket fuzz, DOM clicks, shutdown
```

```ts
interface Card { id: string; rank: Rank | 'JOKER'; suit: Suit | null;
                 value: number | null; kind: 'num' | 'face' | 'healOnly' | 'joker';
                 color: 'red' | 'black' | null }
interface TableCard { card: Card; landscape: boolean; locked?: boolean }
interface Player { seat: number; hand: Card[]; table: TableCard[];
                   eliminated: boolean; jokersUsed: number; shielded: boolean }
interface Battle { kind: 'player' | 'boss'; participants: number[]; initiator: number;
                   status: 'halted' | 'finished' }
type Pending =
  | { type: 'brace'; seat: number }
  | { type: 'landscape'; seat: number; count: number; by: number }
  | { type: 'take'; winner: number; loser: number }
  | { type: 'bossTake'; seat: number }
  | { type: 'revive'; seat: number }
```

## 16. Acceptance criteria

Covered by 108 tests in `test/` (engine, reducer, views, rooms, live sockets, full-socket fuzz, real-DOM clicks, shutdown).

- Setup withholds both jokers and 7♥; deck composition is 4 per rank.
- Activation is by total; J/Q only on 11/12.
- Suit matrix resolves every pair exactly once; mutual wins draw.
- Only one side activates → that side hits; neither → no effect.
- Defeat → take → revive (only if a joker is held) or elimination.
- Battle end resets unlocked landscapes and leaves locked ones.
- Joker strike requires the same colour; locked repair needs a suit match or same-colour joker; free inside a battle, a turn outside.
- Challenge range is table-card difference ≤ 1; shielded players cannot be challenged.
- Brace fills or replaces, then the battle starts.
- Replacing on a full table discards the old card.
- The log never names hidden cards; views never carry other hands or the deck.
- Rooms accept 2–8 seats, release seats before the first move, and reattach by guest id.

## 17. Protocol

Socket.IO on the same port as Fastify.

| Event | Dir | Payload |
|---|---|---|
| `room:create` | C→S | `{ capacity: 2..8, guestId, name }` → `{ ok, code, seat }` |
| `room:join` | C→S | `{ code, guestId, name }` → `{ ok, seat, state }` (same guest reattaches) |
| `action` | C→S | `{ action }` → `{ ok }` / `{ ok: false, error }` |
| `view` | C→S | → `{ ok, state }` (re-sync) |
| `state` | S→C | personalised `GameView` after every accepted action, every join and every seat release |
| `room:waiting` | S→C | the room dropped back to waiting (a seat was released before the first move) |

`GameView` carries your hand (array), every other seat as `hand: null` + `handCount`, `deckCount`, `discardCount`, `pending`/`pendingSeat`, `lastExchange` and `exchanges`. REST: `GET /healthz`, `GET /version`, `GET /rooms/:code`.

## 18. Deployment

Single container serving both the UI and the sockets (see README). Rooms live in memory, so one instance and no scale-to-zero; a redeploy drops live games. Static assets are `no-cache`, and the client reloads itself when the server's build tag changes.
