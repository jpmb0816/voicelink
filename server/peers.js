'use strict';
// Linked devices: other VoiceLink servers (for example a Raspberry Pi and a Windows PC) that know each other, so each
// bot runs on one of them at a time, a bot can be taken over from the other, and all data can be copied across.
// Linking: device A shows a pairing code (Admin → Devices); on device B you enter A's address and the code. Each side
// then has a token for calling the other and has pinned the other's certificate (VoiceLink certificates are
// self-signed). They reach each other on the home network, over Tailscale, or at an online address.
// peers.json in the base data folder: [{ id, name, urls: [..], url, fp, out, inHash, linked }]
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), tls = require('tls'), https = require('https'), http = require('http'), net = require('net');
const express = require('express');
const device = require('./device');

const FILE = path.join(device.BASE, 'peers.json');
let list = []; try { list = JSON.parse(fs.readFileSync(FILE, 'utf8')).filter((p) => p && /^[0-9a-f]{16}$/.test(p.id)); } catch {}
const save = () => { fs.writeFileSync(FILE + '.tmp', JSON.stringify(list, null, 2), { mode: 0o600 }); fs.renameSync(FILE + '.tmp', FILE); };
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const token = () => crypto.randomBytes(32).toString('base64url');
const get = (id) => list.find((p) => p.id === id);
const status = new Map(); // peer id -> { ok, at, error, name, profile, version, uptime, bots: [{ appId, name, status, standby, paused, since, voice }] }
let C = null; // set by init(): { hub, port, tls, certFile, version, backup, restart, log }

// ---- this server's addresses (also for Admin → Let friends connect) ----
function netInfo() {
  const all = Object.entries(os.networkInterfaces()).flatMap(([n, l]) => (l || []).filter((i) => i.family === 'IPv4' && !i.internal && !/^169\.254\./.test(i.address)).map((i) => ({ n, a: i.address })));
  const isTs = (i) => { const [x, y] = i.a.split('.').map(Number); return (x === 100 && y >= 64 && y < 128) || /tailscale/i.test(i.n); };
  let san = ''; try { san = new crypto.X509Certificate(fs.readFileSync(C.certFile)).subjectAltName || ''; } catch {}
  const mk = (i) => ({ url: `${C.tls ? 'https' : 'http'}://${i.a}:${C.port}`, cert: !C.tls || san.split(', ').includes(`IP Address:${i.a}`) });
  return { port: C.port, lan: all.filter((i) => !isTs(i)).map(mk), tailscale: all.filter(isTs).map(mk) };
}
const myUrls = () => { const n = netInfo(); return [...n.tailscale, ...n.lan].map((x) => x.url); };
const myFp = () => { try { return new crypto.X509Certificate(fs.readFileSync(C.certFile)).fingerprint256; } catch { return null; } };

// ---- calling a peer: HTTPS with the pinned certificate (pin = expected SHA-256; null = take what is offered) ----
function request(url, pin, method, p, { body, headers = {}, timeout = 10e3 } = {}) {
  const u = new URL(url), isTls = u.protocol === 'https:';
  return new Promise((resolve, reject) => {
    const go = (sock, fp) => {
      const rq = (isTls ? https : http).request({ host: u.hostname, port: u.port || (isTls ? 443 : 80), path: p, method, headers: { ...headers, ...(body ? { 'Content-Length': body.length } : {}) }, ...(sock ? { createConnection: () => sock, agent: false } : {}), rejectUnauthorized: false }, (res) => {
        const parts = []; let n = 0;
        res.on('data', (d) => { n += d.length; if (n > 1.2e9) rq.destroy(new Error('Response too large')); else parts.push(d); });
        res.on('end', () => { const buf = Buffer.concat(parts); let json = null; try { json = JSON.parse(buf.toString('utf8')); } catch {} resolve({ status: res.statusCode, buf, json, fp }); });
      });
      rq.setTimeout(timeout, () => rq.destroy(new Error('timed out'))); rq.on('error', reject); rq.end(body);
    };
    if (!isTls) return go(null, null);
    const sock = tls.connect({ host: u.hostname, port: Number(u.port) || 443, servername: net.isIP(u.hostname) ? undefined : u.hostname, rejectUnauthorized: false, ALPNProtocols: ['http/1.1'] });
    sock.setTimeout(8000, () => sock.destroy(new Error('timed out'))); sock.once('error', reject);
    sock.once('secureConnect', () => {
      const fp = sock.getPeerCertificate()?.fingerprint256;
      if (pin && fp !== pin && !sock.authorized) { sock.destroy(); return reject(new Error('Its certificate changed. Unlink and link it again if it was reinstalled.')); }
      sock.setTimeout(0); go(sock, fp);
    });
  });
}
// To a linked peer: tries its last good address first, then the others it gave.
async function call(peer, method, p, opt = {}) {
  const urls = [...new Set([peer.url, ...(peer.urls || [])].filter(Boolean))]; let err;
  for (const url of urls) {
    try {
      const r = await request(url, peer.fp, method, '/api/peer' + p, { ...opt, headers: { ...(opt.headers || {}), 'X-VL-Device': device.device().id, Authorization: `Bearer ${peer.out}` } });
      if (url !== peer.url) { peer.url = url; save(); }
      if (r.status >= 400) throw Object.assign(new Error(r.json?.error || `Error ${r.status}`), { status: r.status });
      return r;
    } catch (e) { err = e; if (e.status) throw e; }
  }
  throw err || new Error('No address');
}

