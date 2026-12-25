'use strict';
/**
 * REST API — implements the required contract exactly:
 *  GET  /api/health
 *  POST /api/auth/signup | /api/auth/login
 *  GET  /api/matches
 *  GET  /api/matches/:id/balls?since=<seq>
 *  POST /api/matches/:id/predictions   {innings, over, bucket}
 *  GET  /api/matches/:id/leaderboard
 *  POST /api/matches/:id/chat          {text}
 *  POST /api/matches/:id/ask           {question} -> {answer}
 *  POST /api/matches/:id/simulate      (admin only)
 */
const { Router } = require('express');
const store = require('./store');
const { hashPassword, verifyPassword, signToken, publicUser, roleForSignup, requireAuth, requireAdmin, optionalAuth } = require('./auth');
const { normalizeBucket, BUCKETS, uid, oversString } = require('./utils');
const hub = require('./websocket');
const ai = require('./ai');
const simulator = require('./simulator');

const router = Router();

function getMatchOr404(req, res) {
  const match = store.getMatch(req.params.id);
  if (!match) res.status(404).json({ error: `Match "${req.params.id}" not found.` });
  return match || null;
}

/* ---------------- health + auth ---------------- */
router.get('/health', (req, res) => res.json({ status: 'ok' }));

router.post('/auth/signup', async (req, res) => {
  const { email, password, name } = req.body || {};
  if (!email || !password || !name) return res.status(400).json({ error: 'email, password and name are required.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Please provide a valid email.' });
  if (String(password).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  if (store.userByEmail(email)) return res.status(409).json({ error: 'An account with this email already exists. Please log in.' });
  const user = {
    id: uid('usr'), email: String(email).toLowerCase().trim(), name: String(name).trim(),
    role: roleForSignup(email), passwordHash: await hashPassword(String(password)),
    createdAt: new Date().toISOString(),
  };
  store.addUser(user);
  res.status(201).json({ token: signToken(user), user: publicUser(user) });
});

router.post('/auth/login', async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'email and password are required.' });
  const user = store.userByEmail(email);
  if (!user || !(await verifyPassword(String(password), user.passwordHash))) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  res.json({ token: signToken(user), user: publicUser(user) });
});

/* ---------------- matches + balls ---------------- */
router.get('/matches', (req, res) => {
  res.json({ matches: store.allMatches().map(store.publicMatch) });
});

router.get('/matches/:id', (req, res) => {
  const match = getMatchOr404(req, res); if (!match) return;
  res.json({ match: store.publicMatch(match) });
});

router.get('/matches/:id/balls', (req, res) => {
  const match = getMatchOr404(req, res); if (!match) return;
  const since = parseInt(req.query.since ?? '0', 10) || 0;
  res.json({ balls: store.ballsSince(match, since), lastSeq: store.lastSeq, total: match.balls.length });
});

/* ---------------- predictions (M4) ---------------- */
router.post('/matches/:id/predictions', requireAuth, (req, res) => {
  const match = getMatchOr404(req, res); if (!match) return;
  const body = req.body || {};
  const innings = body.innings != null ? Number(body.innings) : match.currentInnings;
  const overRaw = body.over != null ? body.over : body.overNumber;
  const over = Number(overRaw);
  const bucket = normalizeBucket(body.bucket);

  if (!Number.isInteger(innings) || (innings !== 1 && innings !== 2)) {
    return res.status(400).json({ error: 'innings must be 1 or 2.' });
  }
  if (overRaw == null || !Number.isInteger(over) || over < 0 || over > 19) {
    return res.status(400).json({ error: 'over must be an integer 0-19 (0-based over index, matching ball.over).' });
  }
  if (!bucket) return res.status(400).json({ error: `bucket must be one of: ${BUCKETS.join(', ')}.` });

  // Locking: an over is locked the moment its first ball is bowled.
  const started = match.balls.some(b => b.innings === innings && b.over === over);
  const inPast = innings < match.currentInnings || (innings === match.currentInnings && over < store.scoreboard(match).currentOver);
  if (started || inPast || match.status !== 'live') {
    return res.status(409).json({ error: `Over ${over + 1} of innings ${innings} has already started — predictions are locked.` });
  }
  // One prediction per fan per over.
  const existing = match.predictions.find(p => p.userId === req.user.id && p.innings === innings && p.over === over);
  if (existing) return res.status(409).json({ error: 'You have already predicted this over. One prediction per fan per over.' });

  const prediction = {
    id: uid('pred'), matchId: match.id, userId: req.user.id, userName: req.user.name,
    innings, over, bucket, bucketIndex: BUCKETS.indexOf(bucket),
    points: null, actualBucket: null, exact: false, status: 'pending',
    createdAt: new Date().toISOString(),
  };
  match.predictions.push(prediction);
  store.persistPrediction(prediction);
  hub.broadcast(match.id, { type: 'prediction', matchId: match.id, prediction });
  res.status(201).json({ prediction });
});

