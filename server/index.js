'use strict';
process.removeAllListeners('warning');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const DEMO = process.env.DEMO === '1' || process.argv.includes('--demo');
// Set defaults before loading modules that open the database or clear caches.
if (DEMO) {
  process.env.VL_DATA ||= path.join(__dirname, '..', 'demo-data');
  process.env.HOST ||= '127.0.0.1';
}
const express = require('express');
const multer = require('multer');
const { q, enc, dec, getSetting, setSetting, DATA, RIGHTS, PRESETS } = require('./db');
const A = require('./auth');
const { Hub, sameOrigin } = require('./hub');
const { Bot } = require('./bot');
require('./music'); // clears the temporary cache at startup
const tts = require('./tts');
const sched = require('./scheduler');
const backup = require('./backup');
const QR = require('qrcode');
const integ = require('./integrations');
const audit = require('./audit');
const boards = require('./boards');
const clips = require('./clips');
const peers = require('./peers');

const PORT = Number(process.env.PORT) || 3051;

const hub = new Hub();
const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY);

app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https://cdn.discordapp.com https://media.discordapp.net https://i.ytimg.com; media-src 'self' blob: https://cdn.discordapp.com https://cdn.freesound.org https://www.myinstants.com; connect-src 'self'; style-src 'self'; script-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()', 'Cross-Origin-Opener-Policy': 'same-origin',
  });
  if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});
// Gzip the panel's text files (app.js ~210 KB -> ~55 KB). Compressed once per file version and kept in memory; ETag revalidation as before.
const GZ = new Map();
app.use((req, res, next) => {
  if ((req.method !== 'GET' && req.method !== 'HEAD') || !/^\/[\w-]+\.(js|css|svg|webmanifest)$/.test(req.path) || !/\bgzip\b/.test(req.headers['accept-encoding'] || '')) return next();
  const f = path.join(__dirname, '..', 'public', req.path.slice(1)); let st; try { st = fs.statSync(f); } catch { return next(); }
  const tag = `W/"gz-${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`; let e = GZ.get(f);
  if (!e || e.tag !== tag) { e = { tag, body: require('zlib').gzipSync(fs.readFileSync(f), { level: 9 }) }; GZ.set(f, e); }
  res.set({ 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding', ETag: tag, 'Cache-Control': 'public, max-age=0' }).type(path.extname(f));
  if (req.headers['if-none-match'] === tag) return res.status(304).end();
  res.send(e.body);
});
app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html', maxAge: 0 } /* always revalidate (ETag), so a fix reaches every browser on the next load */));
app.use('/api/v1', integ.v1(hub));
require('./appapi').routes(app, hub); // desktop soundboard app (Bearer tokens)
peers.peerRoutes(app); // linked devices call /api/peer/* (no browser, token auth)
app.use('/api', express.json({ limit: '32kb' }), (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.method !== 'GET') { // CSRF: same-origin only
    if (!sameOrigin(req)) return res.status(403).json({ error: 'Bad origin.' });
  }
  req.acct = A.readSession(req);
  if (req.acct) return audit.als.run({ source: 'web', accountId: req.acct.id, actor: req.acct.username, device: req.acct.device, ip: ip(req), action: (req.method + ' ' + req.path.replace(/\d+/g, ':id')).slice(0, 40) }, next);
  next();
});
const ip = (req) => req.ip || req.socket.remoteAddress;
const need = (req, res, next) => (req.acct ? next() : res.status(401).json({ error: 'Sign in first.' }));
const admin = (req, res, next) => (req.acct?.role === 'admin' ? next() : res.status(403).json({ error: 'Admins only.' }));
const wrap = (fn) => (req, res) => Promise.resolve().then(() => fn(req, res)).catch((e) => res.status(e.status || 400).json({ error: e.message }));
const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });
const USER_RE = /^[a-zA-Z0-9_.-]{3,32}$/;
const count = () => q('SELECT COUNT(*) n FROM accounts').get().n;

