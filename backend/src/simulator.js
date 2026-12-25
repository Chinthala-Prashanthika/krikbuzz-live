'use strict';
/**
 * Ball simulator — drives the always-live demo match (id "demo").
 *
 * One delivery every BALL_INTERVAL_MS (default 2000ms, i.e. < 3s contract).
 * State machine per innings: striker/non-striker tracking, strike rotation
 * on odd runs and at over change, new batsman after a wicket, innings ends
 * at 20 overs / 10 wickets / successful chase, then innings 2, then a fresh
 * match loops forever (seq keeps increasing across resets so reconnecting
 * clients never see seq go backwards).
 *
 * Ordering guarantee (M6a): the template commentary (pure function of the
 * ball) is attached before broadcast; optional Gemini enrichment happens
 * afterwards and is pushed as a separate {type:'commentary'} message.
 */
const store = require('./store');
const hub = require('./websocket');
const ai = require('./ai');
const { oversString, scorePrediction, bucketForRuns, battingStats } = require('./utils');

const MAX_OVERS = 20;
const BALL_MS = Number(process.env.BALL_INTERVAL_MS) || 2000;

function bowlingAttack(team) {
  // Recognisable pace/spin options near the bottom of each XI.
  return team === 'India' ? ['Jasprit Bumrah', 'Mohammed Siraj', 'Kuldeep Yadav', 'Axar Patel'] : ['Mitchell Starc', 'Josh Hazlewood', 'Pat Cummins', 'Adam Zampa'];
}

function freshSim(match) {
  return {
    strikerIdx: 0, nonStrikerIdx: 1, nextIdx: 2,
    striker: { name: '', runs: 0, balls: 0 }, nonStriker: { name: '', runs: 0, balls: 0 },
    resetTimer: null,
  };
}

function battingXI(match, innings) {
  const team = innings === 1 ? match.teamA : match.teamB;
  return store.TEAMS[team];
}

function setupInnings(match, innings) {
  const sim = match._sim || freshSim(match);
  const xi = battingXI(match, innings);
  sim.strikerIdx = 0; sim.nonStrikerIdx = 1; sim.nextIdx = 2;
  sim.striker = { name: xi[0], runs: 0, balls: 0 };
  sim.nonStriker = { name: xi[1], runs: 0, balls: 0 };
  match._sim = sim;
}

/** Weighted random outcome. Returns {runs, extra, wicket, wicketType}. */
function pickOutcome() {
  const r = Math.random() * 100;
  if (r < 1.2) return { runs: 0, totalRuns: 1, extra: 'wide', wicket: false };
  if (r < 2.2) return { runs: Math.random() < 0.5 ? 1 : 0, batRuns: null, extra: 'no-ball', wicket: false };
  const r2 = Math.random() * 100;
  if (r2 < 3) return { runs: 0, wicket: true, wicketType: pick(['bowled', 'caught', 'lbw', 'caught behind']) };
  if (r2 < 33) return { runs: 0, wicket: false };
  if (r2 < 66) return { runs: 1, wicket: false };
  if (r2 < 82) return { runs: 2, wicket: false };
  if (r2 < 84.5) return { runs: 3, wicket: false };
  if (r2 < 95) return { runs: 4, wicket: false };
  return { runs: 6, wicket: false };
}
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

function currentScore(match) { return store.scoreboard(match); }

/** Settle predictions for a completed over (M4): 10 exact / 3 adjacent. */
function settleOverPredictions(match, innings, over) {
  const overBalls = match.balls.filter(b => b.innings === innings && b.over === over);
  if (!overBalls.length) return;
  const overRuns = overBalls.reduce((a, b) => a + b.totalRuns, 0);
  const actualBucket = bucketForRuns(overRuns);
  let settled = 0;
  for (const p of match.predictions) {
    if (p.innings === innings && p.over === over && p.status === 'pending') {
      const s = scorePrediction(p.bucket, overRuns);
      p.points = s.points; p.actualBucket = s.actualBucket; p.exact = s.exact; p.status = 'scored';
      settled += 1;
      store.persistPrediction(p);
    }
  }
  if (settled) {
    hub.broadcast(match.id, {
      type: 'prediction_scored', matchId: match.id, innings, over, overRuns, actualBucket,
      message: `Over ${over + 1}: ${overRuns} runs — winning bucket "${actualBucket}".`,
      leaderboard: store.leaderboard(match).slice(0, 10),
    });
  }
}

