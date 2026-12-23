'use strict';
// API for the VoiceLink desktop soundboard app (desktop/). People sign in with Discord (OAuth2, scope "identify");
// what they may do comes from the bot's Discord access list (access.js), checked again on every request.
// Bearer tokens, no cookies, so it sits before the cookie + Origin (CSRF) middleware, like /api/v1.
const crypto = require('crypto'), path = require('path'), express = require('express'), multer = require('multer');
const { db, q, enc, dec, DATA, getSetting, setSetting } = require('./db');
const { sha, limited } = require('./auth');
const boards = require('./boards'), panel = require('./panel'), { access } = require('./access');

db.exec('CREATE TABLE IF NOT EXISTS app_sessions(hash TEXT PRIMARY KEY, bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE, user_id TEXT, name TEXT, avatar TEXT, expires INTEGER, last_seen INTEGER)');
const TTL = 30 * 864e5, REDIRECT = /^http:\/\/127\.0\.0\.1:\d{2,5}\/callback$/;
const PERMS = 1024 + 2048 + 65536 + 1048576 + 32768 + 2097152 + 4194304 + 8388608 + 16777216 + 33554432 + 67108864;
const secretKey = (id) => `app_oauth_${id}`;
const getSecret = (id) => { const v = getSetting(secretKey(id)); return v ? dec(v) : null; };
const fail = (msg, status = 400, extra) => Object.assign(new Error(msg), { status, extra });
const wrap = (fn) => (req, res) => Promise.resolve().then(() => fn(req, res)).catch((e) => res.status(e.status || 400).json({ error: e.message, ...e.extra }));
const invite = (appId) => appId && `https://discord.com/oauth2/authorize?client_id=${appId}&scope=bot%20applications.commands&permissions=${PERMS}`;

// What the person may do in one server: member? which permissions? where are they and the bot in voice?
async function guildState(bot, g, uid) {
  let m = g.members.cache.get(uid); if (!m) try { m = await g.members.fetch(uid); } catch { m = null; }
  const s = bot.sessions.get(g.id), botCh = s?.channelId ? g.channels.cache.get(s.channelId) : null, myCh = g.voiceStates.cache.get(uid)?.channel || null;
  const can = m ? access(bot, { user: { id: uid }, guildId: g.id, memberPermissions: m.permissions }) : new Set();
  if (can.has('admin')) can.add('upload');
  return { id: g.id, name: g.name, icon: g.iconURL({ size: 64 }), member: !!m, m, can: [...can],
    voice: { bot: botCh && { id: botCh.id, name: botCh.name }, me: myCh && { id: myCh.id, name: myCh.name }, same: !!botCh && botCh.id === myCh?.id, muted: !!s?.selfMute } };
}
const strip = ({ m, ...g }) => g;

