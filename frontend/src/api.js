// API client. In dev everything is same-origin via the Vite proxy; in
// production VITE_API_URL points at the deployed backend.
const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export function apiUrl(path) { return `${API_BASE}${path}`; }

export function wsUrl(matchId, since) {
  const configured = import.meta.env.VITE_WS_URL;
  const base = configured
    ? configured.replace(/\/$/, '')
    : `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}`;
  return `${base}/ws?matchId=${encodeURIComponent(matchId)}&since=${since || 0}`;
}

export async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(apiUrl(path), {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON error body */ }
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}