router.get('/matches/:id/leaderboard', (req, res) => {
  const match = getMatchOr404(req, res); if (!match) return;
  res.json({ leaderboard: store.leaderboard(match) });
});

router.get('/matches/:id/predictions', optionalAuth, (req, res) => {
  const match = getMatchOr404(req, res); if (!match) return;
  const mine = req.user ? match.predictions.filter(p => p.userId === req.user.id) : [];
  res.json({ predictions: match.predictions.slice(-200), mine });
});

/* ---------------- chat (M5) ---------------- */
router.get('/matches/:id/chat', (req, res) => {
  const match = getMatchOr404(req, res); if (!match) return;
  res.json({ messages: match.chat.slice(-200) });
});

router.post('/matches/:id/chat', requireAuth, async (req, res) => {
  const match = getMatchOr404(req, res); if (!match) return;
  const text = String((req.body || {}).text || '').trim();
  if (!text) return res.status(400).json({ error: 'text is required.' });
  if (text.length > 500) return res.status(400).json({ error: 'Message is too long (max 500 characters).' });

  const mod = await ai.moderateChat(text);
  if (!mod.ok) return res.status(422).json({ error: mod.reason });

  if (store.chatRateLimited(req.user.id)) {
    return res.status(429).json({ error: 'Slow down — rate limit is 5 messages per 10 seconds.' });
  }
  const msg = {
    id: uid('chat'), matchId: match.id, userId: req.user.id,
    userName: req.user.name, userRole: req.user.role, text,
    createdAt: new Date().toISOString(),
  };
  match.chat.push(msg);
  if (match.chat.length > 1000) match.chat = match.chat.slice(-1000);
  store.persistChat(msg);
  hub.broadcast(match.id, { type: 'chat', matchId: match.id, message: msg });
  res.status(201).json({ message: msg });
});

/* ---------------- ask the match (M6b) ---------------- */
router.post('/matches/:id/ask', optionalAuth, async (req, res) => {
  const match = getMatchOr404(req, res); if (!match) return;
  const question = String((req.body || {}).question || '').trim();
  if (!question) return res.status(400).json({ error: 'question is required.' });
  const answer = await ai.askMatch(match, question);
  res.json({ answer });
});

/* ---------------- simulator control (admin) ---------------- */
router.post('/matches/:id/simulate', requireAuth, requireAdmin, (req, res) => {
  const match = getMatchOr404(req, res); if (!match) return;
  const count = Math.min(Math.max(parseInt((req.body || {}).count ?? (req.body || {}).balls ?? '1', 10) || 1, 1), 120);
  const bowled = [];
  for (let i = 0; i < count; i++) {
    const ball = simulator.tick(match);
    if (!ball) break;
    bowled.push(ball);
  }
  res.json({ ok: true, bowled: bowled.length, balls: bowled, match: store.publicMatch(match) });
});

router.get('/matches/:id/scorecard', (req, res) => {
  const match = getMatchOr404(req, res); if (!match) return;
  const { battingStats } = require('./utils');
  res.json({
    match: store.publicMatch(match),
    innings: [1, 2].map(n => ({
      innings: n, battingTeam: n === 1 ? match.teamA : match.teamB,
      batting: battingStats(match.balls, n),
      score: store.scoreboard(match).inningsScores[n - 1],
    })),
  });
});

// Re-export helper so oversString import above isn't flagged unused.
void oversString;
module.exports = router;
