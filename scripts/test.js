'use strict';
// Smoke tests against a running VoiceLink (npm test). Changes nothing for good: what it adds, it removes.
//   VL_URL (default https://localhost:3051), VL_USER + VL_PASS (an admin account), VL_DATA (default ./data)
//   VL_BOT (bot id, default: the first one), VL_GUILD (a Discord server the bot is in, for the access checks). Desktop app checks run too when desktop/node_modules has Electron.
// The app-sign-in checks use a made-up Discord ID (nobody's account), written straight into the local database.

const fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawnSync } = require('child_process');
const URL0 = (process.env.VL_URL || 'https://localhost:3051').replace(/\/+$/, ''), ROOT = path.join(__dirname, '..');
if (['localhost', '127.0.0.1', '[::1]'].includes(new URL(URL0).hostname)) process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
const DATA = require('../server/device').dataDir(), FAKE = '100000000000000001'; // the active profile's folder
let cookie = '', pass = 0, fail = 0, skip = 0;
const res = [], ok = (c, m) => { if (!c) throw new Error(m || 'check failed'); };
async function req(method, p, { body, form, headers = {}, origin = true } = {}) {
  const h = { ...headers }; if (cookie) h.Cookie = cookie; if (origin && method !== 'GET') h.Origin = URL0;
  let b; if (form) b = form; else if (body !== undefined) { b = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
  const r = await fetch(URL0 + p, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc && /^vl=/.test(sc)) cookie = sc.split(';')[0];
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text, headers: r.headers };
}
const app = (method, p, token, body) => req(method, '/api/app' + p, { body, headers: token ? { Authorization: `Bearer ${token}` } : {}, origin: false });
async function t(name, fn) { try { const r = await fn(); if (r === 'skip') { skip++; res.push(['SKIP', name]); } else { pass++; res.push(['PASS', name]); } } catch (e) { fail++; res.push(['FAIL', name, e.message]); } }
function wav(sec = 0.3, hz = 660) { // a short sine tone, so no sample file is needed
  const n = Math.floor(8000 * sec), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * hz * i / 8000) * 8000), 44 + i * 2); return b;
}

