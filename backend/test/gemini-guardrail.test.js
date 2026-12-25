'use strict';
/**
 * B4 regression tests: Gemini paths in ai.js, exercised with a mocked fetch
 * (no real API key needed). Verifies the anti-hallucination contract:
 *  - commentary enrichment passes through short one-liners, never blocks/fails
 *  - chat moderation honours a Gemini BLOCK verdict
 *  - Ask-the-match REJECTS a Gemini answer containing an invented number,
 *    and ACCEPTS one whose numbers all exist in the stored ball data
 */
process.env.GEMINI_API_KEY = 'test-key-not-real';
const assert = require('assert');
const ai = require('../src/ai');

let passed = 0;
const ok = (name) => { passed += 1; console.log(`  ✓ ${name}`); };

let nextAnswer = '';
let fetchCalls = 0;
global.fetch = async () => {
  fetchCalls += 1;
  return {
    ok: true,
    json: async () => ({ candidates: [{ content: { parts: [{ text: nextAnswer }] } }] }),
  };
};

const fakeMatch = {
  teamA: 'India', teamB: 'Australia', currentInnings: 1,
  balls: [
    { innings: 1, over: 0, ball: 1, legal: true, runs: 4, totalRuns: 4, wicket: false, batsman: 'Rohit Sharma', bowler: 'Starc', battingTeam: 'India', score: { runs: 4, wickets: 0, overs: '0.1', runRate: 24 }, commentary: 'FOUR!' },
    { innings: 1, over: 0, ball: 2, legal: true, runs: 6, totalRuns: 6, wicket: false, batsman: 'Rohit Sharma', bowler: 'Starc', battingTeam: 'India', score: { runs: 10, wickets: 0, overs: '0.2', runRate: 30 }, commentary: 'SIX!' },
  ],
};

(async () => {
  console.log('B4 — Gemini guardrail tests (mocked API)');

  // Commentary enrichment: good one-liner passes through.
  nextAnswer = 'FOUR! Rohit Sharma ramps Starc away to the rope.';
  const polished = await ai.enrichCommentary({ batsman: 'Rohit Sharma', bowler: 'Starc', runs: 4, extra: null, wicket: false, score: { runs: 4, wickets: 0, overs: '0.1', runRate: 24 }, battingTeam: 'India' });
  assert.equal(polished, 'FOUR! Rohit Sharma ramps Starc away to the rope.');
  ok('commentary polish returns a clean one-liner');

  // Commentary enrichment: empty/garbage model output → null (template stays).
  nextAnswer = '';
  const none = await ai.enrichCommentary({ batsman: 'Rohit Sharma', bowler: 'Starc', runs: 4, extra: null, wicket: false, score: {}, battingTeam: 'India' });
  assert.equal(none, null);
  ok('commentary polish falls back to template on empty output');

  // Moderation: Gemini BLOCK verdict blocks an otherwise-clean-looking message.
  nextAnswer = 'BLOCK';
  const blocked = await ai.moderateChat('your team is an embarrassment, hopeless');
  assert.equal(blocked.ok, false);
  ok('Gemini BLOCK verdict → message blocked (422 path)');

  nextAnswer = 'ALLOW';
  const allowed = await ai.moderateChat('great over from Bumrah!');
  assert.equal(allowed.ok, true);
  ok('Gemini ALLOW verdict → message passes');

  // Ask guardrail: invented number (99) is NOT in the data → refusal.
  nextAnswer = 'The Indian openers scored 99 runs together in a hurry.';
  const refused = await ai.askMatch(fakeMatch, 'How did the Indian openers do?');
  assert.ok(/can't answer/i.test(refused), refused);
  ok('ask: invented number (99) rejected → honest refusal');

  // Ask guardrail: number that EXISTS in data (Rohit 10 runs) is accepted.
  nextAnswer = 'Rohit Sharma scored 10 runs off his first 2 balls.';
  const accepted = await ai.askMatch(fakeMatch, 'How did the Indian openers do?');
  assert.ok(!/can't answer/i.test(accepted), accepted);
  assert.ok(accepted.includes('10'));
  ok('ask: grounded number (10) accepted from Gemini');

  console.log(`\nAll ${passed} Gemini guardrail tests passed (mocked fetch called ${fetchCalls}x).`);
})().catch(e => { console.error('GEMINI GUARDRAIL TEST FAILED:', e); process.exit(1); });
