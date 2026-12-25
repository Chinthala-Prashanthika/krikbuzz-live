# Krikbuzz Live — Live Cricket Match Centre

A real-time cricket match centre: live scoreboard, ball-by-ball AI commentary,
over-by-over predictions with a leaderboard, moderated fan chat, and
"Ask the match" — all driven by an always-live simulated India vs Australia T20.

**Stack:** React + Vite + Tailwind · Node/Express · WebSocket (`ws`) · JWT + bcryptjs ·
MongoDB Atlas (Mongoose, optional at runtime) · Gemini API (optional, grounded fallbacks built in)

---

## Quick start (no API keys needed)

```bash
# 1. Backend  (terminal 1)
cd backend
npm install
npm start                 # http://localhost:5000  (a ball every 2s, forever)

# 2. Frontend (terminal 2)
cd frontend
npm install
npm run dev               # http://localhost:5173
```

Open **http://localhost:5173**. Sign up with any email/password.
**The first account you create is the `admin`** (this is how an evaluator gets an
admin for `POST /simulate`); every later account is a `fan`. Roles are decided on
the server — a client-sent `role` is ignored. Emails in `ADMIN_EMAILS` also get admin.

> The app runs fully without MongoDB or Gemini keys (in-memory store + grounded
> template AI). Set the env vars below to persist to Atlas and enable Gemini.

## Environment variables

Backend — copy `backend/.env.example` to `backend/.env`:

| Variable | Purpose |
|---|---|
| `PORT` | default `5000` |
| `JWT_SECRET` | signing secret (**set a long random value in production**) |
| `MONGODB_URI` | Atlas URI. When set, users/balls/predictions/chat persist via Mongoose and **all of them reload on boot — including the current match's balls and the last sequence number (`lastSeq`)**, after which the simulator rebuilds its striker state so the match continues where it left off |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Enables Gemini commentary polish, chat moderation second pass, and open-ended Ask. Without a key, deterministic grounded fallbacks are used |
| `ADMIN_EMAILS` | comma-separated emails granted admin on signup |
| `BALL_INTERVAL_MS` | simulator cadence (default 2000 — under the 3s contract) |

Frontend (production only) — copy `frontend/.env.example` to `frontend/.env`:
`VITE_API_URL` and `VITE_WS_URL` point to the deployed backend. Locally, Vite
proxies `/api` and `/ws` to `localhost:5000`, so no config is needed.

## Feature map (problem statement → implementation)

| Req | Where |
|---|---|
| **M1 Auth & roles** | `POST /api/auth/signup|login`, bcryptjs hashes, JWT bearer; `requireAuth`/`requireAdmin` middleware; first-user/`ADMIN_EMAILS` rule in `auth.js: roleForSignup` |
| **M2 Live feed** | Every delivery stored with a global increasing `seq`; scoreboard (runs/wickets/legal-ball overs/RR) derived **only** from stored balls in `store.scoreboard` + `utils.scoreForInnings` |
| **M3 Realtime** | `websocket.js`: on connect, replay `seq > since` in order, then stream live. 50-client test verified. Frontend auto-reconnects sending its last seq (`App.jsx`) |
| **M4 Predictions** | `POST /predictions {innings, over, bucket}` buckets `0-5`/`6-10`/`11+`; locked (409) once the over's first ball is bowled; one per fan per over (409); settled at over end — **10 exact / 3 adjacent** (`simulator.settleOverPredictions`); live leaderboard |
| **M5 Fan chat** | Realtime over the same socket, rate limit **5 msgs / 10s → 429**, AI moderation (abuse/patterns + optional Gemini) **→ 422** (`ai.moderateChat`) |
| **M6 AI** | (a) One commentary line per ball from a template built **only from the ball object**, broadcast immediately; Gemini polish arrives after as a `commentary` event, never blocking. (b) "Ask the match" answers from stored balls with a deterministic parser; unmatched questions go to Gemini with data-only context and **any invented number causes a refusal** |
| **M7 Product quality** | Mobile-first responsive UI, loading skeleton, empty/error states, aria-live score/feed, labelled inputs, focus-visible rings, keyboard-operable tabs/buttons |
| **G2 Innings summary** | At innings end: grounded summary + 3 highlights from balls (`ai.inningsSummary`), broadcast + shown in the UI |
| **G1 (design)** | Hub is behind a `broadcast(matchId, msg)` function; ARCHITECTURE.md describes the 2-instance Redis pub/sub fan-out |

