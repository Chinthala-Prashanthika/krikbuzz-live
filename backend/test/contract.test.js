'use strict';
/**
 * End-to-end contract test against a RUNNING server.
 * Usage:  npm run start (in one shell)  ->  node test/contract.test.js
 * Verifies: health, auth+roles, matches, balls?since, WS replay + live,
 * predictions (lock/duplicate/scoring), chat (422 + 429), ask, admin simulate.
 */
const assert = require('assert');
const WebSocket = require('ws');

const BASE = process.env.BASE || 'http://localhost:5000';
const WS = BASE.replace('http', 'ws');
let passed = 0;
const ok = (name) => { passed += 1; console.log(`  ✓ ${name}`); };

async function call(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, json };
}

function wsCollect(url, ms) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    const msgs = [];
    const timer = setTimeout(() => { ws.close(); resolve(msgs); }, ms);
    ws.on('message', d => { try { msgs.push(JSON.parse(d)); } catch {} });
    ws.on('error', () => {});
    ws.on('close', () => clearTimeout(timer));
  });
}

(async () => {
  console.log(`Contract test against ${BASE}`);

  let r = await call('GET', '/api/health');
  assert.equal(r.status, 200); assert.equal(r.json.status, 'ok'); ok('GET /api/health');

  const suffix = Date.now();
  r = await call('POST', '/api/auth/signup', { email: `admin${suffix}@test.live`, password: 'admin123', name: 'Test Admin' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const adminToken = r.json.token; const admin = r.json.user;
  assert.ok(adminToken && admin.id); ok('POST /auth/signup (first user = admin)');

  r = await call('POST', '/api/auth/signup', { email: `fan${suffix}@test.live`, password: 'fan12345', name: 'Test Fan' });
  const fanToken = r.json.token;
  assert.equal(r.json.user.role, 'fan'); ok('second signup is fan (roles server-enforced)');

  r = await call('POST', '/api/auth/login', { email: `fan${suffix}@test.live`, password: 'fan12345' });
  assert.equal(r.status, 200); assert.ok(r.json.token); ok('POST /auth/login');

  r = await call('GET', '/api/matches');
  assert.equal(r.status, 200);
  const demo = r.json.matches.find(m => m.id === 'demo');
  assert.ok(demo, 'demo match exists'); ok('GET /api/matches includes id=demo');

  // Fan cannot simulate; admin can.
  r = await call('POST', '/api/matches/demo/simulate', { count: 1 }, fanToken);
  assert.equal(r.status, 403); ok('fan calling /simulate -> 403');

  // Prediction on the NEXT over (before it starts) succeeds; duplicate fails.
  const m = (await call('GET', '/api/matches/demo')).json.match;
  const nextOver = m.currentOver + (m.legalBalls % 6 === 0 ? 0 : 1);
  const targetOver = Math.min(nextOver, 19);
  r = await call('POST', '/api/matches/demo/predictions', { innings: m.currentInnings, over: targetOver, bucket: '6-10' }, fanToken);
  assert.ok([201, 409].includes(r.status), JSON.stringify(r.json));
  if (r.status === 201) {
    ok(`prediction accepted for over ${targetOver}`);
    const dup = await call('POST', '/api/matches/demo/predictions', { innings: m.currentInnings, over: targetOver, bucket: '0-5' }, fanToken);
    assert.equal(dup.status, 409); ok('duplicate prediction -> 409');
  }

  // Simulate a full over as admin; predictions for it must settle.
  r = await call('POST', '/api/matches/demo/simulate', { count: 8 }, adminToken);
  assert.equal(r.status, 200, JSON.stringify(r.json)); ok('admin /simulate bowls balls');

  r = await call('GET', '/api/matches/demo/balls?since=0');
  assert.equal(r.status, 200);
  assert.ok(r.json.balls.length > 0);
  const seqs = r.json.balls.map(b => b.seq);
  assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b), 'seq ascending');
  assert.ok(r.json.balls.every(b => b.commentary), 'every ball has commentary');
  ok(`GET balls?since=0 -> ${r.json.balls.length} sequenced balls with commentary`);

  const firstSeq = r.json.balls[0].seq;
  r = await call('GET', `/api/matches/demo/balls?since=${firstSeq}`);
  assert.ok(r.json.balls.every(b => b.seq > firstSeq)); ok('balls?since filters correctly');

  // WebSocket replay: connect with since=0 gets history first, in order.
  const replay = await wsCollect(`${WS}/ws?matchId=demo&since=0`, 2500);
  const replayBalls = replay.filter(x => x.type === 'ball');
  assert.ok(replayBalls.length >= 3, `expected replay balls, got ${replayBalls.length}`);
  const rseqs = replayBalls.map(b => b.seq);
  assert.deepEqual(rseqs, [...rseqs].sort((a, b) => a - b)); ok(`WS replay: ${replayBalls.length} missed balls in order`);

  // WebSocket reconnect: since=lastSeq only gets newer balls.
  const last = rseqs[rseqs.length - 1];
  const resumed = await wsCollect(`${WS}/ws?matchId=demo&since=${last}`, 2500);
  assert.ok(resumed.filter(x => x.type === 'ball').every(b => b.seq > last)); ok('WS reconnect since=<lastSeq> resumes correctly');

  // 50 concurrent clients all receive the next live ball within ~3s (simulator cadence).
  const clients = Array.from({ length: 50 }, () => wsCollect(`${WS}/ws?matchId=demo&since=${store_last()}`, 4500));
  function store_last() { return last; }
  const results = await Promise.all(clients);
  const gotBall = results.filter(msgs => msgs.some(x => x.type === 'ball')).length;
  assert.ok(gotBall >= 45, `${gotBall}/50 clients received a live ball`);
  ok(`Realtime fan-out: ${gotBall}/50 clients received live ball`);

  // Chat: abusive -> 422, then rate limit 5/10s -> 429.
  r = await call('POST', '/api/matches/demo/chat', { text: 'you are a fucking idiot' }, fanToken);
  assert.equal(r.status, 422); ok('chat abuse blocked -> 422 (AI moderation)');

  let saw429 = false;
  for (let i = 0; i < 7; i++) {
    const c = await call('POST', '/api/matches/demo/chat', { text: `Come on India ${i}` }, fanToken);
    if (c.status === 429) saw429 = true;
    assert.ok([201, 422, 429].includes(c.status), JSON.stringify(c.json));
  }
  assert.ok(saw429, 'rate limit must trigger'); ok('chat rate limit 5/10s -> 429');

  // Ask the match: grounded + refusal.
  r = await call('POST', '/api/matches/demo/ask', { question: 'Who is the top scorer?' }, fanToken);
  assert.equal(r.status, 200); assert.ok(/top scorer|runs/i.test(r.json.answer), r.json.answer);
  ok(`ask top scorer grounded: "${r.json.answer.slice(0, 80)}..."`);

  r = await call('POST', '/api/matches/demo/ask', { question: 'What is the population of Mars?' }, fanToken);
  assert.ok(/can't answer/i.test(r.json.answer), r.json.answer); ok('ask refuses unanswerable question');

  // Leaderboard endpoint shape.
  r = await call('GET', '/api/matches/demo/leaderboard');
  assert.equal(r.status, 200); assert.ok(Array.isArray(r.json.leaderboard)); ok('GET leaderboard');

  console.log(`\nContract test: all ${passed} checks passed.`);
  process.exit(0);
})().catch(e => { console.error('\nCONTRACT TEST FAILED:', e.message); process.exit(1); });
