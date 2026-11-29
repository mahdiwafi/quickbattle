# QuickBattle

A 2–8 player card duel — 54-card deck, Catan-style 2d6 activation, a four-suit weakness matrix, jokers that disable cards, and a shared resource enemy.

- `rules.md` — how to play
- `spec.md` — design + engine/protocol reference

## Run it

Requires Node 22.6+ (no build step; Node strips the TypeScript).

```bash
npm install
npm run dev          # http://localhost:3000
```

Open **two browser tabs** at http://localhost:3000:

1. Tab A → *Create room* — a 5-letter code appears in the header.
2. Tab B → paste the code → *Join*.

Both tabs now see the live game. Hands are private per tab.

## Test it

```bash
npm test             # 104 tests: engine, rooms, sockets, render (headless DOM)
npm run typecheck    # tsc --noEmit
npm run fuzz         # 60 random games, checks card conservation and limits
npm run build        # single-file bundle for deployment (dist/index.js)
```

## Layout

```
tools/fuzz.ts   random-play driver used for invariant checks
src/            pure engine (no I/O)
  types.ts rng.ts cards.ts dice.ts battle.ts state.ts
  actions.ts    Action union
  effects.ts    small state mutators
  turn.ts       turn order, battle halting, reset
  reduce.ts     state machine: actions, pendings, exchanges
src/server/     Fastify + Socket.IO, rooms, per-seat views
public/         vanilla UI (index.html, app.js, js/dom.js)
test/           engine, reducer, view, room, socket and real-DOM click tests
```

## Put it online

The server also serves the UI, so **one URL is the whole game** — no Vercel/API split needed for v1.

### Fastest (tunnel from your machine)

```bash
npm run dev
npx localtunnel --port 3000      # or: cloudflared tunnel --url http://localhost:3000
```

Share the `https://…` URL. It works only while your laptop is running and awake.

### Proper (one container)

A `Dockerfile` is included and verified to build and serve.

**Northflank** (matches the plan):
1. Push the repo to GitHub.
2. Create service → *Build from Dockerfile*.
3. Port **3000** (the server also reads `$PORT`), health check **`/healthz`**.
4. **Instances: 1**, and turn **scale-to-zero off** — rooms live in memory, so a sleeping
   or restarted instance drops live games.
5. Deploy, share the URL. Friends open it, one creates a room, the rest join with the code.

**Other free hosts:** Render (free web service sleeps after ~15 min idle — fine for
casual tests, bad for a game in progress), Koyeb (scale-to-zero), Fly.io / Railway
(small paid credit).

> If you later split the UI onto Vercel, the client needs `VITE_WS_URL` pointing at the
> game server and the server needs `CORS_ORIGIN` set to the Vercel domain.

## Notes

- Rooms are in memory: restarting the server ends live games. Neon persistence (`matches`, `match_events`, `match_state`) is the next layer.
- There are no turn timers yet, so a stalled player stalls the table.
- Seats: pick 2–8 in the lobby; each tab is a separate player.
- No accounts: anyone with the URL and a free seat's room code can join. Don't run public
  tournaments on it yet.
