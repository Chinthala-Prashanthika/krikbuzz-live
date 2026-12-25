'use strict';
/**
 * Store — the single source of truth at runtime.
 *
 * Why in-memory + MongoDB? The WebSocket hot path must fan a ball out to
 * thousands of clients in <1s; an in-memory ordered ball log with a
 * monotonically increasing `seq` per match makes replay trivial and fast.
 * When MONGODB_URI is set every write is also persisted via Mongoose
 * (fire-and-forget, never blocking the live feed) and users/predictions/chat
 * are reloaded on boot. Without a URI the app is fully functional in memory,
 * which is what the contract tests use.
 *
 * Scaling note (G1): with 2+ instances, replace broadcast() in websocket.js
 * with Redis pub/sub — the store API stays identical.
 */
const { scoreForInnings, oversString, runRate, battingStats } = require('./utils');
const db = require('./db');
const models = require('./models');

const INDIA = ['Rohit Sharma', 'Shubman Gill', 'Virat Kohli', 'Shreyas Iyer', 'KL Rahul', 'Hardik Pandya', 'Ravindra Jadeja', 'Axar Patel', 'Kuldeep Yadav', 'Jasprit Bumrah', 'Mohammed Siraj'];
const AUSTRALIA = ['Travis Head', 'Jake Fraser-McGurk', 'Steve Smith', 'Marnus Labuschagne', 'Glenn Maxwell', 'Marcus Stoinis', 'Alex Carey', 'Pat Cummins', 'Mitchell Starc', 'Josh Hazlewood', 'Adam Zampa'];

const matches = new Map();
const usersById = new Map();
const usersByEmail = new Map();
const chatRate = new Map(); // userId -> [timestamps ms] (rolling 10s window)
let lastSeq = 0;            // global monotonic seq for the demo match (never resets)

function nextSeq() { lastSeq += 1; return lastSeq; }

function createMatch(id, overrides = {}) {
  const match = {
    id,
    title: 'India vs Australia',
    teamA: 'India', teamB: 'Australia',
    format: 'T20', venue: 'Wankhede Stadium, Mumbai',
    status: 'live', // live | completed
    currentInnings: 1,
    toss: 'Australia won the toss and chose to bowl',
    startedAt: new Date().toISOString(),
    balls: [], predictions: [], chat: [],
    inningsSummary: null, summaries: [],
    result: null,
    _sim: null, // simulator private state, stripped by publicMatch()
    ...overrides,
  };
  matches.set(id, match);
  return match;
}

function getMatch(id) { return matches.get(id) || null; }
function allMatches() { return [...matches.values()]; }

/** Both innings score lines + the current one, derived only from balls. */
function scoreboard(match) {
  const i1 = scoreForInnings(match.balls, 1);
  const i2 = scoreForInnings(match.balls, 2);
  const cur = match.currentInnings === 2 ? i2 : i1;
  const battingTeam = match.currentInnings === 1 ? match.teamA : match.teamB;
  const bowlingTeam = match.currentInnings === 1 ? match.teamB : match.teamA;
  return {
    innings: match.currentInnings, battingTeam, bowlingTeam,
    runs: cur.runs, wickets: cur.wickets, legalBalls: cur.legalBalls,
    overs: cur.overs, runRate: cur.runRate,
    currentOver: Math.floor(cur.legalBalls / 6),
    target: match.currentInnings === 2 ? i1.runs + 1 : null,
    inningsScores: [
      { innings: 1, battingTeam: match.teamA, bowlingTeam: match.teamB, ...i1 },
      { innings: 2, battingTeam: match.teamB, bowlingTeam: match.teamA, ...i2 },
    ],
    lastSeq,
  };
}