// ---- what this server tells linked peers ----
const appIdOf = (b) => b.appId || null;
function mine() {
  return { id: device.device().id, name: device.device().name, profile: device.active().name, version: C.version, uptime: Math.round(process.uptime()),
    bots: [...C.hub.bots.values()].map((b) => ({ appId: appIdOf(b), name: b.name, status: b.status, standby: !!b.standby, paused: !!b.settings?.paused, onlineFor: b.readyAt ? Date.now() - b.readyAt : null, voice: [...(b.sessions?.values() || [])].filter((s) => s.channelId).map((s) => s.where()) })) };
}

// Linked devices where this bot (Discord application id) is running and active.
function runningElsewhere(appId) {
  if (!appId) return [];
  return list.map((p) => ({ p, s: status.get(p.id) })).filter(({ s }) => s?.ok && s.bots?.some((b) => b.appId === appId && b.status === 'online' && !b.standby)).map(({ p, s }) => ({ id: p.id, name: s.name || p.name, bot: s.bots.find((b) => b.appId === appId) }));
}

async function poll(peer) {
  try {
    const r = await call(peer, 'GET', '/status', { timeout: 8000 });
    status.set(peer.id, { ok: true, at: Date.now(), ...r.json });
    if (r.json?.name && r.json.name !== peer.name) { peer.name = r.json.name; save(); }
  } catch (e) { status.set(peer.id, { ok: false, at: Date.now(), error: e.message, bots: [] }); }
}
async function pollAll() {
  await Promise.all(list.map(poll));
  // Both running the same bot with nobody in voice yet: the one that started later steps back.
  for (const b of C.hub.bots.values()) {
    const names = runningElsewhere(b.appId).map((o) => o.name).join(', '); // tell open panels only when it changes
    if (names !== (b._others || '')) { b._others = names; b.refresh?.(); }
    if (b.status !== 'online' || b.standby) continue;
    // Durations, not clock times: the two devices' clocks may differ.
    const mineFor = b.readyAt ? Date.now() - b.readyAt : 0;
    const other = runningElsewhere(b.appId).find((o) => o.bot.onlineFor != null && o.bot.onlineFor + (Date.now() - status.get(o.id).at) > mineFor);
    if (other) b.enterStandby(null, null, other.name);
  }
}

// ---- pairing ----
let code = null, tries = 0; // { code, until }
function newCode() { code = { code: crypto.randomInt(0, 1e8).toString().padStart(8, '0'), until: Date.now() + 10 * 60e3 }; tries = 0; return { ...code, urls: myUrls(), device: device.device() }; }
function upsert(p) { list = list.filter((x) => x.id !== p.id); list.push(p); save(); }

// On B: link to A at url with A's code.
async function link(url, theirCode) {
  url = String(url || '').trim().replace(/\/+$/, ''); if (!/^https?:\/\/[^\s/]+$/.test(url)) throw new Error('Enter the other device\'s address, like https://100.101.102.103:3051');
  const me = device.device(), out2them = token(); // the token they will use to call us
  let r;
  try { r = await request(url, null, 'POST', '/api/peer/pair', { body: Buffer.from(JSON.stringify({ code: String(theirCode || '').replace(/\D/g, ''), id: me.id, name: me.name, urls: myUrls(), port: C.port, tls: C.tls, fp: myFp(), token: out2them })), headers: { 'Content-Type': 'application/json' } }); }
  catch (e) { throw new Error(`Can't reach ${url} (${e.message}). Is VoiceLink running there, and is the address right (same network or Tailscale)?`); }
  if (r.status !== 200) throw new Error(r.json?.error || `The other device answered ${r.status}.`);
  if (r.json.id === me.id) throw new Error('That address is this device.');
  upsert({ id: r.json.id, name: r.json.name, url, urls: [url], fp: r.fp, out: r.json.token, inHash: sha(out2them), linked: Date.now() });
  poll(get(r.json.id)).then(pollAll);
  return { id: r.json.id, name: r.json.name };
}

