'use strict';
/**
 * AI layer (M6) — Gemini when GEMINI_API_KEY is set, grounded fallbacks always.
 *
 * Anti-hallucination design, in order of strength:
 *  1. Commentary is generated from a template built ONLY from the ball object
 *     (batsman, bowler, runs, score), so it can never invent a stat.
 *  2. Gemini refinement runs *after* the ball is broadcast, fire-and-forget,
 *     so the live feed is never blocked. Its output must stay one line.
 *  3. "Ask the match" answers deterministic questions from stored balls with
 *     a parser (no model in the loop). For unmatched questions we either call
 *     Gemini with ONLY the match-data context, then *validate* that every
 *     number in its answer appears in the context — otherwise we refuse.
 *     Without a key we refuse outright rather than guess.
 */
const { battingStats, scoreForInnings, oversString } = require('./utils');

const GEMINI_KEY = () => process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = () => process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

async function gemini(prompt, { maxOutputTokens = 120, timeoutMs = 6000 } = {}) {
  const key = GEMINI_KEY();
  if (!key) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL()}:generateContent?key=${key}`,
      {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens, temperature: 0.4 },
        }),
      },
    );
    if (!res.ok) return null;
    const data = await res.json();
    return data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('').trim() || null;
  } catch {
    return null; // AI is best-effort; the app must never fail because AI did.
  } finally { clearTimeout(timer); }
}

/* ---------------- commentary (instant, grounded in the ball) ---------------- */
function templateCommentary(ball) {
  const { batsman, bowler, runs, totalRuns, wicket, extra, outBatsman, score } = ball;
  const scoreLine = `${ball.battingTeam} ${score.runs}/${score.wickets} (${score.overs} ov)`;
  if (extra === 'wide') return `Wide from ${bowler} — ${batsman} lets it go, ${ball.battingTeam} move to ${scoreLine}.`;
  if (extra === 'no-ball') return `No-ball from ${bowler}! Free hit coming up — ${batsman} faces it at ${scoreLine}.`;
  if (wicket) return `OUT! ${bowler} has ${outBatsman || batsman} — ${ball.wicketType || 'dismissed'}. ${scoreLine}.`;
  if (runs === 6) return `SIX! ${batsman} launches ${bowler} over the ropes. ${scoreLine}, run rate ${score.runRate.toFixed(2)}.`;
  if (runs === 4) return `FOUR! ${batsman} finds the boundary off ${bowler}. ${scoreLine}.`;
  if (runs === 0) return `Dot ball — ${bowler} keeps it tight to ${batsman}. ${scoreLine}.`;
  return `${runs} run${runs === 1 ? '' : 's'} for ${batsman} off ${bowler}. ${scoreLine}.`;
}

/**
 * Fire-and-forget Gemini polish. Called AFTER broadcast; result is sent to
 * clients as a {type:'commentary'} update and stored on the ball.
 */
async function enrichCommentary(ball) {
  if (!GEMINI_KEY()) return null;
  const prompt = [
    'Write exactly one short line of live cricket commentary for this delivery.',
    'Use ONLY these facts, invent nothing, add no numbers that are not listed:',
    JSON.stringify({
      batsman: ball.batsman, bowler: ball.bowler, runs: ball.runs,
      extra: ball.extra, wicket: ball.wicket, score: ball.score,
      battingTeam: ball.battingTeam,
    }),
  ].join('\n');
  const text = await gemini(prompt, { maxOutputTokens: 256, timeoutMs: 6000 });
  if (!text) return null;
  const oneLine = text.split('\n')[0].trim();
  return oneLine.length >= 10 && oneLine.length <= 240 ? oneLine : null;
}

/* ---------------- moderation (M5) ---------------- */
const ABUSE_PATTERNS = [
  /\b(kill yourself|kys|die\b.*loser)\b/i,
  /\b(fuck\w*|fck\w*|sh[i1]t\w*|bullshit|bitch\w*|bastard\w*|asshole\w*|motherfucker\w*)\b/i,
  /\b(nigger|nigga|chink|fag(got)?|retard)\b/i,
  /\b(rape|molest|pedophile)\b/i,
  /\b(free money|click here|bit\.ly|tinyurl|whatsapp\.com\/channel)\b/i,
  /(.)\1{7,}/, // long repeated-character spam (also mitigated by rate limit)
];

function isAbusive(text) {
  return ABUSE_PATTERNS.some(re => re.test(text));
}

async function moderateChat(text) {
  if (isAbusive(text)) return { ok: false, reason: 'Message blocked by AI moderation: abusive or spam content is not allowed.' };
  if (GEMINI_KEY()) {
    const verdict = await gemini(
      `Moderate this cricket fan chat message. Reply with exactly ALLOW or BLOCK.\nMessage: ${JSON.stringify(text.slice(0, 300))}`,
      { maxOutputTokens: 128, timeoutMs: 4000 },
    );
    if (verdict && /\bBLOCK\b/i.test(verdict) && !/\bALLOW\b/i.test(verdict)) {
      return { ok: false, reason: 'Message blocked by AI moderation.' };
    }
  }
  return { ok: true };
}

/* ---------------- "Ask the match" (grounded Q&A) ---------------- */
const REFUSAL = "I can't answer that from the match data I have. I can answer questions about the score, top scorer, wickets, run rate, boundaries and recent balls — try \"who is the top scorer?\"";

function answerFromData(match, question) {
  const q = String(question || '').toLowerCase();
  const balls = match.balls;
  const cur = match.currentInnings;
  const score = scoreForInnings(balls, cur);
  const batting = cur === 1 ? match.teamA : match.teamB;
  const stats = battingStats(balls, cur);
  const matchStats = battingStats(balls, null);
  const lastBall = balls[balls.length - 1];

  if (!q.trim()) return REFUSAL;

  if (/top scorer|highest scorer|most runs|leading run|who.*scored the most|best batsman/.test(q)) {
    const scope = /match|overall|both innings/.test(q) ? matchStats : stats;
    if (!scope.length) return 'No batting data yet — no ball has been bowled in this innings.';
    const s = scope[0];
    return `${s.name} (${s.team}) is the top scorer with ${s.runs} runs off ${s.balls} balls${scope === matchStats ? ' in this match' : ' in this innings'}.`;
  }
  if (/top scorer of the (first|second) innings|first innings top/.test(q)) {
    const s = battingStats(balls, 1)[0];
    return s ? `In the first innings, ${s.name} top-scored with ${s.runs} off ${s.balls} balls.` : 'No first-innings batting data yet.';
  }
  if (/most sixes|hit the most six/.test(q)) {
    const s = [...matchStats].sort((a, b) => b.sixes - a.sixes)[0];
    return s && s.sixes > 0 ? `${s.name} has hit the most sixes — ${s.sixes} in this match.` : 'No six has been hit yet in this match.';
  }
  if (/most fours|hit the most fours/.test(q)) {
    const s = [...matchStats].sort((a, b) => b.fours - a.fours)[0];
    return s && s.fours > 0 ? `${s.name} has hit the most fours — ${s.fours} in this match.` : 'No four has been hit yet in this match.';
  }
  if (/how many (wickets|runs|balls|overs)|current score|what.*score|score is|total score/.test(q) && !/left|need|require/.test(q)) {
    return `${batting} are ${score.runs}/${score.wickets} after ${score.overs} overs (run rate ${score.runRate.toFixed(2)}).`;
  }
  if (/run rate/.test(q)) {
    if (cur === 2) {
      const i1 = scoreForInnings(balls, 1);
      const ballsLeft = 120 - score.legalBalls;
      const need = Math.max(0, (i1.runs + 1) - score.runs);
      const req = ballsLeft > 0 ? (need / (ballsLeft / 6)).toFixed(2) : '—';
      return `${batting} are ${score.runs}/${score.wickets} (${score.overs} ov), run rate ${score.runRate.toFixed(2)}. They need ${need} more run${need === 1 ? '' : 's'} off ${ballsLeft} balls (required rate ${req}).`;
    }
    return `${batting}'s run rate is ${score.runRate.toFixed(2)} — ${score.runs}/${score.wickets} after ${score.overs} overs.`;
  }
  if (/wickets (left|remaining|in hand)/.test(q)) return `${score.wickets} wickets down — ${10 - score.wickets} wickets left for ${batting}.`;
  if (/who (got out|is out)|last wicket|who.*dismissed/.test(q)) {
    const w = [...balls].reverse().find(b => b.wicket);
    return w ? `The last wicket was ${w.outBatsman || w.batsman}, dismissed by ${w.bowler} (${w.wicketType || 'out'}). ${batting} were ${w.score.runs}/${w.score.wickets} at that point.` : 'No wicket has fallen yet in this match.';
  }
  if (/last ball|recent|last few|last over/.test(q)) {
    if (q.includes('over')) {
      const overNo = Math.floor(score.legalBalls / 6);
      const inOver = balls.filter(b => b.innings === cur && b.over === overNo);
      if (!inOver.length) return 'The current over has not started yet.';
      return `This over so far: ${inOver.map(b => b.extra ? b.totalRuns + b.extra : (b.wicket ? 'W' : b.runs)).join(', ')}. ${batting} ${score.runs}/${score.wickets} (${score.overs} ov).`;
    }
    return lastBall ? `Last ball: ${lastBall.commentary}` : 'No ball has been bowled yet.';
  }
  if (/who is winning|who will win|who.s ahead|match situation|status of/.test(q)) {
    if (cur === 1) return `No result yet — ${batting} are building their innings at ${score.runs}/${score.wickets} (${score.overs} ov). The chase target is set only after this innings ends.`;
    const i1 = scoreForInnings(balls, 1);
    if (score.runs > i1.runs) return `${batting} have passed ${match.teamA}'s ${i1.runs} — they are winning this chase at ${score.runs}/${score.wickets}.`;
    const need = i1.runs + 1 - score.runs, left = 120 - score.legalBalls;
    return `${batting} need ${need} off ${left} balls to win — the chase is still alive at ${score.runs}/${score.wickets}.`;
  }
  if (/how many (balls|overs) left/.test(q)) {
    return `${120 - score.legalBalls} balls (${oversString(120 - score.legalBalls)} overs) remain in this innings.`;
  }
  if (/target/.test(q)) {
    if (cur === 1) return 'There is no target yet — the target will be set when this innings ends.';
    const i1 = scoreForInnings(balls, 1);
    return `Target: ${i1.runs + 1} for ${batting}, set by ${match.teamA}'s ${i1.runs}/${i1.wickets}.`;
  }
  const m = q.match(/how many runs has (.+?) (scored|made|got)/);
  if (m) {
    const name = m[1].trim();
    const s = matchStats.find(x => x.name.toLowerCase().includes(name.split(' ')[0]));
    return s ? `${s.name} has scored ${s.runs} runs off ${s.balls} balls in this match (${s.fours} fours, ${s.sixes} sixes).` : `I have no batting record for "${m[1]}" in this match.`;
  }
  return null; // caller decides: Gemini-with-guardrails or refusal
}