function routes(app, hub) {
  const r = express.Router(); r.use(express.json({ limit: '16kb' }), (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  const bot = (id) => { const b = hub.bots.get(Number(id)); if (!b || !getSecret(b.id)) throw fail('This bot does not allow app sign-in. Ask the VoiceLink admin.', 404); return b; };
  const standby = (b) => (b.standby ? b.info().standby.by || 'another device' : null); // same bot running on a linked device (1.2.0)
  const online = (b) => {
    if (b.status !== 'online' || !b.client?.isReady()) throw fail('The bot is offline right now. Try again in a minute.', 503, { code: 'offline' });
    if (b.standby) throw fail(`${b.name} is in use on ${standby(b)} right now. Connect to the VoiceLink server there, or ask the admin to take it over here.`, 503, { code: 'standby' });
  };
  const auth = (req, res, next) => {
    const t = (req.headers.authorization || '').replace(/^Bearer /, ''), s = t && q('SELECT rowid,* FROM app_sessions WHERE hash=? AND expires>?').get(sha(t), Date.now());
    if (!s) return res.status(401).json({ error: 'Sign in again.', code: 'signin' });
    const b = hub.bots.get(s.bot_id); if (!b) return res.status(401).json({ error: 'This bot was removed. Sign in again.', code: 'signin' });
    if (Date.now() - s.last_seen > 6e4) q('UPDATE app_sessions SET last_seen=? WHERE rowid=?').run(Date.now(), s.rowid);
    req.s = s; req.bot = b; next();
  };
  // One server, with the checks every action needs. need = a permission the action needs.
  const inGuild = async (req, need) => {
    online(req.bot); const g = req.bot.client.guilds.cache.get(String(req.body?.g || req.query.g || ''));
    if (!g) throw fail(`${req.bot.name} is not in that server.`, 403, { code: 'noguild' });
    const st = await guildState(req.bot, g, req.s.user_id);
    if (!st.member) throw fail(`You are not in ${g.name}. Join it with this Discord account, or sign in with another one.`, 403, { code: 'notmember' });
    if (need && !need.some((x) => st.can.includes(x))) throw fail('You do not have permission for this. Ask a server admin, or sign in with an account that has it.', 403, { code: 'noaccess' });
    return { g, st };
  };

  // Bots that allow app sign-in (public: the sign-in screen lists them).
  r.get('/bots', (req, res) => res.json([...hub.bots.values()].filter((b) => getSecret(b.id)).map((b) => ({ id: b.id, name: b.name, appId: b.client?.user?.id || getSetting(`app_id_${b.id}`), avatar: b.client?.user?.displayAvatarURL({ size: 64 }), online: b.status === 'online', standby: standby(b) }))));

  r.post('/login', wrap(async (req, res) => {
    if (limited('applogin:' + (req.ip || ''), 20)) throw fail('Too many sign-ins. Wait a few minutes.', 429);
    const b = bot(req.body?.bot), code = String(req.body?.code || ''), redirect = String(req.body?.redirect || '');
    const appId = b.client?.user?.id || getSetting(`app_id_${b.id}`);
    if (!code || !REDIRECT.test(redirect) || !appId) throw fail('Bad sign-in request.');
    const tok = await fetch('https://discord.com/api/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: appId, client_secret: getSecret(b.id), grant_type: 'authorization_code', code, redirect_uri: redirect }) }).then((x) => x.json());
    if (!tok.access_token) throw fail(`Discord refused the sign-in (${tok.error_description || tok.error || 'unknown'}).`, 401);
    const u = await fetch('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${tok.access_token}` } }).then((x) => x.json());
    fetch('https://discord.com/api/oauth2/token/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: tok.access_token, client_id: appId, client_secret: getSecret(b.id) }) }).catch(() => {}); // we only needed who it is
    if (!u.id) throw fail('Could not read your Discord account.', 401);
    const t = 'vla_' + crypto.randomBytes(32).toString('base64url'), name = u.global_name || u.username, avatar = u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64` : null;
    q('INSERT INTO app_sessions(hash,bot_id,user_id,name,avatar,expires,last_seen) VALUES(?,?,?,?,?,?,?)').run(sha(t), b.id, u.id, name, avatar, Date.now() + TTL, Date.now());
    b.log(`${u.username} signed in to the desktop app`);
    res.json({ token: t, user: { id: u.id, name, avatar } });
  }));
  r.post('/logout', auth, (req, res) => { q('DELETE FROM app_sessions WHERE rowid=?').run(req.s.rowid); res.json({ ok: true }); });

  // Who I am and, per server the bot is in, what I may do. Servers I am not in are left out (but counted).
  r.get('/me', auth, wrap(async (req, res) => {
    const b = req.bot, user = { id: req.s.user_id, name: req.s.name, avatar: req.s.avatar }, info = { id: b.id, name: b.name, online: b.status === 'online', standby: standby(b), avatar: b.client?.user?.displayAvatarURL({ size: 64 }), invite: invite(b.client?.user?.id) };
    if (b.status !== 'online' || !b.client?.isReady()) return res.json({ user, bot: info, guilds: [], botGuilds: 0 });
    const all = [...b.client.guilds.cache.values()], gs = await Promise.all(all.map((g) => guildState(b, g, req.s.user_id)));
    res.json({ user, bot: info, guilds: gs.filter((g) => g.member).map(strip), botGuilds: all.length });
  }));
  // Live state for one server, polled every few seconds: voice + a tag that changes when the sound list changes.
  r.get('/state', auth, wrap(async (req, res) => {
    const { g, st } = await inGuild(req);
    res.json({ ...strip(st), tag: sha(JSON.stringify([boards.list(req.bot.id, 0), boards.boards(req.bot.id), req.bot._panelDs?.get(g.id)?.ts || 0])).slice(0, 16) });
  }));
  // The sound list (custom boards + Discord sounds), with an ETag so the app's cache answers most loads.
  r.get('/sounds', auth, wrap(async (req, res) => {
    const { g, st } = await inGuild(req, ['sounds', 'discord']); const out = { custom: null, discord: null };
    if (st.can.includes('sounds')) out.custom = { boards: boards.boards(req.bot.id), sounds: boards.list(req.bot.id, 0).map(({ fav, ...s }) => s) };
    if (st.can.includes('discord')) {
      const m = (req.bot._panelDs ||= new Map()), c = m.get(g.id); let list = c?.list;
      if (!c || req.query.fresh) { const d = await req.bot.discordSounds(g.id); list = [...d.guild, ...d.defaults]; m.set(g.id, { ts: Date.now(), list }); }
      out.discord = list.map((s) => ({ id: s.id, name: s.name, emoji: s.emoji, emojiId: s.emojiId || null, own: !!s.src, locked: !!s.locked }));
    }
    const tag = '"' + sha(JSON.stringify(out)).slice(0, 20) + '"'; res.set('ETag', tag);
    if (req.headers['if-none-match'] === tag) return res.status(304).end();
    res.json(out);
  }));
  // A custom sound's audio, for preview in the app. The app keeps it on disk; v = part of the file name, so it never goes stale.
  r.get('/file/:sid', auth, wrap(async (req, res) => {
    await inGuild(req, ['sounds']);
    const s = q('SELECT file FROM sounds WHERE id=? AND bot_id=?').get(Number(req.params.sid), req.bot.id); if (!s) throw fail('That sound no longer exists.', 404);
    res.set('Cache-Control', 'private, max-age=604800, immutable').type('application/octet-stream').sendFile(path.join(DATA, 'sounds', s.file));
  }));
  r.post('/play', auth, wrap(async (req, res) => {
    const key = String(req.body?.key || ''); if (!/^[cd]\d{1,25}$/.test(key)) throw fail('Bad sound.');
    const { g, st } = await inGuild(req, [key[0] === 'd' ? 'discord' : 'sounds']);
    if (!st.voice.bot) throw fail(`${req.bot.name} is not in a voice channel in ${g.name}.`, 409, { code: 'botvoice' });
    if (!st.voice.same) throw fail(`Join ${st.voice.bot.name} first: you must be in the same voice channel as the bot.`, 409, { code: 'samevoice' });
    const m = st.m, i = { guildId: g.id, member: m, user: { id: m.id, username: `${m.user.username} (desktop app)` } };
    await panel.play(req.bot, i, new Set(st.can), key, { spam: true }); res.json({ ok: true });
  }));
  r.post('/stop', auth, wrap(async (req, res) => { const { g } = await inGuild(req, ['sounds', 'discord']); req.bot.sess(g.id).stopMine(req.s.user_id); res.json({ ok: true }); }));
  // Add a custom sound: needs "Add sounds" (or server manager / bot owner).
  const up = multer({ storage: multer.memoryStorage(), limits: { fileSize: 3 * 1024 * 1024, files: 1 }, fileFilter: (req, f, cb) => cb(null, /^(audio\/|video\/(mp4|webm|ogg))/.test(f.mimetype)) });
  r.post('/sounds', auth, up.single('file'), wrap(async (req, res) => {
    req.body ||= {}; await inGuild(req, ['upload']);
    if (limited('appup:' + req.s.user_id, 30, 36e5)) throw fail('You added many sounds in a short time. Try again later.', 429);
    if (!req.file) throw fail('Pick an audio file (MP3, OGG, WAV…, max 3 MB).');
    const name = String(req.body.name || req.file.originalname.replace(/\.[^.]+$/, '')).trim().slice(0, 32) || 'Sound';
    const id = boards.addSound(req.bot.id, name, req.file.buffer, req.body.board);
    if (req.body.emoji) q('UPDATE sounds SET emoji=? WHERE id=?').run([...new Intl.Segmenter().segment(String(req.body.emoji).trim())][0]?.segment.slice(0, 32) || null, id);
    req.bot.log(`${req.s.name} added the sound "${name}" from the desktop app`); hub.toBot(req.bot.id, { t: 'sounds' }); res.json({ ok: true, id });
  }));
  app.use('/api/app', r);
}
// Web panel side (cookie, owner only): turn app sign-in on with the Discord app's client secret, or off.
function adminRoutes(app, { need, botAccess, wrap: w }) {
  app.get('/api/bots/:id/app', need, botAccess('owner'), (req, res) => res.json({ on: !!getSecret(req.bot.id), redirect: 'http://127.0.0.1:43871/callback', invite: invite(req.bot.client?.user?.id) }));
  app.put('/api/bots/:id/app', need, botAccess('owner'), w((req, res) => {
    const s = String(req.body?.secret || '').trim();
    if (!s) { setSetting(secretKey(req.bot.id), ''); q('DELETE FROM app_sessions WHERE bot_id=?').run(req.bot.id); req.bot.log('Desktop app sign-in turned off'); return res.json({ on: false }); }
    if (!/^[\w-]{20,64}$/.test(s)) throw new Error('That does not look like a client secret (Developer Portal > OAuth2).');
    setSetting(secretKey(req.bot.id), enc(s)); if (req.bot.client?.user?.id) setSetting(`app_id_${req.bot.id}`, req.bot.client.user.id);
    req.bot.log('Desktop app sign-in turned on'); res.json({ on: true });
  }));
}
setInterval(() => q('DELETE FROM app_sessions WHERE expires<?').run(Date.now()), 36e5).unref();
module.exports = { routes, adminRoutes };