### Simulator
`backend/src/simulator.js` bowls a ball every 2s for match id **`demo`** — striker/
non-striker rotation, wides/no-balls (runs but not a legal ball), wickets, 20-over
innings, a chase, then a fresh match loops forever (`seq` never resets, so
reconnecting clients can't be confused). Admins can bowl instantly:
`POST /api/matches/demo/simulate {count}` (🔒 admin only; the UI shows the button
to admins).

## API contract

```
GET  /api/health                                   -> {status:"ok"}
POST /api/auth/signup  {email,password,name}       -> {token, user{id,email,name,role}}
POST /api/auth/login   {email,password}            -> {token, user}
GET  /api/matches                                  -> {matches:[...]}   (includes id "demo")
GET  /api/matches/demo/balls?since=<seq>           -> {balls:[...]}     (seq > since, ordered)
WS   /ws?matchId=demo&since=<seq>                  -> replay, then {type:"ball", seq, ...} live
POST /api/matches/demo/predictions  (auth) {innings, over, bucket}
GET  /api/matches/demo/leaderboard                 -> {leaderboard:[{userId,name,points,...}]}
GET  /api/matches/demo/predictions  (optional auth)-> {predictions, mine}
POST /api/matches/demo/chat         (auth) {text}  -> 201 | 422 abuse | 429 rate-limited
GET  /api/matches/demo/chat                        -> {messages}
POST /api/matches/demo/ask          {question}     -> {answer}
POST /api/matches/demo/simulate     (admin){count} -> balls bowled now
GET  /api/matches/demo/scorecard                   -> batting stats per innings (UI)
```

Conventions: `over` is **0-based** and matches `ball.over` (predict over 5 = the
6th over). Errors are `{error:"..."}` with proper status codes (400/401/403/404/409/422/429).
`bucket` accepts `"0-5" | "6-10" | "11+"` (also numeric `0|1|2`).

## Tests

```bash
cd backend
npm test                          # pure-logic unit tests (buckets, scoring, overs, moderation, ask guardrail)

node src/server.js                # terminal 1 (fresh server)
node test/contract.test.js        # terminal 2 — 19 end-to-end contract checks incl. 50 WS clients
node test/verify-scoring.js       # fresh server only — prediction locking + settled points on the leaderboard
```

## Deployment

- **Backend → Render:** `render.yaml` blueprint in the repo root (Node web service,
  `rootDir: backend`). Set `JWT_SECRET`, `MONGODB_URI`, `GEMINI_API_KEY` in the dashboard.
- **Frontend → Vercel:** import the repo with root directory `frontend/`
  (`frontend/vercel.json` sets build/output). Set `VITE_API_URL`/`VITE_WS_URL` to the Render URL.
- **MongoDB Atlas:** create a free cluster, copy its URI into `MONGODB_URI` on Render.

## Project structure

```
backend/src/
  server.js      boot: express + http + ws, demo match, simulator start
  routes.js      the REST contract above
  auth.js        JWT, bcrypt, role rules, requireAuth/requireAdmin
  store.js       in-memory hot store (+ optional Mongo persistence), scoreboard derivation
  models.js/db.js Mongoose schemas + optional Atlas connection
  simulator.js   ball engine: outcomes, strike rotation, over/innings settlement
  websocket.js   hub: replay-on-connect + per-match fan-out
  ai.js          commentary templates, Gemini polish, moderation, Ask-the-match, summaries
  utils.js       overs, buckets, prediction scoring, batting stats (pure, unit-tested)
frontend/src/
  App.jsx        the whole mobile-first UI (live / predict / chat / ask tabs, auth modal)
  api.js         REST + WS URL helpers (proxy in dev, env in prod)
```

See [ARCHITECTURE.md](./ARCHITECTURE.md) for design decisions, the reconnect
walk-through, AI guardrails, and scaling to 100k fans.