// ---- auth ----
app.get('/api/config', (req, res) => res.json({ registration: getSetting('registration', '0') === '1' || count() === 0, firstRun: count() === 0, demo: DEMO }));
app.get('/api/me', (req, res) => res.json(req.acct ? { id: req.acct.id, created: req.acct.created, username: req.acct.username, role: req.acct.role, device: req.acct.device, tfa: !!req.acct.tfa } : null));
app.post('/api/register', wrap((req, res) => {
  if (A.limited('reg:' + ip(req), 5)) throw fail('Too many attempts. Try later.', 429);
  const first = count() === 0;
  if (!first && getSetting('registration', '0') !== '1') throw fail('Registration is closed.', 403);
  const { username, password } = req.body || {};
  if (!USER_RE.test(username || '')) throw fail('Username: 3–32 letters, numbers, _ . -');
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) throw fail('Password must be 8–128 characters.');
  if (q('SELECT 1 FROM accounts WHERE username=?').get(username)) throw fail('Username is taken.');
  const status = first || getSetting('approval', '1') !== '1' ? 'active' : 'pending';
  const r = q('INSERT INTO accounts(username,pass,role,status,created) VALUES(?,?,?,?,?)').run(username, A.hashPass(password), first ? 'admin' : 'user', status, Date.now());
  if (status === 'active') A.createSession(res, req, Number(r.lastInsertRowid));
  res.json({ ok: true, pending: status === 'pending' });
}));
app.post('/api/login', wrap((req, res) => {
  const { username, password } = req.body || {};
  if (A.limited('login:' + ip(req)) || A.limited('user:' + String(username).toLowerCase())) throw fail('Too many attempts. Try again in 15 minutes.', 429);
  const a = USER_RE.test(username || '') && q('SELECT id,pass,status,totp,totp_last,recovery FROM accounts WHERE username=?').get(username);
  const ok = A.checkPass(String(password || ''), a ? a.pass : A.DUMMY) && a;
  if (!ok) { audit.write(null, `Failed sign-in for "${String(username).slice(0, 32)}"`, { source: 'web', actor: String(username).slice(0, 32), ip: ip(req), action: 'auth.fail' }); throw fail('Wrong username or password.', 401); }
  if (a.status === 'pending') throw fail('Your account is waiting for admin approval.', 403);
  if (a.status !== 'active') throw fail('This account is disabled.', 403);
  if (a.totp) {
    if (!req.body.code) return res.json({ need2fa: true });
    const v = A.verify2fa(a, req.body.code);
    if (!v) { audit.write(null, `Wrong 2FA code for "${username}"`, { source: 'web', accountId: a.id, actor: username, ip: ip(req), action: 'auth.2fa_fail' }); throw fail('Wrong code. Try again.', 401); }
    if (v === 'recovery') audit.write(null, `${username} used a recovery code`, { source: 'web', accountId: a.id, actor: username, ip: ip(req), action: 'auth.recovery' });
  }
  A.createSession(res, req, a.id); audit.write(null, `${username} signed in`, { source: 'web', accountId: a.id, actor: username, ip: ip(req), device: req.headers['user-agent']?.slice(0, 60), action: 'auth.login' }); res.json({ ok: true });
}));
app.post('/api/logout', (req, res) => { A.destroySession(req, res); res.json({ ok: true }); });
app.post('/api/password', need, wrap((req, res) => {
  const { current, password } = req.body || {};
  const a = q('SELECT pass FROM accounts WHERE id=?').get(req.acct.id);
  if (!A.checkPass(String(current || ''), a.pass)) throw fail('Current password is wrong.');
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) throw fail('Password must be 8–128 characters.');
  q('UPDATE accounts SET pass=? WHERE id=?').run(A.hashPass(password), req.acct.id);
  hub.kickSessions(q('SELECT hash FROM sessions WHERE account_id=? AND hash<>?').all(req.acct.id, req.acct.hash).map((r) => r.hash));
  q('DELETE FROM sessions WHERE account_id=? AND hash<>?').run(req.acct.id, req.acct.hash);
  audit.write(null, `${req.acct.username} changed password`, { action: 'auth.password' });
  res.json({ ok: true });
}));

// ---- sessions ----
app.get('/api/sessions', need, (req, res) => res.json(q('SELECT rowid sid,device,ip,created,last_seen,hash FROM sessions WHERE account_id=? AND expires>? ORDER BY last_seen DESC').all(req.acct.id, Date.now()).map(({ hash, ...s }) => ({ ...s, current: hash === req.acct.hash }))));
app.delete('/api/sessions/:sid', need, (req, res) => {
  const s = q('SELECT hash FROM sessions WHERE rowid=? AND account_id=?').get(Number(req.params.sid), req.acct.id);
  if (s && s.hash !== req.acct.hash) { hub.kickSessions([s.hash]); q('DELETE FROM sessions WHERE hash=?').run(s.hash); audit.write(null, `${req.acct.username} signed out a device`, { action: 'auth.revoke' }); }
  res.json({ ok: true });
});
app.delete('/api/sessions', need, (req, res) => {
  const rows = q('SELECT hash FROM sessions WHERE account_id=? AND hash<>?').all(req.acct.id, req.acct.hash);
  hub.kickSessions(rows.map((r) => r.hash)); q('DELETE FROM sessions WHERE account_id=? AND hash<>?').run(req.acct.id, req.acct.hash);
  audit.write(null, `${req.acct.username} signed out all other devices`, { action: 'auth.revoke_all' }); res.json({ ok: true, count: rows.length });
});

