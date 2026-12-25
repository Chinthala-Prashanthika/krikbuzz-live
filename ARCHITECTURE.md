# Krikbuzz Live — Architecture

## System map

```
                        ┌──────────────────────────────────────────────┐
  Phone browser         │  Simulator (setInterval 2s)                │
  ┌──────────┐  WS      │   tick() ──▶ ball ──▶ store (append, persist)
  │  React   │◀────────│        │         └─▶ hub.broadcast ──▶ all sockets of match
  │  (Vite)  │  replay  │        └─▶ ai.enrichCommentary (async, after broadcast)
  │          │  + live  │   over end ─▶ settle predictions ─▶ broadcast leaderboard hint
  └────┬─────┘          │   innings end ▶ AI summary broadcast
       │ REST           └──────────────────────────────────────────────┘
       ▼                         ▲               │
  Express API ── auth ──▶ store ─┴─ MongoDB Atlas (optional persistence)
  (routes.js)             (in-memory hot log, source of truth at runtime)
```

One Node process hosts Express + the `ws` hub + the simulator on a single HTTP
server (`server.js`). The demo match (`id: "demo"`) always exists.

## The ball log and `seq` (M2/M3)

Every delivery is an object appended to `match.balls` in the store with a
**global, monotonically increasing integer `seq`** (`store.nextSeq()`), e.g.:

```json
{ "type":"ball", "seq":42, "matchId":"demo", "innings":1, "over":7, "ball":3,
  "legal":true, "runs":4, "totalRuns":4, "extra":null, "wicket":false,
  "batsman":"Virat Kohli", "bowler":"Mitchell Starc",
  "score":{"runs":88,"wickets":2,"overs":"7.3","runRate":11.7},
  "commentary":"FOUR! Virat Kohli finds the boundary off Mitchell Starc. …" }
```

- **Scoreboard is derived, never incremented blindly.** `scoreForInnings(balls, n)`
  sums `totalRuns`, counts wickets, and counts *legal* balls only — wides/no-balls
  add a run but no ball, so `overs` (e.g. `7.3`) and run rate are correct by
  construction (`utils.js`). The same derivation backs the REST scorecard, the
  batting table, and every "Ask the match" number.
- **`seq` never resets**, even when the demo match loops to a fresh game
  (`simulator.resetDemoMatch` clears balls but not the counter). A client can
  therefore never be confused by a seq going backwards.

### How a reconnecting fan gets missed balls (interview answer)

1. The client remembers the highest `seq` it has applied (`localStorage`, survives
   a refresh or dead battery) and opens `ws /ws?matchId=demo&since=<seq>`.