function onInningsEnd(match, innings) {
  const summary = ai.inningsSummary(match, innings);
  match.inningsSummary = summary;
  match.summaries = [...(match.summaries || []), summary];
  hub.broadcast(match.id, { type: 'innings_summary', matchId: match.id, summary });

  if (innings === 1) {
    match.currentInnings = 2;
    setupInnings(match, 2);
    hub.broadcast(match.id, {
      type: 'innings_break', matchId: match.id,
      message: `${summary.battingTeam} finish on ${summary.text}. ${match.teamB} need ${store.scoreboard(match).inningsScores[0].runs + 1} to win.`,
      score: store.scoreboard(match),
    });
  } else {
    match.status = 'completed';
    const i1 = store.scoreboard(match).inningsScores[0];
    const i2 = store.scoreboard(match).inningsScores[1];
    match.result = i2.runs > i1.runs
      ? `${match.teamB} won by ${10 - i2.wickets} wickets`
      : i2.runs < i1.runs ? `${match.teamA} won by ${i1.runs - i2.runs} runs` : 'Match tied';
    hub.broadcast(match.id, { type: 'match_ended', matchId: match.id, result: match.result, summary });
    // Loop forever: start a fresh demo match shortly after full-time.
    match._sim.resetTimer = setTimeout(() => resetDemoMatch(match), 15000);
  }
}

function resetDemoMatch(match) {
  // Mirror the in-memory reset in MongoDB so a restart restores only the live match.
  store.purgeMatchData(store.lastSeq);
  match.balls = []; match.predictions = []; match.chat = [];
  match.currentInnings = 1; match.status = 'live';
  match.inningsSummary = null; match.summaries = []; match.result = null;
  match.startedAt = new Date().toISOString();
  setupInnings(match, 1);
  hub.broadcast(match.id, { type: 'match_reset', matchId: match.id, message: 'A new India vs Australia T20 is under way!', lastSeq: store.lastSeq });
}

/** Bowl one delivery. Returns the ball, or null if the match is completed. */
function tick(match) {
  if (!match || match.status === 'completed') return null;
  const sim = match._sim || freshSim(match);
  match._sim = sim;
  if (!sim.striker.name) setupInnings(match, 1);

  const innings = match.currentInnings;
  const battingTeam = innings === 1 ? match.teamA : match.teamB;
  const bowlingTeam = innings === 1 ? match.teamB : match.teamA;
  const before = store.scoreboard(match);
  const over = Math.floor(before.legalBalls / 6);
  const legalInOver = before.legalBalls % 6;
  const attack = bowlingAttack(bowlingTeam);
  const bowler = attack[over % attack.length];

  const outcome = pickOutcome();
  const isWide = outcome.extra === 'wide';
  const isNoBall = outcome.extra === 'no-ball';
  const legal = !isWide && !isNoBall;
  const batRuns = isWide ? 0 : (outcome.runs || 0);
  const totalRuns = isWide ? 1 : isNoBall ? 1 + batRuns : batRuns;
  const wicket = !!outcome.wicket && !isWide && !isNoBall;

  // Update striker stats (no-ball counts as a ball faced in real cricket).
  sim.striker.runs += batRuns;
  if (!isWide) sim.striker.balls += 1;

  // Display ball in over: an illegal delivery (wide/no-ball) is shown against
  // the upcoming legal ball (e.g. 0.1wd then 0.1) instead of a misleading 0.0.
  const ballNumber = legalInOver + 1;
  const newLegalBalls = before.legalBalls + (legal ? 1 : 0);
  const wicketType = wicket ? outcome.wicketType : null;
  const outBatsman = wicket ? sim.striker.name : null;

  const ball = {
    type: 'ball', seq: store.nextSeq(), matchId: match.id,
    innings, over, ball: ballNumber, legal,
    runs: batRuns, totalRuns, extra: outcome.extra || null,
    wicket, wicketType, outBatsman,
    batsman: sim.striker.name, bowler, battingTeam, bowlingTeam,
    strikerRuns: sim.striker.runs, strikerBalls: sim.striker.balls,
    createdAt: new Date().toISOString(),
  };
  // Score snapshot from the ball log only (runs/wickets/legal balls).
  match.balls.push(ball);
  const after = currentScore(match);
  ball.score = { runs: after.runs, wickets: after.wickets, overs: oversString(after.legalBalls), legalBalls: after.legalBalls, runRate: after.runRate };
  ball.commentary = ai.templateCommentary(ball);
  ball.text = ball.commentary;
  store.persistBall(ball);

  // Strike rotation.
  if (!wicket && (batRuns % 2 === 1 || (isWide && false))) {
    [sim.striker, sim.nonStriker] = [sim.nonStriker, sim.striker];
    [sim.strikerIdx, sim.nonStrikerIdx] = [sim.nonStrikerIdx, sim.strikerIdx];
  }
  if (wicket) {
    const xi = battingXI(match, innings);
    if (sim.nextIdx < xi.length && after.wickets < 10) {
      sim.striker = { name: xi[sim.nextIdx], runs: 0, balls: 0 };
      sim.strikerIdx = sim.nextIdx; sim.nextIdx += 1;
    }
  }
  // End of over: swap ends.
  const overComplete = legal && (newLegalBalls % 6 === 0);
  if (overComplete) {
    [sim.striker, sim.nonStriker] = [sim.nonStriker, sim.striker];
    [sim.strikerIdx, sim.nonStrikerIdx] = [sim.nonStrikerIdx, sim.strikerIdx];
    settleOverPredictions(match, innings, over);
  }

  // 1) Broadcast IMMEDIATELY (never blocked by AI).
  hub.broadcast(match.id, ball);
  // 2) Optional Gemini polish afterwards.
  ai.enrichCommentary(ball)
    .then(text => {
      if (text) {
        ball.commentary = text; ball.text = text;
        hub.broadcast(match.id, { type: 'commentary', matchId: match.id, seq: ball.seq, commentary: text });
      }
    })
    .catch(() => {});

  // Innings end conditions.
  const i1Runs = innings === 2 ? store.scoreboard(match).inningsScores[0].runs : null;
  const chased = innings === 2 && after.runs > i1Runs;
  if (after.wickets >= 10 || after.legalBalls >= MAX_OVERS * 6 || chased) {
    // B2 fix: if the innings ends mid-over (successful chase / 10th wicket),
    // still settle that over's predictions using the runs scored in it so
    // far — otherwise they would stay "pending" forever. Completed overs
    // were already settled above at overComplete.
    if (!overComplete) settleOverPredictions(match, innings, over);
    onInningsEnd(match, innings);
  }
  return ball;
}