// ---- two-factor ----
const pending2fa = new Map();
app.post('/api/2fa/setup', need, wrap(async (req, res) => {
  if (req.acct.tfa) throw fail('Two-factor is already on.');
  const secret = A.newTotpSecret(); pending2fa.set(req.acct.id, { secret, exp: Date.now() + 6e5 });
  const uri = `otpauth://totp/VoiceLink:${encodeURIComponent(req.acct.username)}?secret=${secret}&issuer=VoiceLink`;
  res.json({ secret, qr: await QR.toDataURL(uri, { margin: 1, width: 220 }) });
}));
app.post('/api/2fa/enable', need, wrap((req, res) => {
  const p = pending2fa.get(req.acct.id); if (!p || p.exp < Date.now()) throw fail('Setup expired. Start again.');
  if (A.limited('2fa:' + req.acct.id, 10)) throw fail('Too many attempts.', 429);
  const st = A.totpCheck(p.secret, String(req.body?.code || '').trim()); if (!st) throw fail('Code does not match. Check the time on your phone.');
  const codes = A.newRecovery();
  q('UPDATE accounts SET totp=?, totp_last=?, recovery=? WHERE id=?').run(enc(p.secret), st, JSON.stringify(codes.map((c) => A.sha(c.replace('-', '')))), req.acct.id);
  pending2fa.delete(req.acct.id); audit.write(null, `${req.acct.username} turned on two-factor`, { action: 'auth.2fa_on' });
  res.json({ recovery: codes });
}));
app.post('/api/2fa/disable', need, wrap((req, res) => {
  if (A.limited('2fa:' + req.acct.id, 10)) throw fail('Too many attempts.', 429);
  const a = q('SELECT id,pass,totp,totp_last,recovery FROM accounts WHERE id=?').get(req.acct.id);
  if (!a.totp) throw fail('Two-factor is off.');
  if (!A.checkPass(String(req.body?.password || ''), a.pass) || !A.verify2fa(a, req.body?.code)) throw fail('Wrong password or code.');
  q('UPDATE accounts SET totp=NULL, totp_last=NULL, recovery=NULL WHERE id=?').run(a.id);
  audit.write(null, `${req.acct.username} turned off two-factor`, { action: 'auth.2fa_off' }); res.json({ ok: true });
}));

// ---- admin ----
app.get('/api/admin', need, admin, (req, res) => res.json({
  settings: { registration: getSetting('registration', '0') === '1', approval: getSetting('approval', '1') === '1' },
  accounts: q(`SELECT a.id,a.username,a.role,a.status,a.created,a.totp IS NOT NULL tfa,(SELECT COUNT(*) FROM bots b WHERE b.owner_id=a.id) bots FROM accounts a ORDER BY a.id`).all()
    .map((a) => ({ ...a, online: hub.accountOnline(a.id) })),
  network: peers.netInfo(),
}));
peers.adminRoutes(app, { need, admin, wrap, fail }); // Admin → This device, Profiles, Linked devices
app.put('/api/admin/settings', need, admin, (req, res) => {
  const b = req.body || {};
  if ('registration' in b) setSetting('registration', b.registration ? 1 : 0);
  if ('approval' in b) setSetting('approval', b.approval ? 1 : 0);
  audit.write(null, `Sign-up settings changed: ${JSON.stringify({ registration: b.registration, approval: b.approval })}`, { action: 'admin.settings' });
  res.json({ ok: true });
});
const lastAdminGuard = (id, role, status) => {
  const t = q('SELECT role,status FROM accounts WHERE id=?').get(id); if (!t) throw fail('Not found.', 404);
  const admins = q("SELECT COUNT(*) n FROM accounts WHERE role='admin' AND status='active'").get().n;
  if (t.role === 'admin' && t.status === 'active' && admins <= 1 && (role === 'user' || (status && status !== 'active') || role === null)) throw fail('Keep at least one active admin.');
};
app.patch('/api/admin/accounts/:id', need, admin, wrap((req, res) => {
  const id = Number(req.params.id), { role, status, reset2fa } = req.body || {};
  if (reset2fa) { q('UPDATE accounts SET totp=NULL, totp_last=NULL, recovery=NULL WHERE id=?').run(id); audit.write(null, `Reset two-factor for ${q('SELECT username FROM accounts WHERE id=?').get(id)?.username}`, { action: 'admin.2fa_reset' }); return res.json({ ok: true }); }
  if (role && !['admin', 'user'].includes(role)) throw fail('Bad role.');
  if (status && !['active', 'disabled', 'pending'].includes(status)) throw fail('Bad status.');
  lastAdminGuard(id, role, status);
  const tn = q('SELECT username FROM accounts WHERE id=?').get(id)?.username;
  audit.write(null, `Account ${tn}: ${[role && 'role ' + role, status && 'status ' + status].filter(Boolean).join(', ')}`, { action: 'admin.account' });
  if (role) q('UPDATE accounts SET role=? WHERE id=?').run(role, id);
  if (status) { q('UPDATE accounts SET status=? WHERE id=?').run(status, id); if (status !== 'active') { q('DELETE FROM sessions WHERE account_id=?').run(id); hub.kickAccount(id); } }
  res.json({ ok: true });
}));
app.delete('/api/admin/accounts/:id', need, admin, wrap((req, res) => {
  const id = Number(req.params.id);
  if (id === req.acct.id) throw fail('You cannot delete yourself.');
  lastAdminGuard(id, null);
  for (const r of q('SELECT id FROM bots WHERE owner_id=?').all(id)) removeBot(r.id);
  audit.write(null, `Deleted account ${q('SELECT username FROM accounts WHERE id=?').get(id)?.username}`, { action: 'admin.delete' });
  hub.kickAccount(id); q('DELETE FROM accounts WHERE id=?').run(id); res.json({ ok: true });
}));