/** Numbers that appear in the stored match data — Gemini answers may only use these. */
function allowedNumbers(match) {
  const nums = new Set();
  const context = JSON.stringify(match.balls.slice(-30));
  for (const m of context.matchAll(/\d+(?:\.\d+)?/g)) nums.add(m[0]);
  for (const s of battingStats(match.balls, null).slice(0, 5)) [s.runs, s.balls, s.fours, s.sixes].forEach(n => nums.add(String(n)));
  return nums;
}

async function askMatch(match, question) {
  const direct = answerFromData(match, question);
  if (direct) return direct;

  if (!GEMINI_KEY()) return REFUSAL;

  // Unmatched question: let Gemini try, but ONLY with stored-data context,
  // and reject the answer if it contains any number not present in the data.
  const context = {
    score: scoreForInnings(match.balls, match.currentInnings),
    topScorers: battingStats(match.balls, null).slice(0, 5),
    lastBalls: match.balls.slice(-6).map(b => ({ batsman: b.batsman, bowler: b.bowler, runs: b.runs, wicket: b.wicket, commentary: b.commentary })),
  };
  const answer = await gemini(
    'Answer using ONLY this match data. If the data cannot answer, reply exactly: NOT_IN_DATA. Never invent numbers.\nData: ' +
    JSON.stringify(context) + '\nQuestion: ' + String(question).slice(0, 300),
    { maxOutputTokens: 512, timeoutMs: 8000 },
  );
  if (!answer || /NOT_IN_DATA/i.test(answer)) return REFUSAL;
  const allowed = allowedNumbers(match);
  const invented = (answer.match(/\d+(?:\.\d+)?/g) || []).filter(n => !allowed.has(n));
  if (invented.length) return REFUSAL; // guardrail: model invented a stat
  return answer.split('\n')[0].trim().slice(0, 500);
}