(async () => {
  let bot, token, db, guild;
  // ---- server ----
  await t('music controls (/music, buttons, API, schedules)', async () => {
    const m = require('../server/musiccmd'), L = [], s = { channelId: '1', music: { label: 'A', dur: 200 }, musicQ: [{ label: 'B' }, { label: 'C' }], repeat: 'off', mixer: { musicVol: 1, musicClip: () => ({ paused: false, played: 0 }) }, bot: { log: () => {} },
      musicCtl: (x) => L.push(x.do), emitQueue() {}, stopMusic() { this.music = null; }, musicState() { return { label: 'A', repeat: this.repeat, dur: 200, pos: 0, paused: false, vol: 1, queue: ['B', 'C'] }; } };
    ok(m.CMD.toJSON().options.length <= 25, 'too many subcommands'); ok(m.secs('1:30') === 90 && m.secs('x') === null, 'time parse');
    ok(await m.control(s, 'pause', null, 't') === 'Paused.' && await m.control(s, 'volume', 50, 't') === 'Music volume 50%.' && /Removed: C/.test(await m.control(s, 'remove', 2, 't')), 'controls');
    ok(await m.control(s, 'repeat', 'one', 't') === 'Repeat: this song.' && s.repeat === 'one', 'repeat'); ok(L.join() === 'pause,vol,remove', L.join());
    await m.control(s, 'nope').then(() => { throw new Error('bad action accepted'); }, () => {});
  });
  await t('panel page loads with security headers', async () => { const r = await req('GET', '/'); ok(r.status === 200, `status ${r.status}`); ok(r.headers.get('x-content-type-options') === 'nosniff', 'no nosniff header'); ok(/content-security-policy/i.test([...r.headers.keys()].join()), 'no CSP'); });
  await t('config endpoint', async () => { const r = await req('GET', '/api/config'); ok(r.status === 200 && 'registration' in r.json); });
  await t('API refuses a POST from another site (CSRF)', async () => { const r = await req('POST', '/api/login', { body: { username: 'x', password: 'y' }, origin: false }); ok(r.status === 403, `status ${r.status}`); });
  await t('wrong password is refused', async () => { const r = await req('POST', '/api/login', { body: { username: process.env.VL_USER || 'x', password: 'wrong-' + Date.now() } }); ok(r.status >= 400 && r.status < 500, `status ${r.status}`); });
  await t('admin sign-in', async () => {
    if (!process.env.VL_USER) return 'skip';
    const r = await req('POST', '/api/login', { body: { username: process.env.VL_USER, password: process.env.VL_PASS } }); ok(r.status === 200, r.json?.error);
    const me = await req('GET', '/api/me'); ok(me.json?.role === 'admin', 'not admin');
  });
  if (process.env.VL_TEST_FIXTURE) await t('local speech availability and preview', async () => {
    const voices = await req('GET', '/api/tts/voices');
    ok(voices.json.en.length && Array.isArray(voices.json.qwen));
    const body = { engine: 'qwen', voice: 'aiden', text: 'Hello, welcome to VoiceLink!' };
    const preview = () => req('POST', '/api/tts/preview', { body });
    const r = await preview();
    if (!voices.json.qwen.length) return ok(r.status === 400 && /unavailable/.test(r.json.error));
    ok(r.status === 200 && r.headers.get('content-type') === 'audio/wav' && r.text.startsWith('RIFF'), r.json?.error);
    ok((await preview()).text === r.text, 'Cached preview differs');
  });
  await t('bot is listed and online', async () => {
    if (!cookie) return 'skip'; const r = await req('GET', '/api/bots'); ok(r.status === 200 && r.json.length, 'no bots');
    bot = r.json.find((b) => String(b.id) === String(process.env.VL_BOT || r.json[0].id)); ok(bot?.status === 'online', `bot status ${bot?.status}: ${bot?.error || ''}`);
  });
  await t('health endpoint', async () => { if (!cookie) return 'skip'; const r = await req('GET', '/api/admin/health'); ok(r.status === 200, `status ${r.status}`); });
  await t('custom sound: add board, upload, list, download, trim, delete', async () => {
    if (!bot) return 'skip'; const B = `/api/bots/${bot.id}`, name = `zz test ${Date.now() % 1e6}`;
    const bd = await req('POST', `${B}/boards`, { body: { name, emoji: '🧪' } }); ok(bd.status === 200, bd.json?.error);
    const boardId = bd.json.id ?? (await req('GET', `${B}/boards`)).json.find((x) => x.name === name)?.id;
    const fd = new FormData(); fd.append('file', new Blob([wav()], { type: 'audio/wav' }), 'tone.wav'); fd.append('name', name); fd.append('board', String(boardId));
    const up = await req('POST', `${B}/sounds`, { form: fd }); ok(up.status === 200, up.json?.error);
    const s = (await req('GET', `${B}/sounds`)).json.find((x) => x.name === name); ok(s && s.boards.includes(boardId), 'not on the board');
    const f = await fetch(`${URL0}${B}/sounds/${s.id}/file?v=${s.v}`, { headers: { Cookie: cookie } }); ok(f.status === 200 && f.headers.get('content-type') === 'audio/wav' && (await f.arrayBuffer()).byteLength > 1000, 'WAV download');
    const history = process.env.VL_TEST_FIXTURE === '1' && new (require('node:sqlite').DatabaseSync)(path.join(DATA, 'voicelink.db'));
    if (history) {
      const file = path.join(DATA, 'sounds', history.prepare('SELECT file FROM sounds WHERE id=?').get(s.id).file);
      history.prepare('INSERT INTO sess_state VALUES(?,?,?)').run(bot.id, FAKE, JSON.stringify({ history: [{ file, label: name, ss: 0.2 }] }));
    }
    const edit = (start, end) => req('PATCH', `${B}/sounds/${s.id}`, { body: { name, trim: { start, end, v: s.v } } });
    ok((await edit(1, 0)).status === 400 && (await edit(0, 121)).status === 400, 'invalid trim');
    ok((await edit(3, 4)).status === 400, 'empty trim');
    ok((await edit(0.05, 0.2)).status === 200, 'trim sound');
    ok((await edit(0, 0.1)).status === 400, 'stale edit');
    const cut = (await req('GET', `${B}/sounds`)).json.find(x => x.id === s.id);
    ok(cut.v !== s.v && cut.boards.includes(boardId), 'trim version and board');
    if (history) {
      const saved = JSON.parse(history.prepare('SELECT data FROM sess_state WHERE bot_id=? AND guild_id=?').get(bot.id, FAKE).data).history[0];
      ok(path.basename(saved.file).startsWith(cut.v) && fs.existsSync(saved.file) && saved.ss == null, 'replay uses trimmed audio');
      history.prepare('DELETE FROM sess_state WHERE bot_id=? AND guild_id=?').run(bot.id, FAKE);
      history.close();
    }
    ok((await req('DELETE', `${B}/sounds/${s.id}`)).status === 200, 'delete sound'); ok((await req('DELETE', `${B}/boards/${boardId}`)).status === 200, 'delete board');
    ok(!(await req('GET', `${B}/sounds`)).json.some((x) => x.name === name), 'sound still there');
  });
  await t('backup download works (passphrase needed)', async () => { if (!cookie) return 'skip'; ok((await req('POST', '/api/admin/backup', { body: {} })).status === 400); const r = await req('POST', '/api/admin/backup', { body: { passphrase: 'test-pass-' + Date.now() } }); ok(r.status === 200 && r.text.length > 100); });
  // ---- desktop app API ----
  await t('app sign-in is on for the bot', async () => { if (!bot) return 'skip'; const r = await req('GET', `/api/bots/${bot.id}/app`); ok(r.json?.on === true, 'off: turn it on in Bot settings'); ok(/^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(r.json.redirect)); });
  await t('app: public bot list', async () => { const r = await app('GET', '/bots'); ok(r.status === 200 && r.json.some((b) => b.appId && b.online), JSON.stringify(r.json)); bot ||= r.json[0]; });
  await t('app: no token → 401 "signin"', async () => { const r = await app('GET', '/me'); ok(r.status === 401 && r.json.code === 'signin'); });
  await t('app: forged token → 401', async () => { const r = await app('GET', '/me', 'vla_' + crypto.randomBytes(32).toString('base64url')); ok(r.status === 401); });
  await t('app: login with a bad redirect is refused', async () => { const r = await app('POST', '/login', null, { bot: bot.id, code: 'x', redirect: 'https://evil.example/callback' }); ok(r.status === 400, `status ${r.status}`); });
  await t('app: login with a fake Discord code is refused by Discord', async () => { const r = await app('POST', '/login', null, { bot: bot.id, code: 'not-a-real-code', redirect: 'http://127.0.0.1:43871/callback' }); ok(r.status === 401 && /Discord refused/.test(r.json.error), r.json?.error); });
  await t('app: test session (made-up Discord ID, local database)', async () => {
    const f = path.join(DATA, 'voicelink.db'); if (!fs.existsSync(f)) return 'skip';
    const { DatabaseSync } = require('node:sqlite'); db = new DatabaseSync(f); token = 'vla_test_' + crypto.randomBytes(24).toString('hex');
    db.prepare('INSERT INTO app_sessions(hash,bot_id,user_id,name,avatar,expires,last_seen) VALUES(?,?,?,?,?,?,?)').run(crypto.createHash('sha256').update(token).digest('hex'), bot.id, FAKE, 'Test user', null, Date.now() + 6e5, Date.now());
  });
  await t('app: /me — signed in, bot online, not in any shared server', async () => { if (!token) return 'skip'; const r = await app('GET', '/me', token); ok(r.status === 200 && r.json.user.id === FAKE && r.json.bot.online, JSON.stringify(r.json).slice(0, 200)); ok(r.json.guilds.length === 0 && r.json.botGuilds >= 1, 'guild counts'); ok(/^https:\/\/discord\.com\/oauth2\/authorize/.test(r.json.bot.invite)); });
  await t('app: server the bot is not in → 403 "noguild"', async () => { if (!token) return 'skip'; const r = await app('GET', '/state?g=123', token); ok(r.status === 403 && r.json.code === 'noguild', JSON.stringify(r.json)); });
  await t('app: server where I am not a member → 403 "notmember" (state, sounds, play)', async () => {
    guild = process.env.VL_GUILD; if (!token || !guild) return 'skip'; // VL_GUILD: a server the bot is in
    for (const [m, p, body] of [['GET', `/state?g=${guild}`], ['GET', `/sounds?g=${guild}`], ['POST', '/play', { g: guild, key: 'c1' }]]) { const r = await app(m, p, token, body); ok(r.status === 403 && r.json.code === 'notmember', `${p}: ${JSON.stringify(r.json)}`); }
  });
  await t('app: bad sound key → 400', async () => { if (!token) return 'skip'; const r = await app('POST', '/play', token, { g: '1', key: 'zz' }); ok(r.status === 400); });
  await t('app: sign out ends the session', async () => { if (!token) return 'skip'; ok((await app('POST', '/logout', token)).status === 200); ok((await app('GET', '/me', token)).status === 401); });
  // ---- desktop app UI (Electron) ----
  const electron = path.join(ROOT, 'desktop', 'node_modules', 'electron', 'dist', process.platform === 'linux' ? 'electron' : 'electron.exe');
  await t('desktop app UI: sign-in, certificate trust, guide, menu, offline', async () => {
    if (!fs.existsSync(electron) || !URL0.startsWith('https://')) return 'skip';
    if (db) { token = 'vla_test_' + crypto.randomBytes(24).toString('hex'); db.prepare('INSERT INTO app_sessions(hash,bot_id,user_id,name,avatar,expires,last_seen) VALUES(?,?,?,?,?,?,?)').run(crypto.createHash('sha256').update(token).digest('hex'), bot.id, FAKE, 'Test user', null, Date.now() + 6e5, Date.now()); }
    const env = { ...process.env, VL_URL: URL0, VL_APP_TOKEN: token || '' };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_TLS_REJECT_UNAUTHORIZED;
    const args = [path.join(ROOT, 'desktop', 'test', 'ui.js')];
    if (process.platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY) args.unshift('--ozone-platform=headless');
    if (process.platform === 'linux' && env.VL_TEST_FIXTURE === '1') args.unshift('--password-store=basic'); // disposable test identities only
    const r = spawnSync(electron, args, { env, encoding: 'utf8', timeout: 120000 });
    const out = (r.stdout || '') + (r.stderr || ''); const fails = out.split('\n').filter((l) => l.startsWith('UI FAIL'));
    ok(/UI DONE/.test(out), 'UI test did not finish: ' + out.slice(-400)); ok(!fails.length, fails.join('; '));
    console.log(out.split('\n').filter((l) => l.startsWith('UI ')).map((l) => '    ' + l).join('\n'));
  });
  if (db) { db.prepare('DELETE FROM app_sessions WHERE user_id=?').run(FAKE); db.close(); }
  // ---- installers ----
  await t('installers are built (dist/)', async () => { const d = path.join(ROOT, 'dist'); if (!fs.existsSync(d)) return 'skip'; const l = fs.readdirSync(d); ok(l.some((f) => /^VoiceLink-Setup-.*\.exe$/.test(f)), 'no server setup'); ok(l.some((f) => /^VoiceLink Soundboard Setup .*\.exe$/.test(f)), 'no app setup'); });

  for (const [s, n, e] of res) console.log(`${s === 'PASS' ? '✔' : s === 'SKIP' ? '–' : '✘'} ${s}  ${n}${e ? `\n      ${e}` : ''}`);
  console.log(`\n${pass} passed, ${fail} failed, ${skip} skipped`); process.exit(fail ? 1 : 0);
})();
