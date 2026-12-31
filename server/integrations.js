'use strict';
// API keys (Bearer auth, /api/v1) and outgoing signed webhooks.
const crypto = require('crypto');
const path = require('path');
const express = require('express');
const { q, enc, dec, DATA } = require('./db');
const { limited } = require('./auth');

const SCOPES = ['chat', 'tts', 'sound', 'move', 'self', 'music'];
const EVENTS = ['member.join', 'member.leave', 'bot.join', 'bot.leave', 'control.takeover', 'command', 'schedule.run'];
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

// ---- webhooks ----
function emit(bot, event, data) {
  const hooks = q('SELECT id,url,secret,events FROM webhooks WHERE bot_id=? AND enabled=1').all(bot.id).filter((w) => w.events.split(',').includes(event));
  if (!hooks.length) return;
  const body = JSON.stringify({ event, bot: { id: bot.id, name: bot.name }, ts: Date.now(), data });
  for (const w of hooks) send(w, event, body);
}
async function send(w, event, body) {
  let status;
  try {
    const sig = crypto.createHmac('sha256', dec(w.secret)).update(body).digest('hex');
    const r = await fetch(w.url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(5000), headers: { 'Content-Type': 'application/json', 'User-Agent': 'VoiceLink-Webhook', 'X-VoiceLink-Event': event, 'X-VoiceLink-Signature': `sha256=${sig}` }, body });
    status = String(r.status);
  } catch (e) { status = e.name === 'TimeoutError' ? 'timeout' : 'error'; }
  q('UPDATE webhooks SET last_status=?, last_at=? WHERE id=?').run(status, Date.now(), w.id);
  return status;
}
function cleanUrl(u) {
  let x; try { x = new URL(String(u)); } catch { throw new Error('Enter a valid URL.'); }
  if (!/^https?:$/.test(x.protocol) || x.username || x.password) throw new Error('Use an http(s) URL without credentials.');
  return x.toString().slice(0, 500);
}

