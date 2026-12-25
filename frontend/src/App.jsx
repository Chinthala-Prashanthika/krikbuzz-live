import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, wsUrl } from './api';

const MATCH_ID = 'demo';
const BUCKETS = ['0-5', '6-10', '11+'];
const BUCKET_GRADIENTS = {
  '0-5': 'from-blue-500 to-blue-700',
  '6-10': 'from-violet-500 to-purple-700',
  '11+': 'from-green-500 to-emerald-700',
};
const ASK_SUGGESTIONS = [
  'Who is the top scorer?',
  'What is the current score and run rate?',
  'How many wickets are left?',
  'Who hit the most sixes?',
  'What was the last ball?',
  'Who is winning?',
];
const FLAG = { India: '🇮🇳', Australia: '🇦🇺' };
const SHORT = { India: 'IND', Australia: 'AUS' };
const AVATAR_COLORS = [
  'from-blue-500 to-blue-700', 'from-fuchsia-500 to-purple-700', 'from-amber-500 to-orange-600',
  'from-emerald-500 to-teal-700', 'from-rose-500 to-red-700', 'from-indigo-500 to-violet-700',
];

function avatarColor(name = '') {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

function timeAgo(iso) {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return 'Just now';
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `${mins} min ago`;
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/* Ball chips in the scoreboard strip */
function ballLabel(ball) {
  if (ball.extra === 'wide') return { text: 'wd', cls: 'bg-amber-400/20 text-amber-300 border border-amber-300/30' };
  if (ball.extra === 'no-ball') return { text: 'nb', cls: 'bg-amber-400/20 text-amber-300 border border-amber-300/30' };
  if (ball.wicket) return { text: 'W', cls: 'bg-red-500 text-white shadow-lg shadow-red-900/60' };
  if (ball.runs === 4) return { text: '4', cls: 'bg-amber-400 text-navy-900 shadow-lg shadow-amber-900/50' };
  if (ball.runs === 6) return { text: '6', cls: 'bg-emerald-500 text-white shadow-lg shadow-emerald-900/60' };
  return { text: String(ball.runs), cls: 'bg-blue-500 text-white shadow-lg shadow-blue-900/60' };
}

/* Commentary row circles: blue = runs, yellow = four, green = six, red = wicket */
function commBall(ball) {
  if (ball.extra === 'wide') return { text: 'wd', cls: 'bg-amber-400/20 text-amber-300 border border-amber-300/40 text-[10px]' };
  if (ball.extra === 'no-ball') return { text: 'nb', cls: 'bg-amber-400/20 text-amber-300 border border-amber-300/40 text-[10px]' };
  if (ball.wicket) return { text: 'W', cls: 'bg-red-500 text-white' };
  if (ball.runs === 4) return { text: '4', cls: 'bg-amber-400 text-navy-900' };
  if (ball.runs === 6) return { text: '6', cls: 'bg-emerald-500 text-white' };
  return { text: String(ball.runs), cls: 'bg-blue-500 text-white' };
}

/* ---------------- inline SVG icons ---------------- */
const Icon = ({ d, children, size = 20 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
    {d && <path d={d} />}
    {children}
  </svg>
);
const I = {
  home: (s = 20) => <Icon size={s} d="m3 10.5 9-7.5 9 7.5M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5" />,
  trophy: (s = 20) => <Icon size={s} d="M7 4h10v5a5 5 0 0 1-10 0V4ZM12 14v3M8.5 21h7M7 6H4.2A2.2 2.2 0 0 0 4 10.2c.5 1.8 1.7 2.8 3 2.8M17 6h2.8A2.2 2.2 0 0 1 20 10.2c-.5 1.8-1.7 2.8-3 2.8M8.5 21c0-1.7 1.6-3 3.5-3s3.5 1.3 3.5 3" />,
  chat: (s = 20) => <Icon size={s} d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 20l.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" />,
  sparkles: (s = 20) => <Icon size={s}><path d="M12 3.5 13.7 8 18 9.7l-4.3 1.7L12 16l-1.7-4.6L6 9.7 10.3 8 12 3.5ZM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15ZM5 16l.6 1.6L7.2 18.2l-1.6.6L5 20.4l-.6-1.6L2.8 18.2l1.6-.6L5 16Z" /></Icon>,
  target: (s = 20) => <Icon size={s}><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" /></Icon>,
  send: (s = 18) => <Icon size={s} d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z" />,
  logout: (s = 20) => <Icon size={s} d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4m7 14 5-5-5-5m5 5H9" />,
  bolt: (s = 20) => <Icon size={s} d="M13 2 4.5 13.5H11L9.5 22 19 10.5h-6.5L13 2Z" />,
  check: (s = 16) => <Icon size={s} d="M20 6 9 17l-5-5" />,
  copy: (s = 16) => <Icon size={s}><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></Icon>,
  ball: (s = 22) => <Icon size={s}><circle cx="12" cy="12" r="9" /><path d="M5.6 5.6c2.8 3 2.8 9.8 0 12.8M18.4 5.6c-2.8 3-2.8 9.8 0 12.8" strokeDasharray="2.2 1.8" /></Icon>,
  chart: (s = 20) => <Icon size={s} d="M4 20V10m6 10V4m6 16v-7m4 7H2" />,
  info: (s = 18) => <Icon size={s}><circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-8.5v.5" /></Icon>,
};

const initials = (name = '?') => name.trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase()).join('') || '?';

export default function App() {
  const [user, setUser] = useState(() => { try { return JSON.parse(localStorage.getItem('kb_user') || 'null'); } catch { return null; } });
  const [token, setToken] = useState(() => localStorage.getItem('kb_token') || '');
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState('login');
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '' });
  const [authError, setAuthError] = useState('');

  const [match, setMatch] = useState(null);
  const [balls, setBalls] = useState([]);
  const [scorecard, setScorecard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [connected, setConnected] = useState(false);

  const [tab, setTab] = useState('live');
  const [leaderboard, setLeaderboard] = useState([]);
  const [myPredictions, setMyPredictions] = useState([]);
  const [predBucket, setPredBucket] = useState('6-10');
  const [predMsg, setPredMsg] = useState('');
  const [predBusy, setPredBusy] = useState(false);

  const [chat, setChat] = useState([]);
  const [chatText, setChatText] = useState('');
  const [chatError, setChatError] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [chatSeen, setChatSeen] = useState(0);

  const [question, setQuestion] = useState('');
  const [answers, setAnswers] = useState([]);
  const [askBusy, setAskBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showAllBalls, setShowAllBalls] = useState(false);

  const [toast, setToast] = useState('');
  const lastSeqRef = useRef(Number(localStorage.getItem('kb_seq_demo') || 0));
  const wsRef = useRef(null);
  const chatEndRef = useRef(null);
  const askEndRef = useRef(null);

  const showToast = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  }, []);

  const persistAuth = useCallback((data) => {
    setUser(data.user); setToken(data.token);
    localStorage.setItem('kb_token', data.token);
    localStorage.setItem('kb_user', JSON.stringify(data.user));
  }, []);

  const logout = useCallback(() => {
    setUser(null); setToken(''); setMyPredictions([]);
    localStorage.removeItem('kb_token'); localStorage.removeItem('kb_user');
  }, []);

  const applyBalls = useCallback((incoming) => {
    if (!incoming?.length) return;
    setBalls(prev => {
      const seen = new Set(prev.map(b => b.seq));
      const fresh = incoming.filter(b => !seen.has(b.seq));
      if (!fresh.length) return prev;
      const maxSeq = Math.max(...fresh.map(b => b.seq));
      if (maxSeq > lastSeqRef.current) {
        lastSeqRef.current = maxSeq;
        localStorage.setItem('kb_seq_demo', String(maxSeq));
      }
      return [...prev, ...fresh].sort((a, b) => a.seq - b.seq);
    });
  }, []);

  /**
   * B3 fix: if the backend restarted (its seq counter went backwards, e.g.
   * in-memory mode), our stored seq is suddenly "from the future" and new
   * balls would be de-duplicated away. Detect that via the server-reported
   * lastSeq and resync from scratch.
   */
  const resyncIfRegressed = useCallback(async (serverLastSeq) => {
    if (serverLastSeq == null || serverLastSeq >= lastSeqRef.current) return false;
    lastSeqRef.current = 0;
    localStorage.setItem('kb_seq_demo', '0');
    setBalls([]);
    try {
      const d = await api(`/api/matches/${MATCH_ID}/balls?since=0`);
      applyBalls(d.balls || []);
    } catch { /* poll will retry */ }
    return true;
  }, [applyBalls]);

  const refreshMatch = useCallback(async () => {
    const data = await api(`/api/matches/${MATCH_ID}`);
    setMatch(data.match);
    return data.match;
  }, []);

  const refreshExtras = useCallback(async (tok) => {
    try {
      const [lb, sc] = await Promise.all([
        api(`/api/matches/${MATCH_ID}/leaderboard`),
        api(`/api/matches/${MATCH_ID}/scorecard`),
      ]);
      setLeaderboard(lb.leaderboard || []);
      setScorecard(sc);
    } catch { /* non-critical */ }
    if (tok) {
      try {
        const mine = await api(`/api/matches/${MATCH_ID}/predictions`, { token: tok });
        setMyPredictions(mine.mine || []);
      } catch { /* token expired etc. */ }
    }
  }, []);

  /* ---------- initial load: match + missed balls, then live socket ---------- */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const m = await refreshMatch();
        if (!cancelled && !(await resyncIfRegressed(m?.lastSeq))) {
          const data = await api(`/api/matches/${MATCH_ID}/balls?since=${lastSeqRef.current}`);
          if (!cancelled) applyBalls(data.balls || []);
        }
        const chatData = await api(`/api/matches/${MATCH_ID}/chat`).catch(() => ({ messages: [] }));
        if (!cancelled) setChat(chatData.messages || []);
      } catch (e) {
        if (!cancelled) setLoadError(e.message || 'Could not load the match. Is the backend running?');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    refreshExtras(token);
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- WebSocket: replay-then-live, auto-reconnect with last seq ---------- */
  useEffect(() => {
    let closed = false;
    let retry = null;
    const connect = () => {
      if (closed) return;
      const ws = new WebSocket(wsUrl(MATCH_ID, lastSeqRef.current));
      wsRef.current = ws;
      ws.onopen = () => setConnected(true);
      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.type === 'ball') {
          applyBalls([msg]);
          // keep hero score in sync from the ball's own snapshot
          if (msg.score) setMatch(prev => prev ? { ...prev, score: { ...prev.score, runs: msg.score.runs, wickets: msg.score.wickets, overs: msg.score.overs, runRate: msg.score.runRate, legalBalls: msg.score.legalBalls } } : prev);
        } else if (msg.type === 'commentary') {
          setBalls(prev => prev.map(b => b.seq === msg.seq ? { ...b, commentary: msg.commentary, text: msg.commentary } : b));
        } else if (msg.type === 'chat') {
          setChat(prev => prev.some(c => c.id === msg.message.id) ? prev : [...prev, msg.message]);
        } else if (msg.type === 'synced') {
          if (msg.lastSeq < lastSeqRef.current) resyncIfRegressed(msg.lastSeq);
          setMatch(prev => prev ? { ...prev, score: msg.score } : prev);
          refreshMatch().catch(() => {});
        } else if (msg.type === 'prediction_scored') {
          showToast(msg.message);
          refreshExtras(token);
        } else if (msg.type === 'innings_summary') {
          showToast(`Innings break: ${msg.summary.text}`);
          refreshMatch().catch(() => {});
        } else if (msg.type === 'match_reset') {
          setBalls([]); setChat([]); setChatSeen(0); lastSeqRef.current = msg.lastSeq || lastSeqRef.current;
          localStorage.setItem('kb_seq_demo', String(lastSeqRef.current));
          showToast(msg.message);
          refreshMatch().catch(() => {});
        } else if (msg.type === 'match_ended') {
          showToast(msg.result);
          refreshMatch().catch(() => {});
        }
      };
      ws.onclose = () => {
        setConnected(false);
        if (!closed) retry = setTimeout(connect, 2000);
      };
      ws.onerror = () => { try { ws.close(); } catch {} };
    };
    connect();
    return () => { closed = true; clearTimeout(retry); wsRef.current?.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- polling fallback (scorecard + leaderboard stay fresh) ---------- */
  useEffect(() => {
    const id = setInterval(async () => {
      try {
        const data = await api(`/api/matches/${MATCH_ID}/balls?since=${lastSeqRef.current}`);
        if (data.lastSeq < lastSeqRef.current) await resyncIfRegressed(data.lastSeq);
        else applyBalls(data.balls || []);
        await refreshMatch();
        refreshExtras(token);
      } catch { /* keep showing last known state */ }
    }, 6000);
    return () => clearInterval(id);
  }, [applyBalls, refreshMatch, refreshExtras, token, resyncIfRegressed]);

  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [chat, tab]);
  useEffect(() => { askEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [answers, tab]);
  useEffect(() => { if (tab === 'chat' || tab === 'live') setChatSeen(chat.length); }, [tab, chat.length]);

  const score = match?.score || {};
  const legalBalls = score.legalBalls ?? 0;
  const currentOver = Math.floor(legalBalls / 6);
  const isOverBreak = legalBalls % 6 === 0 && legalBalls > 0;
  const targetOver = isOverBreak ? currentOver : currentOver + 1;
  const inningsNum = score.innings || match?.currentInnings || 1;
  const nextOverLocked = balls.some(b => b.innings === inningsNum && b.over === targetOver);

  const currentOverBalls = useMemo(
    () => balls.filter(b => b.innings === inningsNum && b.over === currentOver),
    [balls, inningsNum, currentOver],
  );

  const currentBatting = useMemo(() => {
    if (!scorecard) return [];
    const entry = scorecard.innings?.find(i => i.innings === inningsNum);
    return entry?.batting || [];
  }, [scorecard, inningsNum]);

  const myPredictionForTarget = myPredictions.find(p => p.innings === inningsNum && p.over === targetOver);
  const ballsLeft = Math.max(0, 120 - legalBalls);
  const runsNeeded = score.target ? Math.max(0, score.target - (score.runs ?? 0)) : null;
  const reqRate = runsNeeded != null && ballsLeft > 0 ? (runsNeeded / (ballsLeft / 6)).toFixed(2) : null;
  const myRank = user ? leaderboard.findIndex(e => e.userId === user.id) : -1;
  const unreadChat = Math.max(0, chat.length - chatSeen);

  /* B5 fix: derive both innings scores instantly from balls we already hold,
     instead of waiting for the 6s server poll to refresh inningsScores. */
  const derivedInningsScores = useMemo(() => {
    if (!balls.length || !match) return score.inningsScores;
    const calc = (innings, battingTeam, bowlingTeam) => {
      let runs = 0, wickets = 0, legal = 0;
      for (const b of balls) {
        if (b.innings !== innings) continue;
        runs += b.totalRuns;
        if (b.wicket) wickets += 1;
        if (b.legal) legal += 1;
      }
      return {
        innings, battingTeam, bowlingTeam, runs, wickets, legalBalls: legal,
        overs: `${Math.floor(legal / 6)}.${legal % 6}`,
        runRate: legal ? Math.round((runs / (legal / 6)) * 100) / 100 : 0,
      };
    };
    return [calc(1, match.teamA, match.teamB), calc(2, match.teamB, match.teamA)];
  }, [balls, match, score.inningsScores]);
  const [inn1, inn2] = derivedInningsScores || [];

  /* ---------- actions ---------- */
  async function handleAuth(e) {
    e.preventDefault();
    setAuthError('');
    try {
      const path = authMode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
      const body = authMode === 'signup'
        ? { name: authForm.name, email: authForm.email, password: authForm.password }
        : { email: authForm.email, password: authForm.password };
      const data = await api(path, { method: 'POST', body });
      persistAuth(data);
      setAuthOpen(false);
      showToast(`Welcome, ${data.user.name} (${data.user.role})`);
      refreshExtras(data.token);
    } catch (err) {
      setAuthError(err.message);
    }
  }

  async function submitPrediction() {
    if (!token) { setAuthOpen(true); return; }
    setPredBusy(true); setPredMsg('');
    try {
      const data = await api(`/api/matches/${MATCH_ID}/predictions`, {
        method: 'POST', token,
        body: { innings: inningsNum, over: targetOver, bucket: predBucket },
      });
      setPredMsg(`Locked in: over ${targetOver + 1} to score ${data.prediction.bucket} runs. Good luck!`);
      refreshExtras(token);
    } catch (err) {
      setPredMsg(err.message);
    } finally { setPredBusy(false); }
  }

  async function sendChat(e) {
    e.preventDefault();
    if (!token) { setAuthOpen(true); return; }
    setChatBusy(true); setChatError('');
    try {
      const data = await api(`/api/matches/${MATCH_ID}/chat`, { method: 'POST', token, body: { text: chatText } });
      setChat(prev => prev.some(c => c.id === data.message.id) ? prev : [...prev, data.message]);
      setChatText('');
    } catch (err) {
      setChatError(err.message);
    } finally { setChatBusy(false); }
  }

  async function askQuestion(qText) {
    const q = (qText ?? question).trim();
    if (!q) return;
    setAskBusy(true);
    try {
      const data = await api(`/api/matches/${MATCH_ID}/ask`, { method: 'POST', token: token || undefined, body: { question: q } });
      setAnswers(prev => [...prev, { q, a: data.answer }]);
      setQuestion('');
    } catch (err) {
      setAnswers(prev => [...prev, { q, a: err.message }]);
    } finally { setAskBusy(false); }
  }

  async function copyAnswer(text) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch { showToast('Copy failed — select the text manually.'); }
  }

  async function bowlOneBall() {
    try {
      await api(`/api/matches/${MATCH_ID}/simulate`, { method: 'POST', token, body: { count: 1 } });
      refreshMatch().catch(() => {});
    } catch (err) { showToast(err.message); }
  }

  /* ---------------- shared render helpers ---------------- */
  const NAV = [
    { id: 'live', label: 'Home', short: 'Home', icon: I.home },
    { id: 'leaderboard', label: 'Leaderboard', short: 'Board', icon: I.trophy },
    { id: 'chat', label: 'Chat', short: 'Chat', icon: I.chat, badge: unreadChat || null },
    { id: 'ask', label: 'Ask the Match', short: 'Ask', icon: I.sparkles },
  ];

  function LiveBadge({ small = false }) {
    if (match?.status === 'completed') {
      return <span className={`inline-flex items-center gap-1.5 rounded-md bg-slate-500/20 border border-slate-400/30 font-bold text-slate-200 ${small ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]'}`}>RESULT</span>;
    }
    return (
      <span className={`inline-flex items-center gap-1.5 rounded-md font-bold text-white shadow-lg shadow-red-900/50 ${connected ? 'bg-red-500' : 'bg-slate-500'} ${small ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]'}`} aria-live="polite">
        <span className="live-dot h-1.5 w-1.5 rounded-full bg-white" />
        {connected ? 'LIVE' : 'RECONNECTING'}
      </span>
    );
  }

  function Logo({ compact = false }) {
    return (
      <div className="flex items-center gap-2.5">
        <span aria-hidden="true" className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-green-700 text-white shadow-lg shadow-emerald-900/60 transition-transform hover:rotate-6">{I.ball(24)}</span>
        {!compact && (
          <span className="leading-tight">
            <span className="block font-display text-[17px] font-extrabold tracking-tight text-white">Krikbuzz <span className="text-emerald-400">Live</span></span>
            <span className="block text-[10px] font-medium uppercase tracking-[0.18em] text-slate-400">Live match centre</span>
          </span>
        )}
      </div>
    );
  }

  function ProfileBlock() {
    if (!user) {
      return (
        <div className="space-y-2">
          <button type="button" onClick={() => setAuthOpen(true)} className="btn-primary w-full">{I.bolt(16)} Login / Sign up</button>
          <p className="px-1 text-center text-[11px] leading-relaxed text-slate-500">Predict overs, climb the leaderboard &amp; join the chat.</p>
        </div>
      );
    }
    return (
      <div>
        <div className="flex items-center gap-3 px-1">
          <span aria-hidden="true" className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-sm font-bold text-white ${avatarColor(user.name)}`}>{initials(user.name)}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-white" title={user.email}>{user.name}</p>
            <p className="text-[11px] font-medium capitalize text-slate-400">
              {user.role}{myRank >= 0 ? ` · #${myRank + 1} · ${leaderboard[myRank]?.points ?? 0} pts` : ''}
            </p>
          </div>
          <span className="rounded-full bg-emerald-400/15 border border-emerald-300/30 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-300">{user.role}</span>
        </div>
        <button type="button" onClick={logout} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 py-2.5 text-sm font-semibold text-slate-200 transition hover:border-red-400/40 hover:text-red-300">
          {I.logout(16)} Logout
        </button>
      </div>
    );
  }

  function renderPredictionCard() {
    return (
      <section className="card card-hover p-4 sm:p-5" aria-label="Predict the next over">
        <div className="flex items-start justify-between gap-3">
          <h2 className="flex items-center gap-2 font-display text-base font-bold text-white"><span className="text-emerald-400">{I.chart(20)}</span> Predictions <span className="text-slate-400 font-semibold text-sm">(Next Over)</span></h2>
          <span className="shrink-0 rounded-lg bg-white/5 border border-white/10 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-slate-300">Over {targetOver + 1}</span>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-400">Innings {inningsNum} · {score.battingTeam} batting · <strong className="text-emerald-300">10 pts</strong> exact, <strong className="text-emerald-300">3 pts</strong> adjacent. Locks at the first ball.</p>

        <div className="mt-4 grid grid-cols-3 gap-2.5" role="radiogroup" aria-label="Runs bucket">
          {BUCKETS.map(b => {
            const selected = predBucket === b;
            const mine = myPredictionForTarget?.bucket === b;
            return (
              <button
                key={b} type="button" role="radio" aria-checked={selected} onClick={() => setPredBucket(b)}
                className={`group relative rounded-xl bg-gradient-to-br py-3.5 text-center shadow-lg transition-all duration-200 hover:-translate-y-0.5 hover:opacity-100 ${BUCKET_GRADIENTS[b]} ${selected ? 'ring-2 ring-white/90 ring-offset-2 ring-offset-navy-850 scale-[1.03] opacity-100' : 'opacity-70'}`}
              >
                {mine && <span className="absolute right-1.5 top-1.5 rounded-full bg-white p-0.5 text-navy-900">{I.check(11)}</span>}
                <span className="block font-display text-lg font-extrabold text-white">{b}</span>
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-white/75">runs</span>
              </button>
            );
          })}
        </div>

        {myPredictionForTarget ? (
          <p className="mt-4 rounded-xl border border-emerald-400/25 bg-emerald-400/10 px-3.5 py-3 text-sm font-medium text-emerald-200" role="status">
            You predicted <strong>{myPredictionForTarget.bucket} runs</strong> for over {myPredictionForTarget.over + 1}
            {myPredictionForTarget.status === 'scored' ? <> — scored <strong>{myPredictionForTarget.points} pts</strong> (actual {myPredictionForTarget.actualBucket})</> : ' — waiting for the over to finish.'}
          </p>
        ) : nextOverLocked ? (
          <p className="mt-4 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3.5 py-3 text-sm font-medium text-amber-200" role="status">This over has started — predictions are locked. The next over opens shortly.</p>
        ) : (
          <button type="button" disabled={predBusy} onClick={submitPrediction} className="mt-4 w-full rounded-xl bg-gradient-to-r from-blue-500 to-blue-600 py-3 font-display text-sm font-bold text-white shadow-lg shadow-blue-950/60 transition hover:from-blue-400 hover:to-blue-500 active:scale-[0.99] disabled:opacity-50">
            {predBusy ? 'Locking in…' : user ? 'Submit Prediction' : 'Login to Predict'}
          </button>
        )}
        {predMsg && <p role="alert" className="mt-2.5 text-sm text-slate-300">{predMsg}</p>}
      </section>
    );
  }

  function renderLeaderboardCard(limit = 10, showViewAll = false) {
    return (
      <section className="card card-hover p-4 sm:p-5" aria-label="Leaderboard">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-display text-base font-bold text-white"><span className="text-amber-400">{I.trophy(20)}</span> Leaderboard</h2>
          {showViewAll && <button type="button" onClick={() => setTab('leaderboard')} className="text-xs font-bold text-blue-300 hover:text-blue-200">View All →</button>}
        </div>
        {leaderboard.length === 0 ? (
          <p className="mt-3 rounded-xl border border-dashed border-white/15 bg-navy-900/60 px-4 py-6 text-center text-sm text-slate-400">No predictions yet — be the first on the board.</p>
        ) : (
          <>
            <div className="mt-3 grid grid-cols-[30px_1fr_auto] items-center px-3 text-[10px] font-bold uppercase tracking-wider text-slate-500" aria-hidden="true">
              <span>#</span><span>User</span><span>Points</span>
            </div>
            <ol className="mt-1.5 space-y-1">
              {leaderboard.slice(0, limit).map((e, i) => {
                const isMe = user && e.userId === user.id;
                return (
                  <li key={e.userId} className={`grid grid-cols-[30px_1fr_auto] items-center gap-2 rounded-lg px-3 py-2.5 transition hover:bg-white/5 ${isMe ? 'bg-emerald-500/20 border border-emerald-400/25' : ''}`}>
                    <span className="text-sm font-bold tabular-nums text-slate-300">{i === 0 ? <span aria-label="1st" className="text-base">👑</span> : i + 1}</span>
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[11px] font-bold text-white ${avatarColor(e.name)}`}>{initials(e.name)}</span>
                      <span className="min-w-0">
                        <span className={`block truncate text-sm font-semibold ${isMe ? 'text-emerald-100' : 'text-slate-100'}`}>{e.name}{isMe ? ' (you)' : ''}</span>
                        <span className="block text-[10px] text-slate-500">{e.exact} exact · {e.predictions} predictions</span>
                      </span>
                    </span>
                    <span className="font-display text-base font-extrabold tabular-nums text-white">{e.points}</span>
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </section>
    );
  }

  function renderMyPredictions() {
    if (!user || myPredictions.length === 0) return null;
    return (
      <section className="card p-4 sm:p-5" aria-label="My predictions">
        <h3 className="font-display text-sm font-bold text-white">My predictions</h3>
        <ul className="mt-2 divide-y divide-white/5 text-sm">
          {[...myPredictions].reverse().slice(0, 8).map(p => (
            <li key={p.id} className="flex items-center justify-between py-2">
              <span className="text-slate-300">Inn {p.innings} · Over {p.over + 1} · <strong className="text-white">{p.bucket}</strong></span>
              <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${p.status === 'scored' ? 'bg-emerald-400/15 text-emerald-300 border border-emerald-300/25' : 'bg-white/5 text-slate-400 border border-white/10'}`}>
                {p.status === 'scored' ? `${p.points} pts` : 'pending'}
              </span>
            </li>
          ))}
        </ul>
      </section>
    );
  }

  function renderChatMessages(messages) {
    return messages.map(m => {
      const mineMsg = user && m.userId === user.id;
      return (
        <div key={m.id} className={`anim-in flex items-end gap-2 ${mineMsg ? 'flex-row-reverse' : ''}`}>
          <span aria-hidden="true" className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-bold text-white ${avatarColor(m.userName)}`}>{initials(m.userName)}</span>
          <div className={`max-w-[78%] px-3.5 py-2.5 ${mineMsg ? 'rounded-2xl rounded-br-md bg-gradient-to-br from-blue-500 to-blue-600 text-white shadow-lg shadow-blue-950/50' : 'rounded-2xl rounded-bl-md border border-white/10 bg-white/5 text-slate-100'}`}>
            <p className={`text-[10px] font-bold ${mineMsg ? 'text-blue-100' : 'text-slate-400'}`}>{m.userName} · {timeAgo(m.createdAt)}</p>
            <p className="mt-0.5 text-sm leading-snug">{m.text}</p>
          </div>
        </div>
      );
    });
  }

  /* Reference-style mini panels used on Home (fully functional, same handlers) */
  function renderChatMini() {
    return (
      <section className="card card-hover flex h-[340px] flex-col overflow-hidden" aria-label="Fan chat">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <h3 className="flex items-center gap-2 font-display text-sm font-bold text-white">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-500/20 border border-blue-300/30 text-blue-300">{I.chat(16)}</span> Fan Chat
          </h3>
          {unreadChat > 0
            ? <span className="rounded-full bg-emerald-500 px-2.5 py-1 text-[10px] font-black text-white shadow-lg shadow-emerald-900/50">{unreadChat} new</span>
            : <span className="rounded-full bg-white/5 border border-white/10 px-2.5 py-1 text-[10px] font-bold text-slate-400">{chat.length} msgs</span>}
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto scroll-thin p-3.5" aria-live="polite">
          {chat.length === 0 && <p className="py-6 text-center text-sm text-slate-400">No messages yet — say hello to fellow fans.</p>}
          {chat.slice(-6).map(m => (
            <div key={m.id} className="anim-in flex items-start gap-2.5">
              <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[11px] font-bold text-white ${avatarColor(m.userName)}`}>{initials(m.userName)}</span>
              <div className="min-w-0">
                <p className="text-xs"><strong className="font-bold text-white">{m.userName}</strong> <span className="text-slate-500">• {timeAgo(m.createdAt)}</span></p>
                <p className="mt-0.5 text-sm leading-snug text-slate-200">{m.text}</p>
              </div>
            </div>
          ))}
        </div>
        {chatError && <p role="alert" className="mx-3 mb-1 rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">{chatError}</p>}
        <form onSubmit={sendChat} className="flex gap-2 border-t border-white/10 p-3">
          <label htmlFor="chat-mini-input" className="sr-only">Chat message</label>
          <input id="chat-mini-input" value={chatText} onChange={e => setChatText(e.target.value)} maxLength={500} placeholder={user ? 'Type a message…' : 'Login to join the chat'} className="input-dark min-w-0 flex-1 !py-2" />
          <button type="submit" disabled={chatBusy || !chatText.trim()} aria-label="Send message" className="flex shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-blue-700 px-3.5 text-white shadow-lg shadow-blue-950/60 transition hover:scale-105 disabled:opacity-50">{chatBusy ? '…' : I.send(16)}</button>
        </form>
      </section>
    );
  }

  function renderAskMini() {
    const last = answers[answers.length - 1];
    return (
      <section className="card card-hover flex h-[340px] flex-col overflow-hidden" aria-label="Ask the Match">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <h3 className="flex items-center gap-2 font-display text-sm font-bold text-white">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet-500/20 border border-violet-300/30 text-violet-300">{I.sparkles(16)}</span> Ask the Match
          </h3>
          <button type="button" onClick={() => setTab('ask')} className="text-[11px] font-bold text-blue-300 hover:text-blue-200">Full chat →</button>
        </div>
        <div className="flex-1 space-y-2.5 overflow-y-auto scroll-thin p-3.5" aria-live="polite">
          {!last ? (
            <div className="anim-in flex items-start gap-2">
              <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-500 text-white shadow-lg shadow-blue-950/60">{I.sparkles(16)}</span>
              <p className="w-fit max-w-[85%] rounded-2xl rounded-bl-md border border-white/10 bg-white/5 px-3 py-2 text-sm leading-relaxed text-slate-200">Ask anything about the match — I answer only from the stored ball-by-ball data.</p>
            </div>
          ) : (
            <div className="anim-in space-y-2.5">
              <p className="ml-auto w-fit max-w-[88%] rounded-2xl rounded-br-md bg-gradient-to-br from-violet-500 to-purple-700 px-3 py-2 text-sm text-white shadow-lg shadow-violet-950/50">{last.q}</p>
              <div className="flex items-start gap-2">
                <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-500 text-white shadow-lg shadow-blue-950/60">{I.sparkles(16)}</span>
                <p className="w-fit max-w-[85%] rounded-2xl rounded-bl-md border border-white/10 bg-white/5 px-3 py-2 text-sm leading-relaxed text-slate-100">{last.a}</p>
              </div>
              <div className="flex justify-start pl-10">
                <button type="button" onClick={() => copyAnswer(last.a)} aria-label="Copy answer" className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] font-semibold text-slate-300 transition hover:border-emerald-400/40 hover:text-emerald-200">
                  {copied ? <>{I.check(13)} Copied</> : <>{I.copy(13)} Copy</>}
                </button>
              </div>
            </div>
          )}
          {askBusy && <p className="flex items-center gap-2 text-sm text-slate-400"><span className="live-dot h-2 w-2 rounded-full bg-violet-400" /> Checking the scorecard…</p>}
        </div>
        <form onSubmit={e => { e.preventDefault(); askQuestion(); }} className="flex gap-2 border-t border-white/10 p-3">
          <label htmlFor="ask-mini-input" className="sr-only">Ask anything about the match</label>
          <input id="ask-mini-input" value={question} onChange={e => setQuestion(e.target.value)} maxLength={300} placeholder="Ask anything about the match…" className="input-dark min-w-0 flex-1 !py-2" />
          <button type="submit" disabled={askBusy || !question.trim()} aria-label="Ask" className="flex shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-purple-700 px-3.5 text-white shadow-lg shadow-violet-950/60 transition hover:scale-105 disabled:opacity-50">{askBusy ? '…' : I.send(16)}</button>
        </form>
      </section>
    );
  }

  /* ---------- loading / error screens (dark) ---------- */
  if (loading) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10" aria-busy="true" aria-label="Loading match">
        <div className="animate-pulse space-y-4">
          <div className="h-10 w-1/2 rounded bg-white/10" />
          <div className="h-44 rounded-2xl bg-white/10" />
          <div className="h-24 rounded-2xl bg-white/5" />
          <p className="text-sm text-slate-400">Loading live match…</p>
        </div>
      </main>
    );
  }
  if (loadError) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10">
        <div role="alert" className="rounded-2xl border border-red-400/30 bg-red-500/10 p-6 text-center">
          <h1 className="text-lg font-bold text-red-200">Could not load the match</h1>
          <p className="mt-2 text-sm text-red-300/90">{loadError}</p>
          <p className="mt-1 text-xs text-red-300/70">Start the backend (<code>backend: node src/server.js</code>) and refresh.</p>
          <button type="button" onClick={() => window.location.reload()} className="mt-4 rounded-xl bg-red-500 px-4 py-2 text-sm font-semibold text-white hover:bg-red-400">Retry</button>
        </div>
      </main>
    );
  }

  const battingTeam = score.battingTeam || match?.battingTeam || match?.teamA;
  const teamBlock = (inn, alignRight) => {
    const started = inn && inn.legalBalls > 0;
    const isBatting = inn && inn.innings === inningsNum;
    return (
      <div className={`flex min-w-0 flex-1 items-center gap-3 sm:gap-4 ${alignRight ? 'flex-row-reverse text-right' : ''}`}>
        <span aria-hidden="true" className="flex h-11 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/20 bg-white/10 text-[26px] shadow-lg sm:h-14 sm:w-20 sm:text-4xl">{FLAG[inn?.battingTeam] || '🏏'}</span>
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-display text-base font-extrabold uppercase tracking-wide text-white sm:text-xl">
            {isBatting && <span className="live-dot h-2 w-2 rounded-full bg-emerald-400" aria-label="Batting now" />}
            <span className="truncate">{inn?.battingTeam || '—'}</span>
          </p>
          {started ? (
            <>
              <p key={`${inn.runs}-${inn.wickets}-${inn.legalBalls}`} className={`anim-ticker font-display text-3xl font-extrabold tabular-nums tracking-tight text-white sm:text-[42px] sm:leading-none`}>
                {inn.runs}<span className="text-slate-400">/</span>{inn.wickets}
                <span className="ml-2 align-middle text-base font-semibold text-slate-300 sm:text-lg">({inn.overs} ov)</span>
              </p>
              {isBatting && <p className="mt-1 text-xs font-medium text-slate-300 sm:text-sm">Run Rate: <span className="font-bold text-white">{Number(inn.runRate || 0).toFixed(2)}</span></p>}
            </>
          ) : (
            <p className="mt-1 text-sm font-semibold text-slate-400">Yet to bat</p>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-navy-900">
      {/* ================= LEFT SIDEBAR ================= */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[76px] flex-col border-r border-white/10 bg-gradient-to-b from-navy-850 via-navy-900 to-navy-950 md:flex lg:w-[264px]" aria-label="Primary">
        <div className="border-b border-white/10 p-4 lg:p-5">
          <div className="hidden lg:block"><Logo /></div>
          <div className="flex justify-center lg:hidden"><Logo compact /></div>
        </div>

        <nav className="flex-1 space-y-1.5 overflow-y-auto scroll-thin p-3 lg:p-4" aria-label="Sections">
          {NAV.map(item => {
            const active = tab === item.id;
            return (
              <button
                key={item.id} type="button" onClick={() => setTab(item.id)}
                aria-current={active ? 'page' : undefined}
                title={item.label}
                className={`group flex w-full items-center gap-3 rounded-xl px-3 py-3 text-sm font-semibold transition-all duration-200 ${active ? 'bg-gradient-to-r from-blue-600 to-blue-500 text-white shadow-lg shadow-blue-950/60' : 'text-slate-300 hover:bg-white/5 hover:text-white'}`}
              >
                <span className="transition-transform duration-200 group-hover:scale-110">{item.icon(21)}</span>
                <span className="hidden flex-1 text-left lg:block">{item.label}</span>
                {item.badge != null && <span className="hidden rounded-full bg-emerald-500 px-2 py-0.5 text-[10px] font-black text-white lg:inline-block">{item.badge} new</span>}
              </button>
            );
          })}
        </nav>

        <div className="space-y-3 border-t border-white/10 p-3 lg:p-4">
          <div className="hidden lg:block"><ProfileBlock /></div>
          <div className="flex flex-col items-center gap-2 lg:hidden">
            {user ? (
              <>
                <span aria-hidden="true" className={`flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br text-sm font-bold text-white ${avatarColor(user.name)}`} title={`${user.name} (${user.role})`}>{initials(user.name)}</span>
                <button type="button" onClick={logout} aria-label="Logout" title="Logout" className="rounded-xl border border-white/10 bg-white/5 p-2.5 text-slate-300 transition hover:border-red-400/40 hover:text-red-300">{I.logout(18)}</button>
              </>
            ) : (
              <button type="button" onClick={() => setAuthOpen(true)} aria-label="Login or sign up" title="Login / Sign up" className="rounded-xl bg-gradient-to-br from-emerald-400 to-green-700 p-2.5 text-white transition hover:scale-105">{I.bolt(18)}</button>
            )}
          </div>
          {/* stadium promo (desktop sidebar, per reference) */}
          <div className="stadium-promo relative hidden h-32 overflow-hidden rounded-2xl border border-white/10 lg:flex lg:flex-col lg:items-center lg:justify-end lg:pb-4" aria-hidden="true">
            <span className="font-display text-base font-bold italic text-white drop-shadow-[0_2px_8px_rgba(0,0,0,.8)]">Cricket. Live. Together.</span>
            <span className="mt-1 h-1 w-28 -rotate-3 rounded-full bg-gradient-to-r from-transparent via-emerald-400 to-transparent" />
          </div>
        </div>
      </aside>

      {/* ================= mobile top bar ================= */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-navy-900/90 backdrop-blur md:hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <Logo />
          <div className="flex items-center gap-2">
            <LiveBadge small />
            {user ? (
              <button type="button" onClick={logout} aria-label="Logout" title={`${user.name} — tap to logout`} className={`flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br text-xs font-bold text-white ${avatarColor(user.name)}`}>{initials(user.name)}</button>
            ) : (
              <button type="button" onClick={() => setAuthOpen(true)} className="btn-primary px-3.5 py-2 text-xs">Login</button>
            )}
          </div>
        </div>
      </header>

      {/* ================= main column ================= */}
      <div className="md:pl-[76px] lg:pl-[264px]">
        <main className="mx-auto max-w-[1440px] space-y-4 px-3 pb-28 pt-4 sm:px-5 md:pb-10">

          {/* ---------- reference top bar (Home) / page heading (other tabs) ---------- */}
          {tab === 'live' ? (
            <div className="card flex items-center justify-between gap-3 px-4 py-2.5">
              <div className="flex min-w-0 items-center gap-3">
                <LiveBadge />
                <p className="truncate font-display text-sm font-bold text-white sm:text-base">{match?.title} <span className="font-medium text-slate-400">• Demo Match</span></p>
              </div>
              <p className="flex shrink-0 items-center gap-2 text-xs font-semibold text-slate-300" aria-live="polite">
                <span className={`h-2 w-2 rounded-full ${connected ? 'live-dot bg-emerald-400' : 'bg-slate-500'}`} />
                <span className="hidden sm:inline">{connected ? 'Live Updates' : 'Reconnecting…'}</span><span className="sm:hidden">{connected ? 'Live' : '…'}</span>
              </p>
            </div>
          ) : (
            <div className="hidden items-end justify-between md:flex">
              <div>
                <h1 className="font-display text-2xl font-extrabold tracking-tight text-white">
                  {tab === 'leaderboard' && 'Leaderboard'}
                  {tab === 'chat' && 'Fan Chat'}
                  {tab === 'ask' && 'Ask the Match'}
                </h1>
                <p className="mt-0.5 text-sm text-slate-400">
                  {tab === 'leaderboard' && 'Top fans by prediction points this match.'}
                  {tab === 'chat' && 'Realtime chat with moderation and fair-play limits.'}
                  {tab === 'ask' && 'Grounded answers from the stored ball-by-ball data.'}
                </p>
              </div>
              <LiveBadge />
            </div>
          )}

          {/* ============================ HOME ============================ */}
          {tab === 'live' && (
            <>
              {/* ---- Both-teams scoreboard (reference layout) ---- */}
              <section aria-label="Match score" className="card overflow-hidden">
                <div className="stadium-hero relative p-4 sm:p-6">
                  <div className="flex items-center gap-2 sm:gap-5">
                    {teamBlock(inn1, false)}
                    <div className="relative flex shrink-0 items-center justify-center px-1 sm:px-3" aria-hidden="true">
                      <span className="absolute h-16 w-1.5 rotate-[24deg] rounded-full bg-gradient-to-b from-emerald-300 via-emerald-400/70 to-transparent opacity-80 sm:h-24" />
                      <span className="relative font-display text-lg font-black italic text-white drop-shadow-[0_2px_6px_rgba(0,0,0,.7)] sm:text-2xl">VS</span>
                    </div>
                    {teamBlock(inn2, true)}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 border-t border-white/10 bg-black/25 px-4 py-3 sm:px-6">
                  <div className="flex items-center gap-2" aria-label={`This over: ${currentOverBalls.map(b => ballLabel(b).text).join(', ')}`}>
                    <span className="text-[11px] font-bold uppercase tracking-wide text-slate-400">This over</span>
                    <div className="flex flex-wrap gap-1.5">
                      {currentOverBalls.length === 0 && <span className="text-xs text-slate-400">New over starting…</span>}
                      {currentOverBalls.map(b => {
                        const l = ballLabel(b);
                        return <span key={b.seq} title={b.commentary} className={`flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-black transition hover:scale-110 ${l.cls}`}>{l.text}</span>;
                      })}
                    </div>
                  </div>
                  <p className="text-xs font-semibold text-slate-300" aria-live="polite">
                    {match?.status === 'completed' && match?.result ? match.result
                      : runsNeeded != null && runsNeeded > 0 ? `${battingTeam} need ${runsNeeded} off ${ballsLeft} balls · Req RR ${reqRate ?? '—'}`
                      : `${battingTeam} batting · ${legalBalls} balls · CRR ${Number(score.runRate || 0).toFixed(2)}`}
                  </p>
                  <p className="min-w-0 flex-1 truncate text-right text-[11px] text-slate-500" title={match?.toss}>{match?.toss}</p>
                </div>

                {match?.inningsSummary && (
                  <div className="border-t border-white/10 bg-black/25 p-4 text-sm sm:px-6">
                    <p className="flex items-center gap-2 font-bold text-white">{I.sparkles(17)} AI innings summary</p>
                    <p className="mt-1 text-slate-200">{match.inningsSummary.text}</p>
                    <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-slate-300">
                      {(match.inningsSummary.highlights || []).map((h, i) => <li key={i}>{h}</li>)}
                    </ul>
                  </div>
                )}
                {user?.role === 'admin' && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-white/10 bg-black/25 px-4 py-3">
                    <button type="button" onClick={bowlOneBall} className="btn-primary px-3.5 py-2 text-xs">{I.bolt(14)} Admin: bowl next ball now</button>
                    <span className="text-[11px] text-slate-400">Simulator also bowls automatically every 2s.</span>
                  </div>
                )}
              </section>

              {/* ---- reference grid: commentary/chat/ask left, predictions/board right ---- */}
              <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
                <div className="min-w-0 space-y-4">
                  {/* commentary */}
                  <section className="card p-4 sm:p-5" aria-label="Ball-by-ball commentary">
                    <div className="flex items-center justify-between">
                      <h2 className="flex items-center gap-2.5 font-display text-base font-bold text-white">
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500/20 border border-emerald-300/30 text-emerald-300">{I.ball(18)}</span>
                        Ball-by-Ball Commentary
                      </h2>
                      <span className="text-[11px] font-semibold text-slate-500">{balls.length} balls</span>
                    </div>
                    {balls.length === 0 ? (
                      <p className="mt-4 rounded-xl border border-dashed border-white/15 bg-navy-900/60 px-4 py-8 text-center text-sm text-slate-400">Waiting for the first ball… the simulator bowls every 2 seconds.</p>
                    ) : (
                      <>
                        <ol className="mt-2 divide-y divide-white/5" aria-live="polite" aria-label="Latest balls">
                          {(showAllBalls ? [...balls].slice(-30) : [...balls].slice(-6)).reverse().map((b, idx) => {
                            const c = commBall(b);
                            const latest = idx === 0;
                            return (
                              <li key={b.seq} className={`anim-in flex items-center gap-3 rounded-xl px-2.5 py-3 transition hover:bg-white/[0.04] sm:gap-4 sm:px-3 ${latest ? 'border border-emerald-400/50 bg-emerald-400/[0.06]' : 'border border-transparent'}`}>
                                <span className="w-10 shrink-0 font-display text-sm font-extrabold tabular-nums text-white">{b.over}.{b.ball}</span>
                                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-black shadow-lg ${c.cls}`} aria-label={b.wicket ? 'wicket' : `${b.runs} runs`}>{c.text}</span>
                                <p className="min-w-0 flex-1 text-sm leading-snug text-slate-200">{b.commentary || b.text}</p>
                                <span className="hidden shrink-0 text-xs font-semibold tabular-nums text-slate-400 sm:block">Score: {b.score?.runs}/{b.score?.wickets}</span>
                              </li>
                            );
                          })}
                        </ol>
                        {balls.length > 6 && (
                          <button type="button" onClick={() => setShowAllBalls(v => !v)} aria-expanded={showAllBalls} className="mx-auto mt-2 flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-bold text-blue-300 transition hover:bg-white/5 hover:text-blue-200">
                            {showAllBalls ? 'Show less' : 'Show more'} <span aria-hidden="true" className={`transition-transform ${showAllBalls ? 'rotate-180' : ''}`}>⌄</span>
                          </button>
                        )}
                      </>
                    )}
                  </section>

                  {/* batting (compact, real scorecard data) */}
                  {currentBatting.length > 0 && (
                    <section className="card card-hover p-4 sm:p-5" aria-label={`Batting — ${battingTeam}`}>
                      <h2 className="flex items-center gap-2 font-display text-sm font-bold uppercase tracking-wide text-slate-300">
                        <span aria-hidden="true">{FLAG[battingTeam] || ''}</span> Batting · {battingTeam}
                      </h2>
                      <ul className="mt-2 grid gap-x-6 sm:grid-cols-2">
                        {currentBatting.slice(0, 6).map((s, idx) => (
                          <li key={s.name} className="flex items-center justify-between gap-3 border-b border-white/5 py-2.5">
                            <span className="flex min-w-0 items-center gap-2.5">
                              <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-bold text-white ${avatarColor(s.name)}`}>{initials(s.name)}</span>
                              <span className="truncate text-sm font-semibold text-slate-100">{s.name}
                                {idx === 0 && <span className="ml-2 rounded-full bg-emerald-400/15 border border-emerald-300/25 px-1.5 py-0.5 text-[9px] font-bold uppercase text-emerald-300">Top scorer</span>}
                                {s.out && <span className="ml-1.5 text-xs font-medium text-slate-500">(out)</span>}
                              </span>
                            </span>
                            <span className="shrink-0 text-right tabular-nums">
                              <span className="font-display text-base font-extrabold text-white">{s.runs}</span>
                              <span className="text-xs text-slate-400"> ({s.balls})</span>
                              <span className="block text-[10px] text-slate-500">SR {s.balls ? Math.round((s.runs / s.balls) * 100) : 0} · 4s {s.fours} · 6s {s.sixes}</span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {/* fan chat + ask mini panels */}
                  <div className="grid items-stretch gap-4 sm:grid-cols-2">
                    {renderChatMini()}
                    {renderAskMini()}
                  </div>
                </div>

                <div className="min-w-0 space-y-4 lg:sticky lg:top-4">
                  {renderPredictionCard()}
                  {renderLeaderboardCard(5, true)}
                  <button
                    type="button" onClick={() => setTab('ask')}
                    className="stadium-promo group relative block h-40 w-full overflow-hidden rounded-2xl border border-white/10 shadow-card transition duration-300 hover:-translate-y-0.5 hover:border-emerald-400/40 hover:shadow-glow"
                    aria-label="Open Ask the Match — live cricket powered by AI"
                  >
                    <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4">
                      <span className="text-amber-300 drop-shadow-[0_4px_16px_rgba(245,158,11,.55)] transition-transform duration-300 group-hover:scale-125">{I.trophy(46)}</span>
                      <span className="text-center font-display text-lg font-extrabold leading-tight text-white drop-shadow-[0_2px_10px_rgba(0,0,0,.85)]">Live Cricket<br />Powered by AI</span>
                    </span>
                  </button>
                  <p className="px-1 text-center text-[11px] leading-relaxed text-slate-500">Every ball is stored with a sequence number — reconnect any time and you replay exactly the balls you missed, in order.</p>
                </div>
              </div>
            </>
          )}

          {/* ============================ LEADERBOARD ============================ */}
          {tab === 'leaderboard' && (
            <div className="mx-auto grid max-w-5xl items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
              <div className="min-w-0">{renderLeaderboardCard(15)}</div>
              <div className="min-w-0 space-y-4">
                {renderMyPredictions()}
                <section className="card p-5 text-sm leading-relaxed text-slate-300" aria-label="Scoring rules">
                  <h3 className="flex items-center gap-2 font-display font-bold text-white">{I.info(17)} Scoring rules</h3>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-400">
                    <li>Exact bucket: <strong className="text-emerald-300">10 pts</strong></li>
                    <li>Adjacent bucket: <strong className="text-emerald-300">3 pts</strong></li>
                    <li>One prediction per fan per over, locked at the first ball.</li>
                  </ul>
                  {!user && <button type="button" onClick={() => setAuthOpen(true)} className="btn-primary mt-4">Login to play</button>}
                </section>
              </div>
            </div>
          )}

          {/* ============================ CHAT ============================ */}
          {tab === 'chat' && (
            <section className="card mx-auto flex max-w-3xl flex-col overflow-hidden" aria-label="Fan chat" style={{ height: 'calc(100dvh - 210px)', minHeight: 380 }}>
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-3.5 sm:px-5">
                <h2 className="flex items-center gap-2 font-display text-base font-bold text-white">{I.chat(19)} Fan chat <LiveBadge small /></h2>
                <span className="text-[11px] font-medium text-slate-500">AI-moderated · 5 msgs / 10s</span>
              </div>
              <div className="flex flex-1 flex-col gap-3 overflow-y-auto scroll-thin p-4 sm:p-5" aria-live="polite">
                {chat.length === 0 && <p className="py-10 text-center text-sm text-slate-400">No messages yet — say hello to fellow fans. (Abuse is blocked by AI moderation; 5 msgs / 10s limit.)</p>}
                {renderChatMessages(chat.slice(-100))}
                <div ref={chatEndRef} />
              </div>
              {chatError && <p role="alert" className="mx-4 mb-2 rounded-xl border border-red-400/30 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-200">{chatError}</p>}
              <form onSubmit={sendChat} className="flex gap-2 border-t border-white/10 p-3.5 sm:p-4">
                <label htmlFor="chat-input" className="sr-only">Chat message</label>
                <input
                  id="chat-input" value={chatText} onChange={e => setChatText(e.target.value)} maxLength={500}
                  placeholder={user ? 'Message fellow fans…' : 'Login to join the chat'}
                  className="input-dark min-w-0 flex-1"
                />
                <button type="submit" disabled={chatBusy || !chatText.trim()} aria-label="Send message" className="btn-primary shrink-0 px-3.5">{chatBusy ? '…' : <>{I.send(17)}<span className="hidden sm:inline">Send</span></>}</button>
              </form>
            </section>
          )}

          {/* ============================ ASK ============================ */}
          {tab === 'ask' && (
            <div className="mx-auto grid max-w-5xl items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
              <section className="card flex flex-col overflow-hidden" aria-label="Ask the Match" style={{ height: 'calc(100dvh - 210px)', minHeight: 380 }}>
                <div className="flex items-center gap-3 border-b border-white/10 px-4 py-3.5 sm:px-5">
                  <span aria-hidden="true" className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-violet-600 text-white shadow-lg shadow-blue-950/60">{I.sparkles(20)}</span>
                  <div>
                    <h2 className="font-display text-base font-bold leading-tight text-white">Ask the Match</h2>
                    <p className="text-[11px] text-emerald-300">{connected ? 'Online · grounded in live data' : 'Reconnecting…'}</p>
                  </div>
                </div>

                <div className="flex flex-1 flex-col gap-3 overflow-y-auto scroll-thin p-4 sm:p-5" aria-live="polite">
                  {answers.length === 0 && (
                    <div className="anim-in flex items-start gap-2.5">
                      <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-500 text-white shadow-lg shadow-blue-950/60">{I.sparkles(16)}</span>
                      <p className="max-w-[85%] rounded-2xl rounded-bl-md border border-white/10 bg-white/5 px-3.5 py-2.5 text-sm leading-relaxed text-slate-200">
                        Ask me anything about this match — top scorer, run rate, wickets left. I answer only from the stored ball-by-ball data, and I&apos;ll say so if I can&apos;t.
                      </p>
                    </div>
                  )}
                  {answers.map((qa, i) => (
                    <div key={i} className="anim-in space-y-2.5">
                      <p className="ml-auto w-fit max-w-[88%] rounded-2xl rounded-br-md bg-gradient-to-br from-violet-500 to-purple-700 px-3.5 py-2.5 text-sm text-white shadow-lg shadow-violet-950/50">{qa.q}</p>
                      <div className="flex items-start gap-2.5">
                        <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-500 text-white shadow-lg shadow-blue-950/60">{I.sparkles(16)}</span>
                        <p className="w-fit max-w-[85%] rounded-2xl rounded-bl-md border border-white/10 bg-white/5 px-3.5 py-2.5 text-sm leading-relaxed text-slate-100">{qa.a}</p>
                      </div>
                      {i === answers.length - 1 && (
                        <div className="flex pl-11">
                          <button type="button" onClick={() => copyAnswer(qa.a)} aria-label="Copy answer" className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] font-semibold text-slate-300 transition hover:border-emerald-400/40 hover:text-emerald-200">
                            {copied ? <>{I.check(13)} Copied</> : <>{I.copy(13)} Copy</>}
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                  {askBusy && <p className="flex items-center gap-2 text-sm text-slate-400"><span className="live-dot h-2 w-2 rounded-full bg-violet-400" /> Checking the scorecard…</p>}
                  <div ref={askEndRef} />
                </div>

                <div className="border-t border-white/10 p-3.5 sm:p-4">
                  <div className="no-scrollbar mb-3 flex gap-1.5 overflow-x-auto pb-0.5">
                    {ASK_SUGGESTIONS.map(s => (
                      <button key={s} type="button" onClick={() => askQuestion(s)} className="shrink-0 rounded-full border border-violet-300/25 bg-violet-400/10 px-3 py-1.5 text-xs font-semibold text-violet-200 transition hover:bg-violet-400/20">{s}</button>
                    ))}
                  </div>
                  <form onSubmit={e => { e.preventDefault(); askQuestion(); }} className="flex gap-2">
                    <label htmlFor="ask-input" className="sr-only">Your question about the match</label>
                    <input
                      id="ask-input" value={question} onChange={e => setQuestion(e.target.value)} maxLength={300}
                      placeholder="Ask anything about the match…"
                      className="input-dark min-w-0 flex-1"
                    />
                    <button type="submit" disabled={askBusy || !question.trim()} aria-label="Ask" className="btn-primary shrink-0 px-3.5">{askBusy ? '…' : <>{I.send(17)}<span className="hidden sm:inline">Ask</span></>}</button>
                  </form>
                </div>
              </section>

              <aside className="card p-5" aria-label="About Ask the Match">
                <h3 className="flex items-center gap-2 font-display text-sm font-bold text-white">{I.chart(17)} Grounded answers</h3>
                <p className="mt-2 text-xs leading-relaxed text-slate-400">Every number comes from the stored balls of this match (score, batting stats, last balls). Questions the data can&apos;t answer get an honest refusal — never an invented stat.</p>
                <div className="mt-4 space-y-2.5 text-sm">
                  <div className="flex justify-between rounded-xl border border-white/10 bg-navy-900/60 px-3.5 py-2.5">
                    <span className="text-slate-400">Current score</span>
                    <strong className="tabular-nums text-white">{score.runs ?? 0}/{score.wickets ?? 0} ({score.overs ?? '0.0'})</strong>
                  </div>
                  <div className="flex justify-between rounded-xl border border-white/10 bg-navy-900/60 px-3.5 py-2.5">
                    <span className="text-slate-400">Top scorer</span>
                    <strong className="max-w-[55%] truncate text-white">{currentBatting[0] ? `${currentBatting[0].name.split(' ').slice(-1)[0]} · ${currentBatting[0].runs}` : '—'}</strong>
                  </div>
                  <div className="flex justify-between rounded-xl border border-white/10 bg-navy-900/60 px-3.5 py-2.5">
                    <span className="text-slate-400">Balls bowled</span>
                    <strong className="tabular-nums text-white">{balls.length}</strong>
                  </div>
                </div>
              </aside>
            </div>
          )}

          <footer className="pt-2 text-center text-[11px] leading-relaxed text-slate-500">
            Krikbuzz Live · Demo match India vs Australia (auto-simulated, a ball every 2s) · Scores update live over WebSocket with sequence-numbered replay.
          </footer>
        </main>
      </div>

      {/* ================= mobile bottom nav ================= */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-navy-900/95 backdrop-blur md:hidden" aria-label="Sections">
        <div className="grid grid-cols-4">
          {NAV.map(item => {
            const active = tab === item.id;
            return (
              <button
                key={item.id} type="button" onClick={() => setTab(item.id)} aria-current={active ? 'page' : undefined}
                className={`relative flex flex-col items-center gap-1 py-2.5 text-[10px] font-bold transition ${active ? 'text-blue-300' : 'text-slate-400 hover:text-white'}`}
              >
                {active && <span className="absolute inset-x-8 top-0 h-0.5 rounded-full bg-blue-400" aria-hidden="true" />}
                <span className="relative">{item.icon(21)}
                  {item.badge != null && <span className="absolute -right-3 -top-1 rounded-full bg-emerald-500 px-1 text-[8px] font-black text-white">{item.badge > 99 ? '99+' : item.badge}</span>}
                </span>
                {item.short}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Toast */}
      {toast && (
        <div role="status" className="anim-in fixed bottom-20 left-1/2 z-50 w-[92%] max-w-md -translate-x-1/2 rounded-2xl border border-emerald-300/30 bg-navy-800/95 px-4 py-3 text-center text-sm font-medium text-white shadow-2xl backdrop-blur md:bottom-6">
          {toast}
        </div>
      )}

      {/* Auth modal */}
      {authOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center" role="dialog" aria-modal="true" aria-label="Login or sign up">
          <div className="anim-in w-full max-w-sm rounded-3xl border border-white/10 bg-navy-850 p-5 shadow-2xl sm:p-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-lg font-extrabold text-white">{authMode === 'signup' ? 'Create account' : 'Welcome back'}</h2>
                <p className="text-xs text-slate-400">Join Krikbuzz Live in seconds.</p>
              </div>
              <button type="button" aria-label="Close" onClick={() => setAuthOpen(false)} className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-slate-300 transition hover:bg-white/10">✕</button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-navy-900/80 p-1" role="tablist" aria-label="Auth mode">
              {['login', 'signup'].map(m => (
                <button key={m} type="button" role="tab" aria-selected={authMode === m} onClick={() => { setAuthMode(m); setAuthError(''); }}
                  className={`rounded-lg py-2 text-sm font-semibold capitalize transition ${authMode === m ? 'bg-gradient-to-r from-blue-500 to-blue-600 text-white shadow-lg shadow-blue-950/50' : 'text-slate-400 hover:text-white'}`}>
                  {m === 'login' ? 'Login' : 'Sign up'}
                </button>
              ))}
            </div>
            <form onSubmit={handleAuth} className="mt-4 space-y-3">
              {authMode === 'signup' && (
                <div>
                  <label htmlFor="auth-name" className="text-xs font-semibold text-slate-300">Name</label>
                  <input id="auth-name" required value={authForm.name} onChange={e => setAuthForm({ ...authForm, name: e.target.value })} className="input-dark mt-1" placeholder="Your name" autoComplete="name" />
                </div>
              )}
              <div>
                <label htmlFor="auth-email" className="text-xs font-semibold text-slate-300">Email</label>
                <input id="auth-email" type="email" required value={authForm.email} onChange={e => setAuthForm({ ...authForm, email: e.target.value })} className="input-dark mt-1" placeholder="you@example.com" autoComplete="email" />
              </div>
              <div>
                <label htmlFor="auth-password" className="text-xs font-semibold text-slate-300">Password</label>
                <input id="auth-password" type="password" required minLength={6} value={authForm.password} onChange={e => setAuthForm({ ...authForm, password: e.target.value })} className="input-dark mt-1" placeholder="At least 6 characters" autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'} />
              </div>
              {authError && <p role="alert" className="rounded-xl border border-red-400/30 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-200">{authError}</p>}
              <button type="submit" className="btn-primary w-full py-3">{authMode === 'signup' ? 'Create account' : 'Login'}</button>
            </form>
            <p className="mt-3 text-center text-[11px] leading-relaxed text-slate-500">
              Roles are enforced on the server: the first account is the admin (can bowl balls via the simulator API); everyone else is a fan.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
