'use strict';
/** JWT auth + role enforcement (M1). Roles: fan | admin. */
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const store = require('./store');

const SECRET = process.env.JWT_SECRET || 'dev-only-change-me-secret';
if (!process.env.JWT_SECRET) console.warn('[auth] JWT_SECRET not set — using a dev default. Set it in production.');

async function hashPassword(pw) { return bcrypt.hash(pw, 10); }
async function verifyPassword(pw, hash) { return bcrypt.compare(pw, hash); }

function signToken(user) {
  return jwt.sign(
    { sub: user.id, id: user.id, email: user.email, role: user.role, name: user.name },
    SECRET, { expiresIn: '7d' },
  );
}

function publicUser(user) {
  return { id: user.id, email: user.email, name: user.name, role: user.role };
}

/**
 * Decide the role for a new signup, server-side (never trust the client):
 *  - the FIRST account becomes admin (this is how the demo/evaluator gets an
 *    admin to call POST /simulate, and it is documented in the README);
 *  - emails listed in ADMIN_EMAILS are admin;
 *  - everyone else is a fan, whatever `role` the client sent.
 */
function roleForSignup(email) {
  const admins = (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (store.userCount() === 0) return 'admin';
  if (admins.includes(String(email).toLowerCase())) return 'admin';
  return 'fan';
}

/** Required auth. Sets req.user = {id,email,name,role}. */
function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Missing Bearer token. Please log in.' });
  try {
    const payload = jwt.verify(token, SECRET);
    const user = store.userById(payload.sub || payload.id);
    if (!user) return res.status(401).json({ error: 'User no longer exists.' });
    req.user = publicUser(user);
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token.' });
  }
}

/** Optional auth (public reads like "ask" still work without a token). */
function optionalAuth(req, res, next) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    try {
      const payload = jwt.verify(header.slice(7), SECRET);
      const user = store.userById(payload.sub || payload.id);
      if (user) req.user = publicUser(user);
    } catch { /* ignore — treat as anonymous */ }
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin only. Fans cannot run the simulator.' });
  }
  next();
}

module.exports = { hashPassword, verifyPassword, signToken, publicUser, roleForSignup, requireAuth, optionalAuth, requireAdmin };
