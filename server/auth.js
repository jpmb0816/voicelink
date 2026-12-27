'use strict';
const crypto = require('crypto');
const cookie = require('cookie');
const { q, enc, dec } = require('./db');

const TTL = 30 * 864e5;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function hashPass(p) {
  const salt = crypto.randomBytes(16);
  return salt.toString('hex') + ':' + crypto.scryptSync(p, salt, 64).toString('hex');
}
function checkPass(p, stored) {
  const [salt, h] = (stored || '0:0').split(':');
  const a = crypto.scryptSync(p, Buffer.from(salt, 'hex'), 64), b = Buffer.from(h, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const DUMMY = hashPass('dummy-password');

function deviceName(ua = '') {
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const o = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Unknown';
  return `${b} on ${o}`;
}

function createSession(res, req, accountId) {
  const tok = crypto.randomBytes(32).toString('base64url');
  q('INSERT INTO sessions(hash,account_id,device,expires,ip,created,last_seen) VALUES(?,?,?,?,?,?,?)').run(sha(tok), accountId, deviceName(req.headers['user-agent']), Date.now() + TTL, String(req.ip || req.socket.remoteAddress || '').slice(0, 64), Date.now(), Date.now());
  res.setHeader('Set-Cookie', cookie.stringifySetCookie({ name: 'vl', value: tok, httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/', maxAge: TTL / 1000 }));
}
function readSession(req) {
  const tok = cookie.parseCookie(req.headers.cookie || '').vl;
  if (!tok) return null;
  const r = q(`SELECT s.rowid sid, s.hash, s.device, s.last_seen, a.id, a.created, a.username, a.role, a.status, a.totp IS NOT NULL tfa FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.hash=? AND s.expires>?`).get(sha(tok), Date.now());
  if (r && Date.now() - (r.last_seen || 0) > 6e4) q('UPDATE sessions SET last_seen=? WHERE hash=?').run(Date.now(), r.hash);
  return r && r.status === 'active' ? r : null;
}
function destroySession(req, res) {
  const tok = cookie.parseCookie(req.headers.cookie || '').vl;
  if (tok) q('DELETE FROM sessions WHERE hash=?').run(sha(tok));
  res.setHeader('Set-Cookie', cookie.stringifySetCookie({ name: 'vl', value: '', httpOnly: true, sameSite: 'strict', path: '/', maxAge: 0 }));
}

// Simple fixed-window limiter
const hits = new Map();
function limited(key, max = 10, win = 15 * 6e4) {
  const now = Date.now(), h = hits.get(key);
  if (!h || h.t < now) { hits.set(key, { n: 1, t: now + win }); return false; }
  return ++h.n > max;
}
setInterval(() => { const n = Date.now(); for (const [k, v] of hits) if (v.t < n) hits.delete(k); q('DELETE FROM sessions WHERE expires<?').run(n); }, 6e5).unref();

// ---- TOTP (RFC 6238, SHA1, 6 digits, 30 s) ----
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32enc = (buf) => { let bits = '', out = ''; for (const b of buf) bits += b.toString(2).padStart(8, '0'); for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)]; return out; };
const b32dec = (s) => { let bits = ''; for (const ch of s.replace(/=+$/, '')) bits += B32.indexOf(ch).toString(2).padStart(5, '0'); const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(out); };
function hotp(secret, step) { const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(step)); const hm = crypto.createHmac('sha1', b32dec(secret)).update(c).digest(), o = hm[19] & 15; return String((hm.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0'); }
const newTotpSecret = () => b32enc(crypto.randomBytes(20));
// Returns matched step or null (window ±1)
function totpCheck(secret, code, last = 0) {
  if (!/^\d{6}$/.test(String(code))) return null;
  const now = Math.floor(Date.now() / 30000);
  for (const st of [now - 1, now, now + 1]) if (st > last && crypto.timingSafeEqual(Buffer.from(hotp(secret, st)), Buffer.from(String(code)))) return st;
  return null;
}
// Verify 2FA for account row (with totp/totp_last/recovery). Consumes recovery codes / step.
function verify2fa(a, code) {
  code = String(code || '').trim().replace(/\s/g, '');
  const st = totpCheck(dec(a.totp), code, a.totp_last || 0);
  if (st) { q('UPDATE accounts SET totp_last=? WHERE id=?').run(st, a.id); return true; }
  const rec = JSON.parse(a.recovery || '[]'), h = sha(code.toLowerCase().replace('-', '')), i = rec.indexOf(h);
  if (/^[a-z0-9]{4}-?[a-z0-9]{4}$/i.test(code) && i >= 0) { rec.splice(i, 1); q('UPDATE accounts SET recovery=? WHERE id=?').run(JSON.stringify(rec), a.id); return 'recovery'; }
  return false;
}
const newRecovery = () => Array.from({ length: 8 }, () => { const s = crypto.randomBytes(5).toString('hex').slice(0, 8); return s.slice(0, 4) + '-' + s.slice(4); });
const peek = (key) => { const h = hits.get(key); return h && h.t > Date.now() ? h.n : 0; };
module.exports = { sha, newTotpSecret, totpCheck, verify2fa, newRecovery, peek, hashPass, checkPass, DUMMY, createSession, readSession, destroySession, limited };
