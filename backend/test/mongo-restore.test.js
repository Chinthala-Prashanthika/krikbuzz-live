'use strict';
/**
 * B1 integration test: real MongoDB (throwaway in-memory instance) +
 * real server subprocess. Proves the restart cycle:
 *   signup → predict → chat → bowl balls → KILL server → restart server
 *   → login still works, balls/prediction/chat restored, seq continues
 *     without overwriting.
 * Run manually:  node test/mongo-restore.test.js   (downloads a mongod binary on first run)
 * The same flow works against MongoDB Atlas by setting MONGODB_URI in backend/.env.
 */
const assert = require('assert');
const { spawn } = require('child_process');
const path = require('path');

const PORT = 5107;
const BASE = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let passed = 0;
const ok = (name) => { passed += 1; console.log(`  ✓ ${name}`); };

async function call(method, p, body, token) {
  const res = await fetch(BASE + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

function startServer(uri) {
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), MONGODB_URI: uri, JWT_SECRET: 'test-secret', BALL_INTERVAL_MS: '60000' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', d => process.stdout.write(`  [server] ${d}`));
  child.stderr.on('data', d => process.stderr.write(`  [server-err] ${d}`));
  return child;
}

async function waitHealth(label) {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error(`Server did not come up (${label})`);
}

(async () => {
  const { MongoMemoryServer } = require('mongodb-memory-server');
  console.log('Starting throwaway MongoDB…');
  const mongo = await MongoMemoryServer.create();
  const uri = mongo.getUri('krikbuzz');
  let child = null;
  try {
    console.log('Boot 1…');
    child = startServer(uri);
    await waitHealth('boot1');

    const suffix = Date.now();
    const admin = await call('POST', '/api/auth/signup', { email: `a${suffix}@mongo.test`, password: 'admin123', name: 'Mongo Admin' });
    assert.equal(admin.json.user.role, 'admin');
    const fan = await call('POST', '/api/auth/signup', { email: `f${suffix}@mongo.test`, password: 'fan12345', name: 'Mongo Fan' });
    ok('users created (admin + fan)');

    await sleep(1600); // first auto ball (800ms timer) → over 0 started
    let r = await call('POST', '/api/matches/demo/simulate', { count: 3 }, admin.json.token);
    assert.equal(r.status, 200);
    const ballsBefore = (await call('GET', '/api/matches/demo/balls?since=0')).json.balls;
    assert.ok(ballsBefore.length >= 4, `expected >=4 balls, got ${ballsBefore.length}`);
    const maxSeqBefore = Math.max(...ballsBefore.map(b => b.seq));
    ok(`bowled ${ballsBefore.length} balls, max seq ${maxSeqBefore}`);

    r = await call('POST', '/api/matches/demo/predictions', { innings: 1, over: 1, bucket: '6-10' }, fan.json.token);
    assert.equal(r.status, 201, JSON.stringify(r.json));
    r = await call('POST', '/api/matches/demo/chat', { text: 'persistence check' }, fan.json.token);
    assert.equal(r.status, 201);
    ok('prediction + chat stored');

    console.log('Killing server (simulating restart)…');
    child.kill('SIGKILL');
    await sleep(800);

    console.log('Boot 2 (same MongoDB)…');
    child = startServer(uri);
    await waitHealth('boot2');

    r = await call('POST', '/api/auth/login', { email: `f${suffix}@mongo.test`, password: 'fan12345' });
    assert.equal(r.status, 200, 'user must survive restart via MongoDB');
    ok('fan login works after restart (users restored from MongoDB)');

    const ballsAfter = (await call('GET', '/api/matches/demo/balls?since=0')).json.balls;
    assert.ok(ballsAfter.length >= ballsBefore.length, `balls restored: ${ballsAfter.length} vs ${ballsBefore.length}`);
    const seqs = ballsAfter.map(b => b.seq);
    assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b));
    ok(`balls restored after restart (${ballsAfter.length}), seqs ascending`);

    const mine = (await call('GET', '/api/matches/demo/predictions', null, r.json.token)).json.mine;
    assert.equal(mine.length, 1);
    ok('prediction restored after restart');

    const chats = (await call('GET', '/api/matches/demo/chat')).json.messages;
    assert.ok(chats.some(c => c.text === 'persistence check'));
    ok('chat restored after restart');

    r = await call('POST', '/api/auth/login', { email: `a${suffix}@mongo.test`, password: 'admin123' });
    const sim = await call('POST', '/api/matches/demo/simulate', { count: 1 }, r.json.token);
    const newBalls = sim.json.balls;
    assert.ok(newBalls[0].seq > maxSeqBefore, `seq must continue past ${maxSeqBefore}, got ${newBalls[0].seq}`);
    ok(`seq continues after restart (${maxSeqBefore} → ${newBalls[0].seq}), no overwrite`);

    console.log(`\nMongoDB restore integration test: all ${passed} checks passed.`);
  } finally {
    if (child) child.kill('SIGKILL');
    await mongo.stop();
  }
  process.exit(0);
})().catch(e => { console.error('\nMONGO RESTORE TEST FAILED:', e.message); process.exit(1); });