2. On connect, the hub **first replays** every stored ball with `seq > since`,
   in order (they're already sorted — the log is append-only), then sends a
   `synced` snapshot, and only then attaches the socket to the live fan-out. So
   replayed balls always precede live ones; there is no race and no client-side
   merge logic beyond de-duplication by `seq`.
3. The same mechanism powers the REST catch-up: `GET /balls?since=<seq>`.
4. If the socket drops mid-match, the frontend auto-reconnects after 2s with its
   last seq; a 6s REST poll is a belt-and-braces fallback.

### Fan-out

`hub.broadcast(matchId, msg)` iterates the per-match `Set` of sockets and writes
the JSON payload. Measured in the contract test: **50/50 clients received a live
ball** within one simulator tick.

## Predictions (M4)

- `POST /predictions {innings, over, bucket}`, `over` 0-based and identical to
  `ball.over`, `bucket ∈ {"0-5","6-10","11+"}` (numeric `0|1|2` also accepted).
- **Locking:** if any ball exists for that innings+over, or the over is in the
  past → `409`. **One per fan per over** → duplicate `409`.
- **Settlement:** when the 6th legal ball of an over lands,
  `simulator.settleOverPredictions` sums `totalRuns` for the over, buckets it,
  and writes `points` (10 exact / 3 adjacent / 0), broadcasting a
  `prediction_scored` event; the leaderboard is a pure aggregation over settled
  predictions, so it can never drift from the prediction records.

## Chat (M5)

Order matters: **moderate first (422), then rate-limit (429)** — abusive messages
are rejected before they consume quota. Rate limit is a rolling 10s window per
user id in the store (5 allowed). Accepted messages are broadcast over WS and
persisted. Auth is required, so the limit can't be dodged by dropping a token.

## AI design & anti-hallucination (M6 — the important part)

Three rules, applied in order of strength:

1. **Commentary cannot invent facts because it has no facts beyond the ball.**
   `ai.templateCommentary(ball)` is a pure function of `{batsman, bowler, runs,
   extra, wicket, score}` — the score it prints is the ball's own snapshot.
   Gemini polish (`enrichCommentary`) is called **after** broadcast, fire-and-forget
   with a 5s timeout, and its result is pushed as a separate `commentary` event.
   The live feed therefore never waits on a model call (verified: balls broadcast
   with template text even with no API key).
2. **"Ask the match" prefers a deterministic parser.** Questions like *top scorer*,
   *run rate*, *wickets left*, *most sixes*, *last wicket*, *target* are answered
   by aggregating the stored balls (`battingStats`, `scoreForInnings`). The model
   is not in the loop, so the number cannot be wrong unless the data is.
3. **When Gemini is used, its output is validated.** Unmatched questions are sent
   with *only* a data context plus an instruction to reply `NOT_IN_DATA` if the
   context can't answer. Then we extract every number from the reply and check it
   against the set of numbers actually present in the ball log / stats. Any
   invented number → the refusal is returned instead. Without a key, unmatched
   questions are refused directly.

Innings summaries (G2) use the same principle: highlights are computed from the
balls (top scorer, most sixes, biggest over) and formatted as text — see
`ai.inningsSummary`.

## Auth & roles (M1)

bcryptjs (10 rounds) password hashes; JWT bearer tokens (7d) carrying
`{sub, email, role, name}`. `requireAuth` re-loads the user from the store on
every request (so role changes/deletions take effect immediately) and
`requireAdmin` gates `POST /simulate`. The signup role is decided **server-side**:
first account → admin (documented bootstrapping), `ADMIN_EMAILS` → admin, else
fan — a client-sent `role` is ignored, which the contract test verifies.

## Storage

The in-memory store is the runtime source of truth because replay and fan-out
need ordered, O(1)-append access. When `MONGODB_URI` is set, writes are mirrored
to Atlas through Mongoose models (`User`, `Ball`, `Prediction`, `ChatMessage`)
fire-and-forget — persistence never blocks the live path. On boot the store
reloads **users, predictions, chat, the current match segment's balls, and
`lastSeq`** (segment detection keeps balls from finished, looped matches out),
and the simulator replays those balls to rebuild striker/non-striker/next-batsman
state — so the next ball continues the sequence exactly where it stopped, with
no overwrites. Without a URI the app is identical minus durability, which keeps
tests/CI zero-config and deploys honest.

## Frontend notes

- Single-page React app; tabs for Live / Predict / Chat / Ask with skeleton
  loading, empty states ("Waiting for the first ball…", "No predictions yet…"),
  an error screen with Retry, and toast notifications for wickets-equivalent
  events (over settled, innings break, match result).
- WS lifecycle lives in `App.jsx`: connect → (server replays) → apply by `seq`
  with de-duplication → reconnect with last seq. The score hero updates from
  each ball's own `score` snapshot plus periodic REST refreshes.
- A11y basics: `role=tablist/tab`, `aria-live` on score + ball feed + chat,
  labelled form inputs, visible focus rings, semantic buttons.

## Scaling to 100,000 fans — what breaks first (interview answer)

In order:

1. **The single-process socket fan-out.** 100k sockets on one Node process →
   memory (each socket buffer/closure) and event-loop CPU for `JSON.stringify`
   per client. Fix (G1): run **2+ instances behind a load balancer**, publish
   each event **once** to Redis pub/sub; every instance fans out only to its
   local sockets. State that must be shared (ball log) stays in the store/DB;
   replay is read-only, so it shards naturally. This is exactly the seam at
   `websocket.broadcast`.
2. **Hot read path on reconnect storms.** A wicket at 100k concurrent clients →
   mass reconnects (mobile networks drop) → thousands of `balls?since=` scans.
   Our log scan is O(missed balls) per client and balls are small; at scale,
   index by `(matchId, seq)` in Mongo/Redis and serve replay from cache.
3. **Write throughput to Mongo.** One ball/2s is trivial; chat is the write
   flood. Shard/write-batch chat, and keep the rate limiter in Redis (shared
   across instances) instead of per-process memory.
4. **AI quota/cost.** Per-ball Gemini polish = 30 calls/min regardless of fans —
   fine, but enrich *after* broadcast (already the design) and cache/skip when
   quota-aware. Chaos in the model can never stall the feed.
5. **The simulator itself** is a single writer by design for the demo; in
   production each match has one writer (leader/shard by matchId) to keep `seq`
   ordered, with Redis/DB as the hand-off.

Short version: *"The hub's in-process fan-out breaks first; the ordered ball log
and seq-based replay are what let me shard it — pub/sub for live, indexed reads
for replay, shared rate limits in Redis."*

## Deployment topology

- Frontend → **Vercel** (static Vite build; `VITE_API_URL`/`VITE_WS_URL` → backend).
- Backend → **Render** web service (`render.yaml`); WebSockets need the raw
  `ws://` URL, hence the separate `VITE_WS_URL`.
- Data → **MongoDB Atlas** via `MONGODB_URI`.