// ---- management routes (session auth; mounted under /api with owner check) ----
function manage(app, { need, botAccess, wrap, fail }) {
  app.get('/api/bots/:id/integrations', need, botAccess('owner'), (req, res) => res.json({
    scopes: SCOPES, events: EVENTS,
    keys: q('SELECT id,name,prefix,scopes,created,last_used FROM api_keys WHERE bot_id=? ORDER BY id').all(req.bot.id).map((k) => ({ ...k, scopes: k.scopes ? k.scopes.split(',') : [] })),
    hooks: q('SELECT id,url,events,enabled,last_status,last_at FROM webhooks WHERE bot_id=? ORDER BY id').all(req.bot.id).map((w) => ({ ...w, events: w.events.split(','), enabled: !!w.enabled })),
  }));
  app.post('/api/bots/:id/keys', need, botAccess('owner'), wrap((req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 40) || 'API key';
    const scopes = SCOPES.filter((s) => (req.body?.scopes || []).includes(s));
    if (!scopes.length) throw fail('Pick at least one permission.');
    if (q('SELECT COUNT(*) n FROM api_keys WHERE bot_id=?').get(req.bot.id).n >= 20) throw fail('Limit is 20 keys per bot.');
    const key = 'vlk_' + crypto.randomBytes(24).toString('base64url');
    q('INSERT INTO api_keys(bot_id,name,hash,prefix,scopes,created,created_by) VALUES(?,?,?,?,?,?,?)').run(req.bot.id, name, sha(key), key.slice(0, 10), scopes.join(','), Date.now(), req.acct.id);
    req.bot.log(`${req.acct.username} created API key "${name}"`, { action: 'key.create' });
    res.json({ key });
  }));
  app.delete('/api/bots/:id/keys/:kid', need, botAccess('owner'), (req, res) => {
    const k = q('SELECT name FROM api_keys WHERE id=? AND bot_id=?').get(Number(req.params.kid), req.bot.id);
    if (k) { q('DELETE FROM api_keys WHERE id=?').run(Number(req.params.kid)); req.bot.log(`${req.acct.username} revoked API key "${k.name}"`, { action: 'key.revoke' }); }
    res.json({ ok: true });
  });
  app.post('/api/bots/:id/hooks', need, botAccess('owner'), wrap((req, res) => {
    const url = cleanUrl(req.body?.url), events = EVENTS.filter((e) => (req.body?.events || []).includes(e));
    if (!events.length) throw fail('Pick at least one event.');
    if (q('SELECT COUNT(*) n FROM webhooks WHERE bot_id=?').get(req.bot.id).n >= 10) throw fail('Limit is 10 webhooks per bot.');
    const secret = 'whsec_' + crypto.randomBytes(24).toString('base64url');
    q('INSERT INTO webhooks(bot_id,url,secret,events,enabled,created) VALUES(?,?,?,?,1,?)').run(req.bot.id, url, enc(secret), events.join(','), Date.now());
    req.bot.log(`${req.acct.username} added a webhook`, { action: 'hook.create' });
    res.json({ secret });
  }));
  app.patch('/api/bots/:id/hooks/:hid', need, botAccess('owner'), (req, res) => { q('UPDATE webhooks SET enabled=? WHERE id=? AND bot_id=?').run(req.body?.enabled ? 1 : 0, Number(req.params.hid), req.bot.id); res.json({ ok: true }); });
  app.post('/api/bots/:id/hooks/:hid/test', need, botAccess('owner'), wrap(async (req, res) => {
    const w = q('SELECT id,url,secret FROM webhooks WHERE id=? AND bot_id=?').get(Number(req.params.hid), req.bot.id); if (!w) throw fail('Not found.', 404);
    if (limited('hooktest:' + w.id, 10, 6e4)) throw fail('Slow down.', 429);
    res.json({ status: await send(w, 'test', JSON.stringify({ event: 'test', bot: { id: req.bot.id, name: req.bot.name }, ts: Date.now(), data: {} })) });
  }));
  app.delete('/api/bots/:id/hooks/:hid', need, botAccess('owner'), (req, res) => { q('DELETE FROM webhooks WHERE id=? AND bot_id=?').run(Number(req.params.hid), req.bot.id); res.json({ ok: true }); });
}

