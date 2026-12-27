'use strict';
// VoiceLink Soundboard (Windows). Main process: settings, Discord sign-in, server certificate trust, API calls, caches.
// The sign-in token never reaches the page: it is kept here, encrypted with Windows (safeStorage).
const { app, BrowserWindow, ipcMain, session, safeStorage, shell, Menu } = require('electron');
const path = require('path'), fs = require('fs'), crypto = require('crypto'), tls = require('tls'), https = require('https'), net = require('net');

const REDIRECT = 'http://127.0.0.1:43871/callback'; // registered in the Discord app; never really opened, caught below
const DIR = app.getPath('userData'), CACHE = path.join(DIR, 'cache'), AUDIO = path.join(CACHE, 'audio');
fs.mkdirSync(AUDIO, { recursive: true });
const CFG = path.join(DIR, 'config.json'), TOKEN = path.join(DIR, 'token.bin'), VAULT = path.join(DIR, 'accounts.bin');
let cfg = { server: 'https://localhost:3051', bot: null, trusted: {}, accounts: [], current: null };
try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CFG, 'utf8')) }; } catch {}
const save = () => fs.writeFileSync(CFG, JSON.stringify(cfg, null, 2));
const getToken = () => { try { return safeStorage.decryptString(fs.readFileSync(TOKEN)); } catch { return null; } };
const setToken = (t) => (t ? fs.writeFileSync(TOKEN, safeStorage.encryptString(t)) : fs.rmSync(TOKEN, { force: true }));
// Saved accounts (fast switch): token.bin is the account in use; accounts.bin keeps every signed-in account's token
// (encrypted with Windows), and cfg.accounts their name, picture, server and bot. Switching swaps tokens: no Discord sign-in.
const vault = () => { try { return JSON.parse(safeStorage.decryptString(fs.readFileSync(VAULT))); } catch { return {}; } };
const setVault = (v) => fs.writeFileSync(VAULT, safeStorage.encryptString(JSON.stringify(v)));
const forget = (key) => { if (!key) return; const v = vault(); delete v[key]; setVault(v); cfg.accounts = cfg.accounts.filter((a) => a.key !== key); if (cfg.current === key) cfg.current = null; save(); };
function remember(user, botName) { // called after /me works: keep this token under server + bot + Discord user
  const t = getToken(); if (!t || !user?.id) return { ok: false };
  const key = `${cfg.server}|${cfg.bot}|${user.id}`, v = vault(); v[key] = t; setVault(v);
  const a = { key, server: cfg.server, bot: cfg.bot, botName, uid: user.id, name: user.name, avatar: user.avatar };
  cfg.accounts = [a, ...cfg.accounts.filter((x) => x.key !== key)].slice(0, 20); cfg.current = key; save(); return { ok: true };
}
function switchTo(key) {
  const a = cfg.accounts.find((x) => x.key === key), t = vault()[key]; if (!a || !t) { forget(key); return { error: 'That account is no longer saved. Sign in again.' }; }
  cfg.server = a.server; cfg.bot = a.bot; cfg.current = key; save(); setToken(t); return { ok: true };
}
const host = () => { try { return new URL(cfg.server).host; } catch { return ''; } };

// Self-signed server certificates: trusted once per server by SHA-256 fingerprint (the person confirms it in the app).
// Requests go through Node's https with our own check, done before anything (like the token) is sent.
const pending = {}; // host -> fingerprint offered on the last failed check
function connect(u) {
  return new Promise((resolve, reject) => {
    const port = Number(u.port) || 443, sock = tls.connect({ host: u.hostname, port, servername: net.isIP(u.hostname) ? undefined : u.hostname, rejectUnauthorized: false, ALPNProtocols: ['http/1.1'] });
    sock.setTimeout(8000, () => sock.destroy(new Error('timeout')));
    sock.once('error', reject);
    sock.once('secureConnect', () => {
      const c = sock.getPeerCertificate(), fp = c?.fingerprint256, known = cfg.trusted[u.host];
      if (sock.authorized || (fp && known === fp)) { sock.setTimeout(0); return resolve(sock); }
      sock.destroy(); pending[u.host] = { fp, subject: c?.subject?.CN, changed: !!known };
      reject(Object.assign(new Error('untrusted'), { code: 'trust' }));
    });
  });
}
function request(method, url, headers, body) {
  const u = new URL(url);
  return connect(u).then((sock) => new Promise((resolve, reject) => {
    const rq = https.request(u, { method, headers: { ...headers, ...(body ? { 'Content-Length': body.length } : {}) }, createConnection: () => sock, agent: false, rejectUnauthorized: false /* checked in connect() */ }, (res) => {
      const parts = []; res.on('data', (d) => parts.push(d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, buf: Buffer.concat(parts) }));
    });
    rq.setTimeout(30000, () => rq.destroy(new Error('timeout'))); rq.on('error', reject); rq.end(body);
  }));
}