// ---- routes ----
// Peer API: called by linked devices (no browser, no session). Mounted before the panel's /api same-origin check.
function peerRoutes(app) {
  app.post('/api/peer/pair', express.json({ limit: '16kb' }), (req, res) => {
    const b = req.body || {};
    if (!code || Date.now() > code.until) return res.status(403).json({ error: 'No pairing code is open on that device, or it expired. Show a new code there.' });
    if (++tries > 5) { code = null; return res.status(429).json({ error: 'Too many wrong codes. Show a new code on that device.' }); }
    if (!crypto.timingSafeEqual(Buffer.from(sha(b.code)), Buffer.from(sha(code.code)))) return res.status(403).json({ error: 'Wrong code.' });
    if (!/^[0-9a-f]{16}$/.test(b.id) || typeof b.token !== 'string' || b.token.length < 32) return res.status(400).json({ error: 'Bad request.' });
    if (b.id === device.device().id) return res.status(400).json({ error: 'That address is this device.' });
    code = null;
    // The address it came from first (over Tailscale that is its Tailscale IP), then the ones it says it has.
    const src = String(req.socket.remoteAddress || '').replace(/^::ffff:/, ''), port = Number(b.port) | 0;
    const seen = src && port > 0 && port < 65536 ? `${b.tls === false ? 'http' : 'https'}://${src.includes(':') ? `[${src}]` : src}:${port}` : null;
    const ours = token(), urls = [...new Set([seen, ...(Array.isArray(b.urls) ? b.urls : [])].filter((u) => u && /^https?:\/\/[\w.:\[\]-]+$/.test(u)))].slice(0, 8);
    upsert({ id: b.id, name: String(b.name || 'Device').slice(0, 40), url: urls[0] || null, urls, fp: typeof b.fp === 'string' ? b.fp : null, out: b.token, inHash: sha(ours), linked: Date.now() });
    C.log(`Linked with device ${b.name}`);
    const me = device.device(); res.json({ id: me.id, name: me.name, token: ours });
    setTimeout(() => poll(get(b.id)).then(pollAll), 1500);
  });
  const peerAuth = (req, res, next) => {
    const p = get(req.get('X-VL-Device')), t = (req.get('Authorization') || '').replace(/^Bearer /, '');
    if (!p || !t || !crypto.timingSafeEqual(Buffer.from(sha(t)), Buffer.from(p.inHash))) return res.status(401).json({ error: 'Not linked with that device. Link them again.' });
    req.peer = p; next();
  };
  app.get('/api/peer/status', peerAuth, (req, res) => res.json(mine()));
  // The other device takes over this bot: stop it here and keep it stopped (also after a restart) until started here again.
  app.post('/api/peer/release', peerAuth, express.json(), (req, res) => {
    const b = [...C.hub.bots.values()].find((x) => x.appId && x.appId === String(req.body?.appId || ''));
    if (!b) return res.json({ ok: true, had: false });
    const by = status.get(req.peer.id)?.name || req.peer.name;
    b.pause(by); res.json({ ok: true, had: true, name: b.name });
  });
  app.post('/api/peer/backup', peerAuth, express.json(), (req, res) => {
    try { const buf = C.backup.make(req.body?.pass); C.log(`${req.peer.name} copied all data from this device`); res.type('application/octet-stream').send(buf); }
    catch (e) { res.status(400).json({ error: e.message }); }
  });
  app.post('/api/peer/restore', peerAuth, express.raw({ type: 'application/octet-stream', limit: '1100mb' }), (req, res) => {
    const f = path.join(device.dataDir(), 'tmp', `peer-${Date.now()}.vlbk`);
    try {
      fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, req.body, { mode: 0o600 });
      const r = C.backup.stage(f, req.get('X-VL-Pass')); C.log(`${req.peer.name} replaced all data here with its own (${r.accounts} accounts, ${r.sounds} sounds). Restarting.`);
      res.json({ ok: true, ...r }); C.restart();
    } catch (e) { res.status(400).json({ error: e.message }); } finally { fs.rm(f, { force: true }, () => {}); }
  });
  app.post('/api/peer/unlink', peerAuth, (req, res) => { list = list.filter((p) => p.id !== req.peer.id); status.delete(req.peer.id); save(); C.log(`${req.peer.name} unlinked from this device`); res.json({ ok: true }); });
}