/** G2: grounded innings summary with 3 highlights, built only from balls. */
function inningsSummary(match, innings) {
  const balls = match.balls.filter(b => b.innings === innings);
  const score = scoreForInnings(balls, innings);
  const stats = battingStats(balls, innings);
  const battingTeam = innings === 1 ? match.teamA : match.teamB;
  const highlights = [];
  if (stats[0]) highlights.push(`${stats[0].name} top-scored for ${battingTeam} with ${stats[0].runs} off ${stats[0].balls} balls.`);
  const sixes = [...stats].sort((a, b) => b.sixes - a.sixes)[0];
  if (sixes && sixes.sixes > 0) highlights.push(`${sixes.name} cleared the ropes ${sixes.sixes} time${sixes.sixes === 1 ? '' : 's'}.`);
  const fours = balls.filter(b => b.runs === 4).length;
  const maxOver = (() => {
    let best = null;
    for (let o = 0; o < 20; o++) {
      const overBalls = balls.filter(b => b.over === o);
      if (!overBalls.length) continue;
      const r = overBalls.reduce((a, b) => a + b.totalRuns, 0);
      if (!best || r > best.runs) best = { over: o + 1, runs: r };
    }
    return best;
  })();
  if (maxOver) highlights.push(`Biggest over: over ${maxOver.over} produced ${maxOver.runs} runs${fours ? `, with ${fours} fours in the innings` : ''}.`);
  return {
    innings, battingTeam,
    text: `${battingTeam} post ${score.runs}/${score.wickets} (${score.overs} overs) at a run rate of ${score.runRate.toFixed(2)}.`,
    highlights: highlights.slice(0, 3),
    createdAt: new Date().toISOString(),
  };
}

module.exports = { templateCommentary, enrichCommentary, moderateChat, isAbusive, answerFromData, askMatch, inningsSummary, REFUSAL };