let win;
async function call(method, p, { body, form, headers = {}, raw } = {}) {
  const t = getToken(); if (t) headers.Authorization = `Bearer ${t}`;
  let b; if (form) { const fd = new FormData(); for (const [k, v] of Object.entries(form)) k === 'file' ? fd.append(k, v, 'sound') : fd.append(k, v); const rq = new Request('http://x/', { method: 'POST', body: fd }); b = Buffer.from(await rq.arrayBuffer()); headers['Content-Type'] = rq.headers.get('content-type'); }
  else if (body) { b = Buffer.from(JSON.stringify(body)); headers['Content-Type'] = 'application/json'; }
  let r; try { r = await request(method, cfg.server.replace(/\/+$/, '') + '/api/app' + p, headers, b); }
  catch (e) {
    if (e.code === 'trust') { const c = pending[host()]; return { status: 0, code: 'trust', cert: c, error: c.changed ? 'The server certificate CHANGED since you trusted it. Only continue if you know why (for example the server was reinstalled).' : 'This server uses its own certificate. Check it and trust it to go on.' }; }
    return { status: 0, error: `Can't reach ${cfg.server}. Is VoiceLink running, and is the address right?`, code: 'offline' };
  }
  if (raw) return r;
  let data = null; if (r.status !== 304) try { data = JSON.parse(r.buf.toString('utf8')); } catch { data = {}; }
  if (r.status === 401 && data?.code === 'signin') { setToken(null); forget(cfg.current); }
  const ok = r.status >= 200 && r.status < 300;
  return { status: r.status, etag: r.headers.etag, ...(ok || r.status === 304 ? { data } : { error: data?.error || `Error ${r.status}`, code: data?.code }) };
}

// Discord sign-in in its own window. A separate saved session keeps Discord's login; "use another account" clears it.
const discord = () => session.fromPartition('persist:discord');
function signIn(botId, appId) {
  return new Promise((resolve) => {
    const state = crypto.randomBytes(16).toString('hex');
    const w = new BrowserWindow({ parent: win, modal: true, width: 520, height: 760, title: 'Sign in with Discord', autoHideMenuBar: true, backgroundColor: '#0e1014', webPreferences: { partition: 'persist:discord', sandbox: true } });
    let done = false; const finish = (v) => { if (done) return; done = true; resolve(v); if (!w.isDestroyed()) w.close(); };
    discord().webRequest.onBeforeRequest({ urls: ['http://127.0.0.1:43871/*'] }, async (d, cb) => {
      cb({ cancel: true }); const u = new URL(d.url);
      if (u.searchParams.get('state') !== state) return finish({ error: 'Sign-in was interrupted. Try again.' });
      if (!u.searchParams.get('code')) return finish({ error: u.searchParams.get('error') === 'access_denied' ? 'You cancelled the sign-in.' : 'Discord did not sign you in.' });
      const r = await call('POST', '/login', { body: { bot: botId, code: u.searchParams.get('code'), redirect: REDIRECT } });
      if (r.data?.token) { setToken(r.data.token); cfg.bot = botId; save(); finish({ user: r.data.user }); } else finish({ error: r.error });
    });
    w.on('closed', () => finish({ error: null }));
    w.webContents.setWindowOpenHandler(({ url }) => { handlers.open(url); return { action: 'deny' }; });
    w.loadURL(`https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: appId, response_type: 'code', redirect_uri: REDIRECT, scope: 'identify', state, prompt: 'none' })}`);
  });
}

