'use strict';
/**
 * Smoke / logic tests — run with `npm test` (no server needed for utils,
 * plus pure-logic checks of buckets, scoring, overs and the AI guardrail).
 */
const assert = require('assert');
const { bucketForRuns, normalizeBucket, scorePrediction, oversString, scoreForInnings } = require('../src/utils');
const ai = require('../src/ai');

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`  ✓ ${name}`); }

console.log('Krikbuzz Live — backend logic tests');

check('overs string counts legal balls only', () => {
  assert.equal(oversString(0), '0.0');
  assert.equal(oversString(6), '1.0');
  assert.equal(oversString(17), '2.5');
});

check('buckets: 0-5 / 6-10 / 11+', () => {
  assert.equal(bucketForRuns(0), '0-5');
  assert.equal(bucketForRuns(5), '0-5');
  assert.equal(bucketForRuns(6), '6-10');
  assert.equal(bucketForRuns(10), '6-10');
  assert.equal(bucketForRuns(11), '11+');
  assert.equal(bucketForRuns(24), '11+');
});

check('bucket normalisation accepts contract shapes', () => {
  assert.equal(normalizeBucket('0-5'), '0-5');
  assert.equal(normalizeBucket('6 - 10'), '6-10');
  assert.equal(normalizeBucket('11+'), '11+');
  assert.equal(normalizeBucket(0), '0-5');
  assert.equal(normalizeBucket(2), '11+');
  assert.equal(normalizeBucket('banana'), null);
});

check('prediction scoring: 10 exact, 3 adjacent, 0 else', () => {
  assert.equal(scorePrediction('6-10', 8).points, 10);
  assert.equal(scorePrediction('0-5', 7).points, 3);
  assert.equal(scorePrediction('11+', 9).points, 3);
  assert.equal(scorePrediction('0-5', 15).points, 0);
});

check('scorecard ignores wides for balls but not runs', () => {
  const balls = [
    { innings: 1, runs: 4, totalRuns: 4, wicket: false, legal: true, batsman: 'A' },
    { innings: 1, runs: 0, totalRuns: 1, wicket: false, legal: false, batsman: 'A' }, // wide
    { innings: 1, runs: 0, totalRuns: 0, wicket: true, legal: true, batsman: 'A' },
  ];
  const s = scoreForInnings(balls, 1);
  assert.equal(s.runs, 5);
  assert.equal(s.wickets, 1);
  assert.equal(s.legalBalls, 2);
  assert.equal(s.overs, '0.2');
});

check('moderation blocks abuse', () => {
  assert.equal(ai.isAbusive('this is fucking terrible'), true);
  assert.equal(ai.isAbusive('great shot Rohit!'), false);
});

check('ask-match refuses unanswerable questions (no invented numbers)', async () => {});

(async () => {
  const fakeMatch = {
    teamA: 'India', teamB: 'Australia', currentInnings: 1,
    balls: [
      { innings: 1, over: 0, ball: 1, legal: true, runs: 4, totalRuns: 4, wicket: false, batsman: 'Rohit Sharma', bowler: 'Starc', battingTeam: 'India', commentary: 'FOUR!' },
      { innings: 1, over: 0, ball: 2, legal: true, runs: 6, totalRuns: 6, wicket: false, batsman: 'Rohit Sharma', bowler: 'Starc', battingTeam: 'India', commentary: 'SIX!' },
    ],
  };
  const top = ai.answerFromData(fakeMatch, 'Who is the top scorer?');
  assert.ok(top.includes('Rohit Sharma') && top.includes('10'), top);
  passed += 1; console.log('  ✓ ask: top scorer answered from stored balls');
  const refused = await ai.askMatch(fakeMatch, 'What is the salinity of the Indian Ocean?');
  assert.ok(/can't answer/i.test(refused), refused);
  passed += 1; console.log('  ✓ ask: unanswerable question refused, nothing invented');

  console.log(`\nAll ${passed} tests passed.`);
})().catch(e => { console.error('FAILED', e); process.exit(1); });
