'use strict';
/**
 * WebSocket hub (M3).
 *
 * Contract:  ws://host/ws?matchId=demo&since=<seq>
 *  - On connect we immediately replay every stored ball with seq > since,
 *    in order, THEN stream live balls. Reconnecting clients therefore catch
 *    up without missing a ball — no client-side merging needed.
 *  - Every ball message: {type:'ball', seq, ...ballFields} with a strictly
 *    increasing integer seq.
 *  - Chat / prediction / summary events use other `type` values.
 *
 * Scaling (G1, 100k fans): this hub keeps clients in a Map per match.
 * With 2+ instances, publish each event once to Redis and let every
 * instance fan out to its local sockets (see ARCHITECTURE.md). Replay is
 * served from the store, so fetched-once balls stay consistent.
 */
const { WebSocketServer } = require('ws');
const store = require('./store');

const clientsByMatch = new Map(); // matchId -> Set<ws>

function attachWebSocket(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, 'http://localhost');
    const matchId = url.searchParams.get('matchId') || 'demo';
    const since = parseInt(url.searchParams.get('since') || '0', 10) || 0;
    const match = store.getMatch(matchId);

    if (!match) {
      ws.send(JSON.stringify({ type: 'error', error: `Unknown matchId: ${matchId}` }));
      ws.close(4404, 'unknown match');
      return;
    }

    if (!clientsByMatch.has(matchId)) clientsByMatch.set(matchId, new Set());
    clientsByMatch.get(matchId).add(ws);
    ws._matchId = matchId;

    // 1) Replay missed balls first (in order), 2) live balls follow.
    for (const ball of store.ballsSince(match, since)) {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(ball));
    }
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify({ type: 'synced', matchId, lastSeq: store.lastSeq, score: store.scoreboard(match) }));
    }

    ws.on('close', () => clientsByMatch.get(matchId)?.delete(ws));
    ws.on('error', () => clientsByMatch.get(matchId)?.delete(ws));
    ws.on('ping', () => ws.pong());
  });

  return wss;
}

/** Fan one message out to every socket watching this match. Called by simulator/routes. */
function broadcast(matchId, message) {
  const set = clientsByMatch.get(matchId);
  if (!set || set.size === 0) return;
  const payload = JSON.stringify(message);
  for (const ws of set) {
    if (ws.readyState === ws.OPEN) {
      try { ws.send(payload); } catch { /* drop dead sockets quietly */ }
    }
  }
}

module.exports = { attachWebSocket, broadcast };