/**
 * Rebuild simulator state after a restart with MongoDB-restored balls (B1).
 * Replays the current innings' balls through the same strike-rotation rules
 * tick() uses (odd runs swap, wicket → next batsman, over-end swap), so the
 * next ball bowled continues the match exactly where it stopped. If the
 * restored match had already finished, schedules the usual fresh-match loop.
 */
function rebuildFromBalls(match) {
  const balls = match.balls || [];
  if (!balls.length) { setupInnings(match, 1); return; }

  const innings = balls[balls.length - 1].innings || 1;
  match.currentInnings = innings;
  const xi = battingXI(match, innings);
  const sim = freshSim(match);
  let strikerIdx = 0, nonStrikerIdx = 1, nextIdx = 2, legalCount = 0;

  for (const b of balls.filter(x => x.innings === innings)) {
    const idx = xi.indexOf(b.batsman);
    if (idx >= 0) strikerIdx = idx; // trust the stored striker for each ball
    if (b.wicket) {
      if (nextIdx < xi.length) { strikerIdx = nextIdx; nextIdx += 1; }
    } else if (b.runs % 2 === 1) {
      [strikerIdx, nonStrikerIdx] = [nonStrikerIdx, strikerIdx];
    }
    if (b.legal) {
      legalCount += 1;
      if (legalCount % 6 === 0) [strikerIdx, nonStrikerIdx] = [nonStrikerIdx, strikerIdx];
    }
  }

  const stats = Object.fromEntries(battingStats(match.balls, innings).map(s => [s.name, s]));
  const playerState = (i) => ({ name: xi[i], runs: stats[xi[i]]?.runs || 0, balls: stats[xi[i]]?.balls || 0 });
  sim.strikerIdx = strikerIdx; sim.nonStrikerIdx = nonStrikerIdx; sim.nextIdx = nextIdx;
  sim.striker = playerState(strikerIdx);
  sim.nonStriker = playerState(nonStrikerIdx);
  match._sim = sim;

  // Regenerate the first-innings summary if we restored into the chase.
  if (innings === 2 && !(match.summaries && match.summaries.length)) {
    const s1 = ai.inningsSummary(match, 1);
    match.summaries = [s1];
    match.inningsSummary = s1;
  }

  // If the restored innings had already ended, loop to a fresh match shortly.
  const sb = store.scoreboard(match);
  const [s1, s2] = sb.inningsScores;
  const inningsDone = (s) => s.legalBalls >= MAX_OVERS * 6 || s.wickets >= 10;
  const finished = innings === 2 ? (inningsDone(s2) || s2.runs > s1.runs) : inningsDone(s1);
  if (finished) {
    match.status = 'completed';
    if (innings === 2) {
      match.result = s2.runs > s1.runs
        ? `${match.teamB} won by ${10 - s2.wickets} wickets`
        : s2.runs < s1.runs ? `${match.teamA} won by ${s1.runs - s2.runs} runs` : 'Match tied';
    }
    sim.resetTimer = setTimeout(() => resetDemoMatch(match), 15000);
  }
  console.log(`[sim] Restored demo match at innings ${innings}: ${sim.striker.name}* vs ${sim.nonStriker.name}, next batsman #${nextIdx + 1}.`);
}

function startSimulator() {
  const match = store.getMatch('demo');
  if (!match._sim) setupInnings(match, 1);
  const timer = setInterval(() => {
    try { tick(match); } catch (e) { console.error('[sim] tick error', e); }
  }, BALL_MS);
  // First ball quickly so the demo is alive on load.
  setTimeout(() => { try { tick(match); } catch {} }, 800);
  console.log(`[sim] Demo match "demo" ball every ${BALL_MS}ms.`);
  return timer;
}

module.exports = { tick, startSimulator, setupInnings, resetDemoMatch, settleOverPredictions, rebuildFromBalls };
