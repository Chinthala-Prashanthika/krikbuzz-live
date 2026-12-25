'use strict';
/**
 * Pure helpers shared by simulator / routes / AI.
 * Keeping them pure makes unit testing easy (test/smoke.test.js).
 */

function oversString(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function runRate(runs, legalBalls) {
  if (!legalBalls) return 0;
  return Math.round((runs / (legalBalls / 6)) * 100) / 100;
}

/** Canonical buckets used everywhere: "0-5" | "6-10" | "11+" */
const BUCKETS = ['0-5', '6-10', '11+'];

function bucketForRuns(runs) {
  if (runs <= 5) return BUCKETS[0];
  if (runs <= 10) return BUCKETS[1];
  return BUCKETS[2];
}

/**
 * Accept the many shapes a client might send and normalise them:
 *  "0-5" | "6 - 10" | "11+" | "11plus" -> canonical string
 *  0 | 1 | 2                          -> index into BUCKETS
 * Returns null for anything unrecognised (routes turn that into 400).
 */
function normalizeBucket(input) {
  if (typeof input === 'number' && Number.isInteger(input) && input >= 0 && input <= 2) {
    return BUCKETS[input];
  }
  if (typeof input !== 'string') return null;
  const s = input.trim().toLowerCase().replace(/\s+/g, '');
  if (s === '0-5' || s === '0to5' || s === 'low') return '0-5';
  if (s === '6-10' || s === '6to10' || s === 'mid' || s === 'medium') return '6-10';
  if (s === '11+' || s === '11plus' || s === '11' || s === 'high') return '11+';
  return null;
}

/**
 * Prediction scoring (M4): 10 for the exact bucket, 3 for an adjacent one.
 * "Adjacent" = bucket index differs by exactly 1.
 */
function scorePrediction(predictedBucket, actualRuns) {
  const actual = bucketForRuns(actualRuns);
  const diff = Math.abs(BUCKETS.indexOf(predictedBucket) - BUCKETS.indexOf(actual));
  if (diff === 0) return { points: 10, actualBucket: actual, exact: true };
  if (diff === 1) return { points: 3, actualBucket: actual, exact: false };
  return { points: 0, actualBucket: actual, exact: false };
}

/**
 * Score for one innings derived ONLY from stored balls (M2).
 * Overs count legal balls only; wides/no-balls add runs but not a ball.
 */
function scoreForInnings(balls, innings) {
  let runs = 0, wickets = 0, legalBalls = 0;
  for (const b of balls) {
    if (b.innings !== innings) continue;
    runs += b.totalRuns;
    if (b.wicket) wickets += 1;
    if (b.legal) legalBalls += 1;
  }
  return {
    innings, runs, wickets, legalBalls,
    overs: oversString(legalBalls),
    runRate: runRate(runs, legalBalls),
  };
}

/** Aggregate batting stats from balls — the single source for "top scorer" etc. */
function battingStats(balls, innings) {
  const map = new Map();
  for (const b of balls) {
    if (innings != null && b.innings !== innings) continue;
    if (!map.has(b.batsman)) map.set(b.batsman, { name: b.batsman, team: b.battingTeam, runs: 0, balls: 0, fours: 0, sixes: 0, out: false });
    const s = map.get(b.batsman);
    s.runs += b.runs;
    if (b.legal) s.balls += 1;
    if (b.runs === 4) s.fours += 1;
    if (b.runs === 6) s.sixes += 1;
    if (b.wicket && b.batsman) s.out = true;
  }
  return [...map.values()].sort((a, b2) => b2.runs - a.runs);
}

let counter = 0;
function uid(prefix) {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

module.exports = { oversString, runRate, BUCKETS, bucketForRuns, normalizeBucket, scorePrediction, scoreForInnings, battingStats, uid };