// Admin (panel, signed in as admin): this device, profiles, linked devices. Mounted after the /api session and same-origin checks.
function adminRoutes(app, { need, admin, wrap, fail }) {
  const view = () => ({
    device: device.device(), profiles: device.profiles(), activeProfile: device.active().id, network: netInfo(), code: code && Date.now() < code.until ? { ...code, urls: myUrls() } : null,
    peers: list.map((p) => { const s = status.get(p.id); return { id: p.id, name: s?.name || p.name, url: p.url, linked: p.linked, ok: !!s?.ok, at: s?.at || null, error: s?.error || null, profile: s?.profile || null, version: s?.version || null, bots: s?.bots || [] }; }),
  });
  app.get('/api/admin/devices', need, admin, (req, res) => res.json(view()));
  app.put('/api/admin/device', need, admin, wrap((req, res) => { device.setName(req.body?.name); C.log(`${req.acct.username} renamed this device to ${device.device().name}`); res.json(view()); }));
  app.post('/api/admin/profiles', need, admin, wrap((req, res) => { device.create(req.body?.name, require('./db').db); C.log(`${req.acct.username} created profile ${req.body?.name}`); res.json(view()); }));
  app.patch('/api/admin/profiles/:id', need, admin, wrap((req, res) => { device.rename(req.params.id, req.body?.name); res.json(view()); }));
  app.delete('/api/admin/profiles/:id', need, admin, wrap((req, res) => { device.remove(req.params.id); C.log(`${req.acct.username} deleted a profile`); res.json(view()); }));
  app.post('/api/admin/profiles/:id/use', need, admin, wrap((req, res) => {
    device.select(req.params.id); const p = device.profiles().list.find((x) => x.id === req.params.id);
    C.log(`${req.acct.username} switched to profile ${p.name}. Restarting.`); res.json({ ok: true }); C.restart();
  }));
  app.post('/api/admin/link/code', need, admin, (req, res) => res.json(newCode()));
  app.delete('/api/admin/link/code', need, admin, (req, res) => { code = null; res.json({ ok: true }); });
  app.post('/api/admin/link', need, admin, wrap(async (req, res) => { const r = await link(req.body?.url, req.body?.code); C.log(`${req.acct.username} linked this device with ${r.name}`); res.json(view()); }));
  app.post('/api/admin/peers/refresh', need, admin, wrap(async (req, res) => { await pollAll(); res.json(view()); }));
  app.delete('/api/admin/peers/:id', need, admin, wrap(async (req, res) => {
    const p = get(req.params.id); if (!p) throw fail('Not linked.');
    await call(p, 'POST', '/unlink', { timeout: 5000 }).catch(() => {}); // best effort: it may be off
    list = list.filter((x) => x !== p); status.delete(p.id); save(); C.log(`${req.acct.username} unlinked ${p.name}`); res.json(view());
  }));
  // Copy all data (accounts, bots, sounds, settings) from the peer into this device's current profile, or the other way.
  app.post('/api/admin/peers/:id/pull', need, admin, wrap(async (req, res) => {
    const p = get(req.params.id); if (!p) throw fail('Not linked.');
    const pass = token(), r = await call(p, 'POST', '/backup', { body: Buffer.from(JSON.stringify({ pass })), headers: { 'Content-Type': 'application/json' }, timeout: 300e3 });
    const f = path.join(device.dataDir(), 'tmp', `peer-${Date.now()}.vlbk`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, r.buf, { mode: 0o600 });
    try { const s = C.backup.stage(f, pass); C.log(`${req.acct.username} copied all data from ${p.name} (${s.accounts} accounts, ${s.sounds} sounds). Restarting.`); res.json({ ok: true, ...s }); C.restart(); }
    finally { fs.rm(f, { force: true }, () => {}); }
  }));
  app.post('/api/admin/peers/:id/push', need, admin, wrap(async (req, res) => {
    const p = get(req.params.id); if (!p) throw fail('Not linked.');
    const pass = token(), buf = C.backup.make(pass);
    const r = await call(p, 'POST', '/restore', { body: buf, headers: { 'Content-Type': 'application/octet-stream', 'X-VL-Pass': pass }, timeout: 300e3 });
    C.log(`${req.acct.username} sent all data to ${p.name}. It restarts.`); res.json({ ok: true, ...r.json });
  }));
}

// Take over a bot here: stop it on every linked device that runs it, then run it here.
async function takeOver(b) {
  const stopped = [], failed = [];
  for (const p of list) {
    const s = status.get(p.id); if (s?.ok && !s.bots?.some((x) => x.appId === b.appId)) continue; // known not to have it
    try { const r = await call(p, 'POST', '/release', { body: Buffer.from(JSON.stringify({ appId: b.appId })), headers: { 'Content-Type': 'application/json' }, timeout: 8000 }); if (r.json?.had) stopped.push(s?.name || p.name); }
    catch (e) { if (runningElsewhere(b.appId).some((o) => o.id === p.id)) failed.push(`${s?.name || p.name}: ${e.message}`); }
  }
  setTimeout(() => pollAll().catch(() => {}), 3000);
  return { stopped, failed };
}

function init(ctx) { C = ctx; setTimeout(() => pollAll().catch(() => {}), 5000); setInterval(() => pollAll().catch(() => {}), 30e3).unref(); }
module.exports = { init, peerRoutes, adminRoutes, netInfo, runningElsewhere, takeOver, pollAll, device };
