'use strict';
/**
 * B1 regression tests: MongoDB restore helpers (pure logic, no DB needed).
 *  - store.segmentStartIndex: finds the current match inside a ball history
 *    spanning several looped matches.
 *  - simulator.rebuildFromBalls: reconstructs striker/non-striker/next-batsman
 *    from stored balls, so a restarted server continues the same innings.
 *  - simulator.settleOverPredictions on a partial over (B2): runs-so-far settle.
 */
const assert = require('assert');
const store = require('../src/store');
const simulator = require('../src/simulator');

let passed = 0;
const check = (name, fn) => { fn(); passed += 1; console.log(`  ✓ ${name}`); };
const mkBall = (seq, innings, over, ball, runs, extra = null, wicket = false, batsman = 'Rohit Sharma') => ({
  seq, innings, over, ball, runs, totalRuns: extra === 'wide' ? 1 : runs + (extra === 'no-ball' ? 1 : 0),
  extra, wicket, legal: !extra, batsman, bowler: 'Mitchell Starc', battingTeam: 'India',
  commentary: 'x', createdAt: new Date(Date.now() + seq * 1000).toISOString(),
});

console.log('B1/B2 — restore & partial-over tests');

check('segmentStartIndex: single match starts at 0', () => {
  const balls = [mkBall(1, 1, 0, 1, 4), mkBall(2, 1, 0, 2, 1), mkBall(3, 2, 0, 1, 6, null, false, 'Travis Head')];
  assert.equal(store.segmentStartIndex(balls), 0);
});

check('segmentStartIndex: second looped match found after innings-2 end', () => {
  const balls = [
    mkBall(1, 1, 0, 1, 4), mkBall(2, 1, 19, 6, 1),           // match A innings 1 (abridged)
    mkBall(3, 2, 18, 4, 6, null, false, 'Travis Head'),       // match A innings 2 (chase won)
    mkBall(4, 1, 0, 1, 2), mkBall(5, 1, 0, 2, 0),             // match B begins
  ];
  assert.equal(store.segmentStartIndex(balls), 3);
});

check('segmentStartIndex: wide bowled before first legal ball belongs to new segment', () => {
  const balls = [
    mkBall(10, 2, 19, 6, 1, null, false, 'Travis Head'),
    mkBall(11, 1, 0, 1, 0, 'wide'),                            // wide shows vs upcoming legal ball 1
    mkBall(12, 1, 0, 1, 4),
    mkBall(13, 1, 0, 2, 1),
  ];
  assert.equal(store.segmentStartIndex(balls), 1);
});

check('rebuildFromBalls restores striker, partner, next batsman and stats', () => {
  const match = store.createMatch('restore-test');
  match.balls = [
    mkBall(1, 1, 0, 1, 4),                                            // Rohit 4
    mkBall(2, 1, 0, 2, 1),                                            // Rohit 1 (swap → Gill)
    mkBall(3, 1, 0, 3, 0, null, false, 'Shubman Gill'),              // Gill dot
    mkBall(4, 1, 0, 4, 0, null, true, 'Shubman Gill'),               // Gill out (Kohli in)
    mkBall(5, 1, 0, 5, 6, null, false, 'Virat Kohli'),               // Kohli 6
    mkBall(6, 1, 0, 6, 1, null, false, 'Virat Kohli'),               // Kohli 1 + over-end swap (double swap)
  ];
  simulator.rebuildFromBalls(match);
  assert.equal(match.currentInnings, 1);
  assert.equal(match._sim.striker.name, 'Virat Kohli');
  assert.equal(match._sim.striker.runs, 7);
  assert.equal(match._sim.nonStriker.name, 'Rohit Sharma');
  assert.equal(match._sim.nonStriker.runs, 5);
  assert.equal(match._sim.nextIdx, 3); // Shreyas Iyer is next in
});

check('rebuildFromBalls with no balls sets up a fresh innings', () => {
  const match = store.createMatch('restore-empty');
  match.balls = [];
  simulator.rebuildFromBalls(match);
  assert.equal(match._sim.striker.name, 'Rohit Sharma');
  assert.equal(match._sim.nonStriker.name, 'Shubman Gill');
});

check('B2: partial over settles with runs scored so far', () => {
  const match = store.createMatch('partial-over');
  match.balls = [
    mkBall(1, 1, 5, 1, 4), mkBall(2, 1, 5, 2, 2), mkBall(3, 1, 5, 3, 1), // over 5 partial: 7 runs, innings ends here
  ];
  match.predictions = [
    { id: 'p1', userId: 'u1', userName: 'Fan One', innings: 1, over: 5, bucket: '6-10', bucketIndex: 1, points: null, actualBucket: null, exact: false, status: 'pending', createdAt: new Date().toISOString() },
  ];
  simulator.settleOverPredictions(match, 1, 5);
  assert.equal(match.predictions[0].status, 'scored');
  assert.equal(match.predictions[0].points, 10); // exact bucket 6-10 with 7 runs
});

console.log(`\nAll ${passed} restore tests passed.`);