// ---- public API (Bearer key) ----
function v1(hub) {
  const r = express.Router();
  r.use(express.json({ limit: '16kb' }), (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if ((require('./auth').peek?.('apibad:' + req.ip) || 0) > 30) return res.status(429).json({ error: 'Too many bad keys. Try later.' });
    const m = /^Bearer (vlk_[\w-]{20,64})$/.exec(req.headers.authorization || '');
    const k = m && q('SELECT * FROM api_keys WHERE hash=?').get(sha(m[1]));
    if (!k) { limited('apibad:' + req.ip, 30, 6e4); return res.status(401).json({ error: 'Invalid API key.' }); }
    if (limited('api:' + k.id, 60, 6e4)) return res.status(429).json({ error: 'Rate limit: 60 requests per minute.' });
    q('UPDATE api_keys SET last_used=? WHERE id=?').run(Date.now(), k.id);
    req.key = { ...k, scopes: k.scopes.split(',') };
    require('./audit').als.run({ source: 'api', actor: k.name, ip: req.ip, action: 'api.' + (req.body?.action || 'status') }, next);
  });
  const pick = (req) => {
    const b = hub.bots.get(Number(req.params.id));
    if (!b || b.id !== req.key.bot_id) throw Object.assign(new Error('Key does not belong to this bot.'), { status: 403 });
    if (b.status !== 'online') throw new Error('Bot is offline.');
    let gid = String(req.body?.guild || req.query.guild || '');
    if (!gid) { const gs = b.guilds(), inV = gs.filter((g) => g.channelId); gid = (inV.length === 1 ? inV[0] : gs.length === 1 ? gs[0] : {}).id; }
    if (!gid || !b.hasGuild(gid)) throw new Error('Set "guild" (server ID).');
    return { b, gid, s: b.sess(gid) };
  };
  const h = (fn) => (req, res) => Promise.resolve().then(() => fn(req, res)).catch((e) => res.status(e.status || 400).json({ error: e.message }));
  r.get('/bots/:id/status', h((req, res) => {
    const { b, gid, s } = pick(req), room = b.room(gid), ch = room?.channels.find((c) => c.id === s.channelId);
    res.json({ guild: gid, channel: ch ? { id: ch.id, name: ch.name, members: ch.members.map((m) => ({ id: m.id, name: m.name, bot: m.bot, speaking: m.speaking })) } : null, selfMute: s.selfMute, selfDeaf: s.selfDeaf, playing: s.playing?.label || null, queue: s.queue.length, music: s.musicState() });
  }));
  r.post('/bots/:id/actions', h(async (req, res) => {
    const { b, gid, s } = pick(req), a = String(req.body?.action || ''), by = `API key "${req.key.name}"`;
    const need = (sc) => { if (!req.key.scopes.includes(sc)) throw Object.assign(new Error(`Key lacks "${sc}" permission.`), { status: 403 }); };
    const inCh = () => { if (!s.channelId) throw new Error('Bot is not in a voice channel.'); };
    const str = (v, n) => String(v ?? '').trim().slice(0, n);
    const meta = { source: 'api', actor: req.key.name, ip: req.ip, action: 'api.' + a };
    switch (a) {
      case 'tts': { need('tts'); inCh(); const text = str(req.body.text, 500); if (!text) throw new Error('"text" is required.'); s.enqueue({ text, engine: str(req.body.engine, 16) || 'edge', lang: str(req.body.lang, 10) || 'auto', voice: str(req.body.voice, 64), rate: req.body.rate, label: text.slice(0, 60) }); b.log(`${by} queued TTS`, meta); break; }
      case 'sound': { need('sound'); inCh(); const row = req.body.id ? q('SELECT id,name,file FROM sounds WHERE id=? AND bot_id=?').get(Number(req.body.id), b.id) : q('SELECT id,name,file FROM sounds WHERE bot_id=? AND name=? COLLATE NOCASE').get(b.id, str(req.body.name, 32));
        if (!row) throw new Error('Sound not found.'); s.enqueue({ file: path.join(DATA, 'sounds', row.file), soundKey: String(row.id), label: row.name }); b.log(`${by} played ${row.name}`, meta); break; }
      case 'join': need('move'); await s.join(str(req.body.channel, 25), by); break;
      case 'leave': need('move'); if (s.channelId) s.leave(by); break;
      case 'mute': need('self'); inCh(); s.setSelf({ mute: req.body.on !== false }, by); break;
      case 'deafen': need('self'); inCh(); s.setSelf({ deaf: req.body.on !== false }, by); break;
      case 'stop': if (!req.key.scopes.some((x) => x === 'tts' || x === 'sound')) need('tts'); s.stopAudio(by); break;
      case 'music': { need('music'); const msg = await require('./musiccmd').control(s, str(req.body.do, 12), req.body.query ?? req.body.value, by); return res.json({ ok: true, message: msg, music: s.musicState() }); }
      case 'chat': { need('chat'); const t = str(req.body.text, 2000); if (!t) throw new Error('"text" is required.'); await b.sendChat(gid, t, by); break; }
      default: throw new Error('Unknown action. Use: tts, sound, join, leave, mute, deafen, stop, chat, music.');
    }
    res.json({ ok: true });
  }));
  r.use((req, res) => res.status(404).json({ error: 'Not found.' }));
  return r;
}
module.exports = { emit, manage, v1, SCOPES, EVENTS };