/** Public shape of a match — never leaks simulator internals. */
function publicMatch(match) {
  const sb = scoreboard(match);
  return {
    id: match.id, title: match.title, teamA: match.teamA, teamB: match.teamB,
    format: match.format, venue: match.venue, status: match.status,
    currentInnings: match.currentInnings, toss: match.toss,
    battingTeam: sb.battingTeam, bowlingTeam: sb.bowlingTeam,
    score: sb, runs: sb.runs, wickets: sb.wickets, overs: sb.overs,
    runRate: sb.runRate, target: sb.target,
    currentOver: sb.currentOver, nextOver: sb.currentOver,
    ballsCount: match.balls.length, lastSeq,
    inningsSummary: match.inningsSummary, summaries: match.summaries,
    result: match.result, startedAt: match.startedAt,
  };
}

/** Balls strictly after `since`, in seq order — the reconnect replay (M3). */
function ballsSince(match, since) {
  const n = Number(since) || 0;
  return match.balls.filter(b => b.seq > n).sort((a, b) => a.seq - b.seq);
}

/* ---------------- users ---------------- */
function addUser(user) {
  usersById.set(user.id, user);
  usersByEmail.set(user.email.toLowerCase(), user);
  if (db.isConnected()) models.User.updateOne({ _id: user.id }, user, { upsert: true }).catch(() => {});
  return user;
}
function userByEmail(email) { return usersByEmail.get(String(email || '').toLowerCase()) || null; }
function userById(id) { return usersById.get(id) || null; }
function userCount() { return usersById.size; }

/* ---------------- predictions / leaderboard ---------------- */
function leaderboard(match) {
  const agg = new Map();
  const ensure = (userId, name) => {
    if (!agg.has(userId)) agg.set(userId, { userId, name, points: 0, predictions: 0, exact: 0, settled: 0 });
    return agg.get(userId);
  };
  for (const p of match.predictions) {
    const e = ensure(p.userId, p.userName);
    e.predictions += 1;
    if (p.status === 'scored') {
      e.settled += 1;
      e.points += p.points || 0;
      if (p.exact) e.exact += 1;
    }
  }
  return [...agg.values()].sort((a, b) => b.points - a.points || b.exact - a.exact || a.name.localeCompare(b.name));
}

function persistPrediction(p) {
  if (db.isConnected()) models.Prediction.updateOne({ _id: p.id }, p, { upsert: true }).catch(() => {});
}
function persistBall(ball) {
  if (db.isConnected()) models.Ball.updateOne({ seq: ball.seq }, ball, { upsert: true }).catch(() => {});
}
function persistChat(msg) {
  if (db.isConnected()) models.ChatMessage.updateOne({ _id: msg.id }, msg, { upsert: true }).catch(() => {});
}

/**
 * Find where the CURRENT match segment starts in a seq-ordered ball list.
 * The demo loops forever (reset → new match, seq keeps rising), so Mongo may
 * contain balls from several finished matches. A new segment begins at the
 * first legal ball of innings 1 over 0 that follows a finished previous match
 * (previous ball in innings 2, or late innings 1). Illegal deliveries (wide /
 * no-ball) bowled just before that first legal ball belong to the segment too.
 * Pure function — unit-tested in test/restore.test.js.
 */
function segmentStartIndex(balls) {
  if (!balls.length) return 0;
  let start = 0;
  for (let i = 1; i < balls.length; i++) {
    const b = balls[i], prev = balls[i - 1];
    // First ball of a looped new match: innings 1, over 0 (legal or a wide
    // bowled before the first legal delivery), right after a finished match.
    const isMatchStart = b.innings === 1 && b.over === 0;
    const prevEndedMatch = prev.innings === 2 || (prev.innings === 1 && prev.over >= 19);
    if (isMatchStart && prevEndedMatch) start = i;
  }
  return start;
}

/** Delete finished-match rows from Mongo when the demo loops to a fresh match. */
function purgeMatchData(uptoSeq) {
  if (!db.isConnected()) return;
  models.Ball.deleteMany({ matchId: 'demo', seq: { $lte: uptoSeq } }).catch(() => {});
  models.Prediction.deleteMany({ matchId: 'demo' }).catch(() => {});
  models.ChatMessage.deleteMany({ matchId: 'demo' }).catch(() => {});
}

/**
 * Reload persistent state from MongoDB (if connected): users, the current
 * match segment's balls, and that segment's predictions/chat. Also restores
 * the global `lastSeq` so new balls never reuse/overwrite old seq numbers.
 * The simulator then rebuilds its striker state from the restored balls
 * (simulator.rebuildFromBalls called from server boot).
 */