// Sound list cache: shown at once, then checked with the server (ETag). Kept when the server can't be reached.
const site = () => `${host().replace(/\W/g, '_')}-${cfg.bot}`; // caches per server + bot (bot ids repeat across servers)
const listFile = (g) => path.join(CACHE, `sounds-${site()}-${String(g).replace(/\D/g, '')}.json`);
async function sounds(g, fresh) {
  let c = null; try { c = JSON.parse(fs.readFileSync(listFile(g), 'utf8')); } catch {}
  const r = await call('GET', `/sounds?g=${encodeURIComponent(g)}${fresh ? '&fresh=1' : ''}`, { headers: c?.etag && !fresh ? { 'If-None-Match': c.etag } : {} });
  if (r.status === 304 && c) return { data: c.data, cached: true };
  if (r.data) { fs.writeFileSync(listFile(g), JSON.stringify({ etag: r.etag, data: r.data })); return { data: r.data }; }
  if (r.status === 0 && c) return { data: c.data, stale: true, error: r.error };
  return r;
}
// Audio for preview: on disk by sound id + version, so each file is downloaded once.
async function audio(g, sid, v) {
  const f = path.join(AUDIO, `${site()}-${Number(sid)}-${String(v).replace(/\W/g, '')}.bin`);
  if (fs.existsSync(f)) { const b = fs.readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); }
  const r = await call('GET', `/file/${Number(sid)}?g=${encodeURIComponent(g)}`, { raw: true });
  if (r.status !== 200) return null; fs.writeFileSync(f, r.buf); return r.buf.buffer.slice(r.buf.byteOffset, r.buf.byteOffset + r.buf.length);
}

const handlers = {
  config: () => ({ server: cfg.server, bot: cfg.bot, signedIn: !!getToken(), version: app.getVersion(), current: cfg.current, accounts: cfg.accounts.map(({ key, server, botName, name, avatar }) => ({ key, server, botName, name, avatar })) }),
  setServer: (s) => { s = String(s || '').trim().replace(/\/+$/, ''); if (!/^https?:\/\/[^\s/]+$/.test(s)) return { error: 'Enter an address like https://192.168.1.10:3051' }; cfg.server = s; save(); return { ok: true }; },
  trust: (fp) => { const s = pending[host()]; if (!s || s.fp !== fp) return { error: 'The certificate changed. Try again.' }; cfg.trusted[host()] = fp; save(); return { ok: true }; },
  bots: () => call('GET', '/bots'),
  signIn: (botId, appId) => signIn(botId, appId),
  addAccount: async () => { await discord().clearStorageData(); setToken(null); cfg.current = null; save(); return { ok: true }; }, // the current one stays saved
  remember: (user, botName) => remember(user, botName),
  switchTo: (key) => switchTo(key),
  signOut: async () => { await call('POST', '/logout'); setToken(null); forget(cfg.current); return { ok: true }; },
  me: () => call('GET', '/me'),
  state: (g) => call('GET', `/state?g=${encodeURIComponent(g)}`),
  sounds: (g, fresh) => sounds(g, fresh),
  audio: (g, sid, v) => audio(g, sid, v),
  play: (g, key) => call('POST', '/play', { body: { g, key } }),
  stop: (g) => call('POST', '/stop', { body: { g } }),
  upload: (x) => call('POST', '/sounds', { form: { g: x.g, name: x.name, emoji: x.emoji || '', board: String(x.board || ''), file: new Blob([x.bytes], { type: x.type || 'audio/mpeg' }) } }),
  open: (url) => { if (/^https:\/\/(discord\.com|github\.com|tailscale\.com)\//.test(url)) shell.openExternal(url); },
  clearCache: () => { fs.rmSync(CACHE, { recursive: true, force: true }); fs.mkdirSync(AUDIO, { recursive: true }); return { ok: true }; },
};
for (const [k, fn] of Object.entries(handlers)) ipcMain.handle(k, (e, ...a) => {
  if (!win || win.isDestroyed() || e.sender !== win.webContents || e.senderFrame !== win.webContents.mainFrame) throw new Error("Unexpected IPC sender");
  return fn(...a);
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({ width: 1100, height: 760, minWidth: 480 /* 3 sound columns */, minHeight: 520, title: 'VoiceLink Soundboard', backgroundColor: '#0e1014', icon: path.join(__dirname, 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true } });
  win.webContents.setWindowOpenHandler(({ url }) => { handlers.open(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, 'index.html'));
});
app.on('window-all-closed', () => app.quit());
if (!app.requestSingleInstanceLock()) app.quit(); else app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