// ---- health ----
const os = require('os');
let cpuPrev = os.cpus().map((c) => c.times);
app.get('/api/admin/health', need, admin, (req, res) => {
  const now = os.cpus().map((c) => c.times); let idle = 0, tot = 0;
  now.forEach((t, i) => { const p = cpuPrev[i] || t; const d = (k) => t[k] - p[k]; const all = d('user') + d('nice') + d('sys') + d('idle') + d('irq'); tot += all; idle += d('idle'); }); cpuPrev = now;
  let temp = null; try { temp = Number(fs.readFileSync('/sys/class/thermal/thermal_zone0/temp', 'utf8')) / 1000; } catch {}
  let disk = null; try { const s = fs.statfsSync(DATA); disk = { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch {}
  res.json({ cpu: tot ? Math.round(100 * (1 - idle / tot)) : 0, cores: now.length, load: os.loadavg().map((x) => +x.toFixed(2)), temp, mem: { total: os.totalmem(), free: os.freemem(), rss: process.memoryUsage().rss }, disk, uptime: Math.round(process.uptime()), sysUptime: Math.round(os.uptime()), node: process.version,
    stt: require('./stt').status(), clients: hub.clients.size, bots: [...hub.bots.values()].map((b) => ({ id: b.id, name: b.name, status: b.status, ...b.health() })) });
});

// ---- backup / restore ----
app.post('/api/admin/backup', need, admin, wrap((req, res) => {
  if (A.limited('backup:' + req.acct.id, 5, 6e4)) throw fail('Slow down.', 429);
  const buf = backup.make(req.body?.passphrase);
  audit.write(null, `${req.acct.username} downloaded a backup`, { action: 'backup.download' });
  res.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="voicelink-${new Date().toISOString().slice(0, 10)}.vlbk"` }); res.send(buf);
}));
const rupload = multer({ dest: path.join(DATA, 'tmp'), limits: { fileSize: 1024 * 1024 * 1024, files: 1 } });
app.post('/api/admin/restore', need, admin, rupload.single('file'), wrap(async (req, res) => {
  try {
    if (!req.file) throw fail('Pick a .vlbk backup file.');
    const r = backup.stage(req.file.path, req.body?.passphrase);
    audit.write(null, `${req.acct.username} restored a backup (${r.accounts} accounts, ${r.sounds} sounds). Restarting.`, { action: 'backup.restore' });
    res.json({ ok: true, ...r });
    restart();
  } finally { if (req.file) fs.rm(req.file.path, () => {}); }
}));

// Restart after a restore, a profile switch or data from a linked device: scripts/run.js (Windows) and the
// systemd service (Linux) start the server again. Run by hand (npm start), it just stops.
function restart() { setTimeout(() => { for (const b of hub.bots.values()) b.stop(true); process.exit(0); }, 800); }

// ---- bots ----
const TOKEN_RE = /^[\w-]{20,40}\.[\w-]{4,10}\.[\w-]{20,80}$/;
function startBot(row) {
  const b = DEMO && row.token === 'demo' ? new (require('./demo').DemoBot)(row, hub) : new Bot({ ...row, token: row.token === 'demo' ? '' : dec(row.token) }, hub);
  hub.bots.set(row.id, b); if (!b.settings.paused) b.start(); return b; // paused: moved to a linked device (Take over / Start brings it back)
}
function removeBot(id) {
  const b = hub.bots.get(id); if (b) b.stop();
  hub.bots.delete(id);
  for (const s of q('SELECT file FROM sounds WHERE bot_id=?').all(id)) fs.rm(path.join(DATA, 'sounds', s.file), () => {});
  clips.removeBot(id); q('DELETE FROM bots WHERE id=?').run(id);
}
const botAccess = (min) => (req, res, next) => {
  const r = hub.access(req.acct, Number(req.params.id));
  if (!r || (min === 'owner' && r !== 'owner') || (min !== 'owner' && min !== 'any' && !hub.rights(req.acct, Number(req.params.id)).has(min))) return res.status(403).json({ error: 'No permission for this bot.' });
  req.botRole = r; req.bot = hub.bots.get(Number(req.params.id)); next();
};
app.get('/api/bots', need, (req, res) => {
  const rows = req.acct.role === 'admin' ? q('SELECT b.id,b.owner_id,a.username owner FROM bots b JOIN accounts a ON a.id=b.owner_id').all()
    : q(`SELECT b.id,b.owner_id,a.username owner FROM bots b JOIN accounts a ON a.id=b.owner_id WHERE b.owner_id=? OR b.id IN (SELECT bot_id FROM shares WHERE account_id=?)`).all(req.acct.id, req.acct.id);
  res.json(rows.filter((r) => hub.bots.has(r.id)).map((r) => {
    const b = hub.bots.get(r.id);
    return { ...b.info(), owner: r.owner, role: hub.access(req.acct, r.id), canSound: hub.rights(req.acct, r.id).has('sound'), active: b.guilds().filter((g) => g.channelId).map((g) => ({ guild: g.name, channel: g.channelName, by: g.lock })) };
  }));
});
app.post('/api/bots', need, wrap((req, res) => {
  const name = require('./access').botName(req.body?.name), token = String(req.body?.token || '').trim();
  if (!(DEMO && token === 'demo') && !TOKEN_RE.test(token)) throw fail('That does not look like a bot token.');
  if (q('SELECT COUNT(*) n FROM bots WHERE owner_id=?').get(req.acct.id).n >= 10) throw fail('Limit is 10 bots per account.');
  const r = q('INSERT INTO bots(owner_id,name,token,created) VALUES(?,?,?,?)').run(req.acct.id, name, token === 'demo' ? 'demo' : enc(token), Date.now());
  startBot(q('SELECT * FROM bots WHERE id=?').get(Number(r.lastInsertRowid))); res.json({ id: Number(r.lastInsertRowid) });
}));
app.patch('/api/bots/:id', need, botAccess('owner'), wrap((req, res) => {
  const { name, token } = req.body || {};
  if (name) { const n = require('./access').botName(name, req.bot.id); q('UPDATE bots SET name=? WHERE id=?').run(n, req.bot.id); req.bot.name = n; }
  if (token) { if (!TOKEN_RE.test(String(token).trim())) throw fail('That does not look like a bot token.'); q('UPDATE bots SET token=? WHERE id=?').run(enc(String(token).trim()), req.bot.id); req.bot.stop(); startBot(q('SELECT * FROM bots WHERE id=?').get(req.bot.id)); }
  else hub.toBot(req.bot.id, { t: 'bot', info: req.bot.info() });
  res.json({ ok: true });
}));
app.post('/api/bots/:id/power', need, botAccess('owner'), (req, res) => { if (req.body?.on) { req.bot.resume(); req.bot.start(); } else req.bot.stop(); res.json({ ok: true }); });
// Run this bot on this device: stop it on linked devices that run it, then join where it was (server/peers.js, bot.js).
app.post('/api/bots/:id/takeover', need, botAccess('owner'), wrap(async (req, res) => {
  const b = req.bot, back = { ...(b.standby?.guilds || {}) }, r = await peers.takeOver(b);
  b.resume(); b.tookOver = Date.now(); b.log(`${req.acct.username} took the bot over on this device${r.stopped.length ? ` (stopped on ${r.stopped.join(', ')})` : ''}`);
  if (b.status !== 'online') { b.pendingJoin = back; b.start(); }
  else { b.refresh(); setTimeout(() => b.rejoinAll(back, req.acct.username), r.stopped.length ? 1500 : 0); } // give the other device a moment to leave voice
  res.json(r);
}));
app.delete('/api/bots/:id', need, botAccess('owner'), (req, res) => { removeBot(req.bot.id); res.json({ ok: true }); });

app.get('/api/bots/:id/shares', need, botAccess('owner'), (req, res) => res.json({ rights: RIGHTS, presets: PRESETS, list: q('SELECT s.account_id id,a.username,s.role,s.perms FROM shares s JOIN accounts a ON a.id=s.account_id WHERE s.bot_id=?').all(req.bot.id).map((s) => ({ ...s, perms: s.perms ? s.perms.split(',') : PRESETS[s.role] || [] })) }));
app.post('/api/bots/:id/shares', need, botAccess('owner'), wrap((req, res) => {
  const perms = Array.isArray(req.body?.perms) ? RIGHTS.filter((x) => req.body.perms.includes(x)) : PRESETS[req.body?.role === 'listener' ? 'listener' : 'controller'];
  if (!perms.length) throw fail('Pick at least one permission.');
  const role = Object.entries(PRESETS).find(([, v]) => v.length === perms.length && v.every((x) => perms.includes(x)))?.[0] || 'custom';
  const a = q("SELECT id FROM accounts WHERE username=? AND status='active'").get(String(req.body?.username || ''));
  if (!a) throw fail('No active account with that username.');
  if (a.id === req.bot.ownerId) throw fail('That account already owns this bot.');
  q('INSERT OR REPLACE INTO shares(bot_id,account_id,role,perms) VALUES(?,?,?,?)').run(req.bot.id, a.id, role, perms.join(','));
  req.bot.log(`${req.acct.username} shared the bot with ${req.body.username} (${role})`, { action: 'share.set' }); hub.refreshRights(req.bot.id, a.id); res.json({ ok: true });
}));
app.delete('/api/bots/:id/shares/:aid', need, botAccess('owner'), (req, res) => {
  const aid = Number(req.params.aid); q('DELETE FROM shares WHERE bot_id=? AND account_id=?').run(req.bot.id, aid);
  hub.kickAccount(aid, req.bot.id); res.json({ ok: true });
});

// ---- soundboard ----
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter: (req, f, cb) => cb(null, /^(audio\/|video\/(mp4|webm|ogg))/.test(f.mimetype)) });
app.get('/api/bots/:id/sounds', need, botAccess('any'), (req, res) => res.json(boards.list(req.bot.id, req.acct.id)));
boards.routes(app, { need, botAccess, wrap, hub });
require('./appapi').adminRoutes(app, { need, botAccess, wrap });
clips.routes(app, { need, botAccess, wrap, hub, limited: A.limited });
app.post('/api/bots/:id/sounds', need, botAccess('sound'), upload.single('file'), wrap(async (req, res) => {
  if (!req.file) throw fail('Pick an audio file (max 3 MB).');
  boards.checkLimit(req.bot.id);
  const name = String(req.body?.name || req.file.originalname.replace(/\.[^.]+$/, '')).trim().slice(0, 32) || 'Sound';
  const { start, end } = req.body;
  const bytes = start === undefined && end === undefined ? req.file.buffer : await require('./trim')(req.file.buffer, start, end);
  boards.addSound(req.bot.id, name, bytes, req.body?.board); hub.toBot(req.bot.id, { t: 'sounds' }); res.json({ ok: true });
}));
app.get('/api/sfx/search', need, wrap(async (req, res) => { if (A.limited('sfx:' + req.acct.id, 20, 6e4)) throw fail('Slow down a little.', 429); const sx = require('./sfx'); res.json(await (req.query.src === 'mi' ? sx.myinstants(req.query.q) : sx.search(req.query.q))); }));
app.post('/api/bots/:id/sounds/import', need, botAccess('sound'), wrap(async (req, res) => {
  if (A.limited('sfxdl:' + req.acct.id, 10, 6e4)) throw fail('Slow down a little.', 429);
  boards.checkLimit(req.bot.id);
  let d; try { d = await require('./sfx').download(String(req.body?.url || '')); } catch (e) { throw fail(e.message); }
  const name = String(req.body?.name || d.name).trim().slice(0, 32) || 'Sound';
  boards.addSound(req.bot.id, name, d.buf, req.body?.board); hub.toBot(req.bot.id, { t: 'sounds' }); res.json({ ok: true });
}));
app.get('/api/bots/:id/topsounds', need, botAccess('any'), (req, res) => {
  const L = q(`SELECT u.kind,u.ref,u.name,u.extra,u.n FROM sound_uses u LEFT JOIN sounds s ON u.kind='custom' AND s.id=CAST(u.ref AS INTEGER) AND s.bot_id=u.bot_id
    WHERE u.bot_id=? AND u.guild_id=? AND (u.kind<>'custom' OR s.id IS NOT NULL) ${req.query.order === 'recent' ? 'AND u.last>0 ORDER BY u.last DESC' : 'ORDER BY u.n DESC, u.last DESC'} LIMIT 30`).all(req.bot.id, String(req.query.g || ''));
  res.json(L.map((x) => ({ kind: x.kind, id: x.ref, name: x.name, n: x.n, ...JSON.parse(x.extra || '{}') })));
});
app.get('/api/bots/:id/dsounds', need, botAccess('any'), wrap(async (req, res) => { const b = hub.bots.get(req.bot.id); if (!b || b.status !== 'online') throw fail('Bot is offline.'); res.json(await b.discordSounds(String(req.query.g || ''))); }));
app.get('/api/bots/:id/sounds/:sid/file', need, botAccess('any'), wrap(async (req, res) => {
  const r = q('SELECT file FROM sounds WHERE id=? AND bot_id=?').get(Number(req.params.sid), req.bot.id); if (!r) return res.status(404).end();
  // Saved Qwen previews are WAV, while Edge produces MP3. Both use .bin storage.
  const file = path.join(DATA, 'sounds', r.file);
  const header = Buffer.alloc(12);
  const handle = await fs.promises.open(file, 'r').catch(() => null);
  if (!handle) return res.status(404).end();
  try { await handle.read(header, 0, 12, 0); } finally { await handle.close(); }
  const wav = header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8) === 'WAVE';
  res.set('Cache-Control', req.query.v === r.file.slice(0, 12) ? 'private, max-age=604800, immutable' : 'private, no-cache')
    .type(wav ? 'audio/wav' : 'audio/mpeg').sendFile(file);
}));
app.delete('/api/bots/:id/sounds/:sid', need, botAccess('sound'), (req, res) => {
  const r = q('SELECT file FROM sounds WHERE id=? AND bot_id=?').get(Number(req.params.sid), req.bot.id);
  if (r) { fs.rm(path.join(DATA, 'sounds', r.file), () => {}); q('DELETE FROM sounds WHERE id=?').run(Number(req.params.sid)); hub.toBot(req.bot.id, { t: 'sounds' }); }
  res.json({ ok: true });
});

app.get('/api/music/search', need, wrap(async (req, res) => {
  if (A.limited('yt:' + req.acct.id, 20, 6e4)) throw fail('Slow down a little.', 429);
  const mu = require('./music'); res.json(await (req.query.type === 'pl' ? mu.searchPlaylists(req.query.q) : mu.search(req.query.q)));
}));
app.get('/api/music/preview/:vid', need, (req, res) => {
  if (!/^[\w-]{11}$/.test(req.params.vid)) return res.status(400).end();
  if (A.limited('ytp:' + req.acct.id, 30, 6e4)) return res.status(429).end();
  const ss = Math.max(0, Math.min(7200, Number(req.query.ss) || 0)) | 0, st = require('./music').stream(req.params.vid, true);
  if (!ss) { res.type('audio/mp4'); st.pipe(res); req.on('close', () => st.destroy()); return; }
  const ff = require('child_process').spawn(require('./mixer').FFMPEG || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(ss), '-i', 'pipe:0', '-vn', '-f', 'mp3', '-b:a', '128k', 'pipe:1'], { stdio: ['pipe', 'pipe', 'ignore'] });
  ff.on('error', () => res.end()); ff.stdin.on('error', () => {}); st.pipe(ff.stdin); res.type('audio/mpeg'); ff.stdout.pipe(res);
  req.on('close', () => { st.destroy(); ff.kill(); });
});
// ---- tts ----
tts.remote.routes(app, need, admin, wrap);
app.get('/api/tts/voices', need, (req, res) => res.json({ ...tts.VOICES, qwen: tts.qwen.list(), remote: tts.remote.configured() ? tts.remote.voices : [], qwenLimit: tts.qwen.limit, noesisLimit: tts.qwen.filLimit }));
app.post('/api/tts/preview', need, wrap(async (req, res) => {
  if (A.limited('tts:' + req.acct.id, 30, 6e4)) throw fail('Slow down a little.', 429);
  const b = req.body || {};
  const controller = new AbortController();
  res.once('close', () => { if (!res.writableFinished) controller.abort(new Error('Speech cancelled.')); });
  const r = await tts.jobs.context.run({ session: req.acct.hash, signal: controller.signal }, () =>
    tts.synth(String(b.text || '').slice(0, 500), { engine: b.engine, lang: String(b.lang || 'auto'), voice: String(b.voice || ''), rate: b.rate }));
  res.set({ 'Content-Type': r.type || 'audio/mpeg', 'X-Voice': r.voice, 'X-Lang': r.lang }); r.stream.on('error', () => res.end()).pipe(res);
}));

// ---- schedules ----
const schedRow = (s) => ({ id: s.id, name: s.name, kind: s.kind, at: s.at, days: s.days ? s.days.split(',').map(Number) : [], time: s.time, tz: s.tz, action: s.action, params: JSON.parse(s.params || '{}'), enabled: !!s.enabled, lastRun: s.last_run, lastResult: s.last_result, next: sched.nextRun(s), when: sched.describe(s) });
app.get('/api/bots/:id/schedules', need, botAccess('schedule'), (req, res) => res.json(q('SELECT * FROM schedules WHERE bot_id=? AND guild_id=? ORDER BY id').all(req.bot.id, String(req.query.guild || '')).map(schedRow)));
app.post('/api/bots/:id/schedules', need, botAccess('schedule'), wrap((req, res) => {
  const gid = String(req.body?.guild || ''); if (!req.bot.hasGuild(gid)) throw fail('Bot is not in that server.');
  if (q('SELECT COUNT(*) n FROM schedules WHERE bot_id=?').get(req.bot.id).n >= 50) throw fail('Limit is 50 schedules per bot.');
  const s = sched.clean({ ...req.body, guild: gid }, req.bot);
  const needR = { join: 'move', leave: 'move', tts: 'tts', sound: 'sound', mute: 'self', deafen: 'self' }[s.action];
  if (!hub.rights(req.acct, req.bot.id).has(needR)) throw fail(`You need the "${needR}" permission for this action.`, 403);
  q('INSERT INTO schedules(bot_id,guild_id,name,kind,at,days,time,tz,action,params,enabled,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,1,?)').run(req.bot.id, gid, s.name, s.kind, s.at, s.days, s.time, s.tz, s.action, JSON.stringify(s.params), req.acct.id);
  req.bot.log(`${req.acct.username} created schedule "${s.name}"`); res.json({ ok: true });
}));
const getSched = (req) => { const s = q('SELECT * FROM schedules WHERE id=? AND bot_id=?').get(Number(req.params.sid), req.bot.id); if (!s) throw fail('Schedule not found.', 404); return s; };
app.patch('/api/bots/:id/schedules/:sid', need, botAccess('schedule'), wrap((req, res) => {
  const s = getSched(req); q('UPDATE schedules SET enabled=?, last_run=CASE WHEN kind=\'once\' AND ?=1 THEN NULL ELSE last_run END WHERE id=?').run(req.body?.enabled ? 1 : 0, req.body?.enabled ? 1 : 0, s.id); res.json({ ok: true });
}));
app.post('/api/bots/:id/schedules/:sid/run', need, botAccess('schedule'), wrap(async (req, res) => { const s = getSched(req); req.bot.log(`${req.acct.username} ran schedule "${s.name}" now`); res.json({ result: await sched.fire(hub, s) }); }));
app.delete('/api/bots/:id/schedules/:sid', need, botAccess('schedule'), wrap((req, res) => { const s = getSched(req); q('DELETE FROM schedules WHERE id=?').run(s.id); req.bot.log(`${req.acct.username} deleted schedule "${s.name}"`); res.json({ ok: true }); }));
app.put('/api/bots/:id/settings', need, botAccess('owner'), wrap((req, res) => {
  const b = req.body || {}, cur = req.bot.settings, idle = 'idleLeave' in b ? Number(b.idleLeave) || 0 : cur.idleLeave || 0;
  if (![0, 5, 10, 15, 30, 60].includes(idle)) throw fail('Bad idle value.');
  const pick = (k, ok, d) => k in b ? (ok.includes(Number(b[k])) ? Number(b[k]) : (() => { throw fail('Bad value.'); })()) : cur[k] || d;
  req.bot.settings = { ...cur, idleLeave: idle, autoRejoin: 'autoRejoin' in b ? !!b.autoRejoin : cur.autoRejoin !== false,
    histLimit: pick('histLimit', [15, 30, 50, 100], 15), queueLimit: pick('queueLimit', [50, 100, 200, 500], 100), soundLimit: pick('soundLimit', [2, 4, 8, 12, 16, 24], 8), resumeMusic: 'resumeMusic' in b ? !!b.resumeMusic : cur.resumeMusic !== false, duckTalk: 'duckTalk' in b ? !!b.duckTalk : cur.duckTalk !== false, voiceFilter: 'voiceFilter' in b ? !!b.voiceFilter : cur.voiceFilter !== false }; q('UPDATE bots SET settings=? WHERE id=?').run(JSON.stringify(req.bot.settings), req.bot.id);
  hub.toBot(req.bot.id, { t: 'bot', info: req.bot.info() }); res.json({ ok: true });
}));

integ.manage(app, { need, botAccess, wrap, fail });

// ---- audit ----
const auditQ = (req, botId) => audit.query({ botId, source: String(req.query.source || ''), text: String(req.query.q || '').trim(), before: req.query.before, limit: req.query.format === 'csv' ? 5000 : 100 });
const auditOut = (req, res, rows) => { if (req.query.format !== 'csv') return res.json(rows); res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="audit-${new Date().toISOString().slice(0, 10)}.csv"` }); res.send(audit.csv(rows)); };
app.get('/api/bots/:id/audit', need, botAccess('owner'), (req, res) => auditOut(req, res, auditQ(req, req.bot.id)));
app.get('/api/admin/audit', need, admin, (req, res) => auditOut(req, res, auditQ(req, Number(req.query.bot) || null)));

app.put('/api/stt/model', need, admin, wrap((req, res) => {
  const stt = require('./stt'); stt.setModel(String(req.body?.model)); audit.write(null, `${req.acct.username} set the transcription model to ${stt.model()}`, { action: 'admin.settings' });
  for (const id of hub.bots.keys()) hub.toBot(id, { t: 'clips' }); res.json({ ok: true });
}));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
app.use((err, req, res, next) => res.status(err.status || 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'File too large (max 3 MB).' : 'Bad request.' })); // eslint-disable-line

if (DEMO && count() === 0) {
  const r = q("INSERT INTO accounts(username,pass,role,status,created) VALUES('demo',?,'admin','active',?)").run(A.hashPass('demo1234'), Date.now());
  q('INSERT INTO bots(owner_id,name,token,created) VALUES(?,?,?,?)').run(Number(r.lastInsertRowid), 'Barkada Bot', 'demo', Date.now());
}
for (const row of q('SELECT * FROM bots').all()) { try { startBot(row); } catch (e) { console.error('Bot', row.id, e.message); } }

q('DELETE FROM transcripts').run(); // live captions were removed (2026-12-23): drop what they stored
sched.start(hub);
backup.auto();
const CD = path.join(__dirname, '../certs');
const TLS = fs.existsSync(CD + '/key.pem') && { key: fs.readFileSync(CD + '/key.pem'), cert: fs.readFileSync(CD + '/cert.pem') };
peers.init({ hub, port: PORT, tls: !!TLS, certFile: path.join(CD, 'cert.pem'), version: require('../package.json').version, backup, restart,
  log: (text) => audit.write(null, text, { source: 'system', action: 'devices' }) });
// HOST may list several addresses ("192.168.1.x,127.0.0.1") so Tailscale Serve can take the same port on the Tailscale IP. Unset = all interfaces.
for (const h of (process.env.HOST || '').split(',').map((x) => x.trim()).filter(Boolean).concat(process.env.HOST ? [] : [undefined])) {
  const server = TLS ? require('https').createServer(TLS, app) : http.createServer(app);
  hub.attach(server);
  server.listen(PORT, h, () => console.log(`VoiceLink on ${TLS ? 'https' : 'http'}://${h || 'localhost'}:${PORT}${DEMO ? ' (DEMO)' : ''}`));
}
const bye = () => { for (const b of hub.bots.values()) { for (const s of b.sessions?.values() || []) { try { clips.suspend(s); } catch {} try { s.saveNow(); } catch {} } b.stop(true); } process.exit(0); };
process.on('SIGINT', bye); process.on('SIGTERM', bye);
if (process.send) process.on('disconnect', bye); // run by scripts/run.js: its stop (or a killed task on Windows) closes the channel
process.on('unhandledRejection', (e) => console.error('Unhandled rejection:', e?.stack || e)); // log, do not crash every bot