async function loadFromMongo() {
  if (!db.isConnected()) return;
  try {
    const [users, preds, chats, allBalls] = await Promise.all([
      models.User.find().lean(), models.Prediction.find().lean(),
      models.ChatMessage.find().sort({ createdAt: 1 }).lean(),
      models.Ball.find({ matchId: 'demo' }).sort({ seq: 1 }).lean(),
    ]);
    for (const u of users) { usersById.set(u._id, { id: u._id, email: u.email, name: u.name, role: u.role, passwordHash: u.passwordHash }); usersByEmail.set(u.email.toLowerCase(), usersById.get(u._id)); }

    const match = matches.get('demo');
    let segmentStartTime = null;
    if (match && allBalls.length) {
      lastSeq = Math.max(lastSeq, allBalls[allBalls.length - 1].seq);
      const segment = allBalls.slice(segmentStartIndex(allBalls))
        .map(({ _id, __v, ...b }) => ({ ...b, type: 'ball' }));
      // Recompute score snapshots progressively (older rows may lack them).
      const totals = { 1: { runs: 0, wickets: 0, legal: 0 }, 2: { runs: 0, wickets: 0, legal: 0 } };
      for (const b of segment) {
        const t = totals[b.innings] || (totals[b.innings] = { runs: 0, wickets: 0, legal: 0 });
        t.runs += b.totalRuns || 0;
        if (b.wicket) t.wickets += 1;
        if (b.legal) t.legal += 1;
        if (!b.score || b.score.runs == null) {
          b.score = { runs: t.runs, wickets: t.wickets, overs: `${Math.floor(t.legal / 6)}.${t.legal % 6}`, legalBalls: t.legal, runRate: t.legal ? Math.round((t.runs / (t.legal / 6)) * 100) / 100 : 0 };
        }
      }
      match.balls = segment;
      if (segment.length) {
        match.currentInnings = segment[segment.length - 1].innings || 1;
        match.startedAt = segment[0].createdAt || match.startedAt;
        segmentStartTime = segment[0].createdAt || null;
      }
    }
    // Predictions/chat from finished matches must not leak into the live one.
    const inSegment = (row) => !segmentStartTime || !row.createdAt || row.createdAt >= segmentStartTime;
    if (match) {
      match.predictions = preds.filter(inSegment).map(p => ({ id: p._id, userId: p.userId, userName: p.userName, innings: p.innings, over: p.over, bucket: p.bucket, bucketIndex: p.bucketIndex, points: p.points, actualBucket: p.actualBucket, exact: p.exact, status: p.status, createdAt: p.createdAt }));
      match.chat = chats.filter(inSegment).map(c => ({ id: c._id, userId: c.userId, userName: c.userName, userRole: c.userRole, text: c.text, createdAt: c.createdAt }));
    }
    console.log(`[db] Loaded ${users.length} users, ${match ? match.balls.length : 0} balls (current match), ${match ? match.predictions.length : 0} predictions, ${match ? match.chat.length : 0} chat msgs.`);
  } catch (e) { console.warn('[db] load skipped:', e.message); }
}

/** Chat rate limit: 5 messages per rolling 10 seconds per user (M5). */
function chatRateLimited(userId, now = Date.now()) {
  const list = (chatRate.get(userId) || []).filter(t => now - t < 10000);
  if (list.length >= 5) { chatRate.set(userId, list); return true; }
  list.push(now);
  chatRate.set(userId, list);
  return false;
}

module.exports = {
  matches, usersById, usersByEmail, nextSeq, get lastSeq() { return lastSeq; },
  createMatch, getMatch, allMatches, scoreboard, publicMatch, ballsSince,
  addUser, userByEmail, userById, userCount,
  leaderboard, persistPrediction, persistBall, persistChat, loadFromMongo, chatRateLimited,
  segmentStartIndex, purgeMatchData,
  TEAMS: { India: INDIA, Australia: AUSTRALIA },
};
