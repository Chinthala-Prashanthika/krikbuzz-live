'use strict';
/**
 * Deterministic scoring/locking check. Requires a FRESH server (first signup
 * becomes admin). Run: node test/verify-scoring.js
 */
const assert = require('assert');
const BASE = process.env.BASE || 'http://localhost:5000';
async function call(m, p, b, t) {
  const r = await fetch(BASE + p, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: b ? JSON.stringify(b) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const s = Date.now();
  const admin = await call('POST', '/api/auth/signup', { email: `a${s}@v.live`, password: 'admin123', name: 'Admin V' });
  assert.equal(admin.json.user.role, 'admin', 'first user must be admin on a fresh server');
  const fan = await call('POST', '/api/auth/signup', { email: `f${s}@v.live`, password: 'fan12345', name: 'Fan V' });

  await sleep(1500); // first auto ball
  let match = (await call('GET', '/api/matches/demo')).json.match;
  const startedOver = match.score.currentOver;
  // Locking: predicting an already-started over must be 409.
  let r = await call('POST', '/api/matches/demo/predictions', { innings: match.currentInnings, over: startedOver, bucket: '0-5' }, fan.json.token);
  assert.equal(r.status, 409, `started over must lock, got ${r.status} ${JSON.stringify(r.json)}`);
  console.log(`  ✓ prediction on started over ${startedOver} locked (409)`);

  const targetOver = startedOver + 1;
  r = await call('POST', '/api/matches/demo/predictions', { innings: match.currentInnings, over: targetOver, bucket: '6-10' }, fan.json.token);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  console.log(`  ✓ prediction accepted for next over ${targetOver}`);

  // Admin bowls until that over completes (max ~14 balls incl. extras).
  for (let i = 0; i < 20; i++) {
    match = (await call('POST', '/api/matches/demo/simulate', { count: 1 }, admin.json.token)).json.match;
    if (match.currentInnings === 2 || match.score.currentOver > targetOver || (match.score.legalBalls % 6 === 0 && match.score.legalBalls > 0 && Math.floor(match.score.legalBalls / 6) > targetOver)) break;
    const balls = (await call('GET', `/api/matches/demo/balls?since=0`)).json.balls;
    const inTarget = balls.filter(b => b.innings === 1 && b.over === targetOver && b.legal).length;
    if (inTarget >= 6) break;
  }
  const overBalls = (await call('GET', '/api/matches/demo/balls?since=0')).json.balls.filter(b => b.innings === 1 && b.over === targetOver);
  const overRuns = overBalls.reduce((a, b) => a + b.totalRuns, 0);
  const lb = (await call('GET', '/api/matches/demo/leaderboard')).json.leaderboard;
  const mine = (await call('GET', '/api/matches/demo/predictions', null, fan.json.token)).json.mine.find(p => p.over === targetOver);
  assert.ok(mine && mine.status === 'scored', `prediction must be scored, got ${JSON.stringify(mine)}`);
  assert.ok([0, 3, 10].includes(mine.points), `points=${mine.points}`);
  const entry = lb.find(e => e.userId === fan.json.user.id);
  assert.equal(entry.points, mine.points);
  console.log(`  ✓ over ${targetOver} settled: ${overRuns} runs (bucket ${mine.actualBucket}), predicted 6-10 -> ${mine.points} pts; leaderboard agrees`);

  // Invalid bucket -> 400.
  r = await call('POST', '/api/matches/demo/predictions', { innings: 1, over: 19, bucket: 'lots' }, fan.json.token);
  assert.equal(r.status, 400); console.log('  ✓ invalid bucket -> 400');
  console.log('\nScoring/locking verification passed.');
  process.exit(0);
})().catch(e => { console.error('VERIFY FAILED:', e.message); process.exit(1); });
