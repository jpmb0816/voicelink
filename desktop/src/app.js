'use strict';
// VoiceLink Soundboard page. Talks only to main.js through window.vl.
const $ = (s) => document.querySelector(s);
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'class') e.className = v; else if (k === 'style') e.style.cssText = v; else e.setAttribute(k, v === true ? '' : v); }
  for (const k of kids.flat(9)) if (k != null && k !== false) e.append(k.nodeType ? k : String(k));
  return e;
}
// Icons: SVG symbols in index.html (same set as the web panel).
function ic(n, cls = '') { const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'); s.setAttribute('class', 'i ' + cls); s.setAttribute('aria-hidden', 'true'); const u = document.createElementNS(NS, 'use'); u.setAttribute('href', '#i-' + n); s.append(u); return s; }
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u; // a real emoji, not the name of a server's own emoji
const emo = (s, fallback) => (s.emojiId ? h('img', { class: 'em', src: `https://cdn.discordapp.com/emojis/${s.emojiId}.webp?size=64`, alt: '', onerror: (e) => e.target.replaceWith(h('span', { class: 'em' }, ic(fallback, 'lg'))) }) : s.emoji && EMOJI.test(s.emoji) ? h('span', { class: 'em' }, s.emoji) : h('span', { class: 'em' }, ic(fallback, 'lg')));
let toastT; function toast(msg, bad) { const t = $('#toast'); t.textContent = msg; t.className = 'on' + (bad ? ' bad' : ''); clearTimeout(toastT); toastT = setTimeout(() => (t.className = ''), bad ? 5000 : 2500); }
const S = { cfg: null, bots: [], me: null, g: localStorage.g || null, st: null, list: null, tab: localStorage.tab || 'board', board: 'all', q: '', tag: null, cert: null, err: null, busy: false };
const can = (x) => !!S.st?.can?.includes(x) || !!S.me?.guilds.find((g) => g.id === S.g)?.can.includes(x);
const favKey = () => `fav-${S.cfg?.bot}-${S.g}`, favs = () => new Set(JSON.parse(localStorage[favKey()] || '[]'));
const toggleFav = (k) => { const f = favs(); f.has(k) ? f.delete(k) : f.add(k); localStorage[favKey()] = JSON.stringify([...f]); render(); };
const avatar = (src, name, cls = 'av') => (src ? h('img', { class: cls, src, alt: '' }) : h('span', { class: cls + ' none' }, (name || '?')[0].toUpperCase()));
const btn = (label, onclick, cls = '') => h('button', { class: 'btn ' + cls, onclick }, label);

// ---------- loading ----------
async function boot() {
  S.cfg = await vl.config(); S.err = null; S.cert = null;
  if (!S.cfg.signedIn) return loadBots();
  await loadMe();
}
async function loadBots() {
  S.me = null; render('Connecting…'); const r = await vl.bots();
  if (r.code === 'trust') { S.cert = r.cert; S.err = null; } else S.err = r.error || null;
  S.bots = r.data || []; render();
}
async function loadMe() {
  const r = await vl.me();
  if (r.code === 'signin' || r.status === 401) { S.cfg = await vl.config(); return loadBots(); }
  if (r.code === 'trust') { S.cert = r.cert; return render(); }
  if (!r.data) { S.err = r.error; S.me = S.me || null; return render(); }
  S.me = r.data; S.err = null; await vl.remember(S.me.user, S.me.bot.name); S.cfg = await vl.config();
  if (!S.me.guilds.find((g) => g.id === S.g)) S.g = S.me.guilds[0]?.id || null;
  if (S.g) { localStorage.g = S.g; S.st = S.me.guilds.find((g) => g.id === S.g); await loadSounds(); }
  render();
}
async function loadSounds(fresh) {
  if (!S.g || !(can('sounds') || can('discord'))) { S.list = null; return; }
  const r = await vl.sounds(S.g, fresh);
  if (r.data) { S.list = r.data; if (r.stale) toast('Offline: showing saved sounds.', true); } else if (r.code === 'noaccess' || r.code === 'notmember') return loadMe(); else toast(r.error, true);
}
// Every 4 s: voice state (who is where) and whether the sound list changed.
setInterval(async () => {
  if (!S.me || !S.g || document.hidden) return;
  const r = await vl.state(S.g);
  if (r.data) { const voice = JSON.stringify(r.data.voice), access = r.data.can.join(); const was = S.st; S.st = r.data;
    if (was && was.can.join() !== access) { await loadSounds(); return render(); }
    if (S.tag && S.tag !== r.data.tag) { await loadSounds(); S.tag = r.data.tag; return render(); }
    S.tag = r.data.tag; if (!was || JSON.stringify(was.voice) !== voice) paintVoice(); }
  else if (['notmember', 'noaccess', 'noguild', 'signin'].includes(r.code)) loadMe();
}, 4000);

// ---------- actions ----------
async function play(key, name, el) {
  el?.classList.add('hit'); setTimeout(() => el?.classList.remove('hit'), 300);
  const r = await vl.play(S.g, key);
  if (r.error) { if (/^Slow down/.test(r.error)) return; /* an older server's 1 s cooldown: the next click plays */ toast(r.error, true); if (['samevoice', 'botvoice'].includes(r.code)) { const p = $('.voice'); p?.classList.add('shake'); setTimeout(() => p?.classList.remove('shake'), 500); } if (['noaccess', 'notmember', 'standby'].includes(r.code)) loadMe(); }
}
let ctx, cur; async function preview(s) { // play on this PC only
  try { cur?.stop(); } catch {}
  if (s.kind === 'd') { const a = new Audio(`https://cdn.discordapp.com/soundboard-sounds/${s.id}`); a.volume = 0.8; a.play().catch(() => toast('Could not preview this sound.', true)); return; }
  const buf = await vl.audio(S.g, s.id, s.v); if (!buf) return toast('Could not load the sound.', true);
  ctx ||= new AudioContext(); const src = ctx.createBufferSource(); src.buffer = await ctx.decodeAudioData(buf.slice(0)); src.connect(ctx.destination); src.start(); cur = src;
}
const pickGuild = async (id) => { S.g = localStorage.g = id; S.st = S.me.guilds.find((g) => g.id === id); S.list = null; S.tag = null; S.board = 'all'; render(); await loadSounds(); render(); };
// Saved accounts: one click (or Ctrl+Shift+A for the next one) switches, without signing in to Discord again.
const others = () => (S.cfg?.accounts || []).filter((a) => a.key !== S.cfg.current);
const acctLabel = (a) => `${a.name} · ${a.botName || 'bot'} @ ${a.server.replace(/^https?:\/\//, '')}`;
async function switchTo(key) { const r = await vl.switchTo(key); if (r.error) { toast(r.error, true); S.cfg = await vl.config(); return render(); } S.me = null; S.st = null; S.list = null; S.tag = null; render('Switching account…'); await boot(); if (S.me) toast(`Now using ${S.me.user.name}`); }
const addAccount = async () => { await vl.addAccount(); boot(); };
const setTab = (t) => { S.tab = localStorage.tab = t; render(); };

// ---------- screens ----------
function render(loading) {
  const app = $('#app'); app.replaceChildren();
  if (loading) return app.append(h('div', { class: 'center' }, h('div', { class: 'spin' }), h('p', { class: 'mut' }, loading)));
  if (!S.cfg?.signedIn || !S.me) return app.append(signInScreen());
  app.append(header(), body());
}
function card(...kids) { return h('div', { class: 'center' }, h('div', { class: 'card' }, ...kids)); }
function signInScreen() {
  const addr = h('input', { type: 'text', value: S.cfg?.server || '', 'aria-label': 'VoiceLink server address', placeholder: 'https://192.168.1.10:3051' });
  const connect = async () => { const r = await vl.setServer(addr.value); if (r.error) return toast(r.error, true); S.cfg = await vl.config(); loadBots(); };
  addr.addEventListener('keydown', (e) => e.key === 'Enter' && connect());
  return card(
    h('div', { class: 'brand' }, h('img', { src: 'icon.png', alt: '' }), h('div', {}, h('h1', {}, 'VoiceLink Soundboard'), h('p', { class: 'mut' }, 'Play and add sounds in your Discord voice room.'))),
    h('label', { class: 'f' }, 'Server address', h('div', { class: 'row' }, addr, btn('Connect', connect))),
    S.cert ? h('div', { class: 'note warn' }, h('b', {}, 'Trust this server?'), h('p', {}, 'It uses its own certificate, which is normal for VoiceLink. Only trust it if this is your VoiceLink server.'), h('code', {}, S.cert.fp), h('div', { class: 'row' }, btn('Trust and continue', async () => { const r = await vl.trust(S.cert.fp); if (r.error) return toast(r.error, true); S.cert = null; boot(); }, 'pri'))) : null,
    S.err ? h('div', { class: 'note bad' }, S.err) : null,
    S.err ? reachHint() : null,
    !S.cert && !S.err && !S.bots.length ? h('p', { class: 'mut small' }, 'No bot on this server allows app sign-in yet. The VoiceLink admin turns it on in the bot settings.') : null,
    S.bots.map((b) => h('div', { class: 'botrow' }, avatar(b.avatar, b.name), h('div', { class: 'grow' }, h('b', {}, b.name), h('div', { class: 'small ' + (b.standby ? 'mut' : b.online ? 'ok' : 'mut') }, b.standby ? `In use on ${b.standby}` : b.online ? 'Online' : 'Offline')),
      h('button', { class: 'btn discord', onclick: async (e) => { e.target.disabled = true; const r = await vl.signIn(b.id, b.appId); e.target.disabled = false; if (r.error) toast(r.error, true); else if (r.user) { toast(`Signed in as ${r.user.name}`); boot(); } } }, 'Sign in with Discord'))),
    others().length ? h('div', { class: 'saved' }, h('b', { class: 'small mut' }, 'Saved accounts'), others().map((a) => h('div', { class: 'botrow' }, avatar(a.avatar, a.name), h('div', { class: 'grow ell' }, h('b', {}, a.name), h('div', { class: 'small mut ell' }, `${a.botName || 'bot'} @ ${a.server.replace(/^https?:\/\//, '')}`)), btn([ic('swap', 'sm'), 'Use'], () => switchTo(a.key), 'pri')))) : null,
    h('p', { class: 'mut small' }, 'You sign in with Discord so the bot knows who you are. VoiceLink only reads your Discord name and picture.'));
}
function header() {
  const gs = S.me.guilds, u = S.me.user;
  const menu = h('div', { class: 'menu hide' }, h('div', { class: 'small mut pad' }, `Signed in as ${u.name}`),
    others().map((a) => h('button', { class: 'row acc', title: 'Switch to this account', onclick: () => switchTo(a.key) }, avatar(a.avatar, a.name, 'av sm'), h('span', { class: 'ell' }, acctLabel(a)))),
    h('button', { class: 'row acc', onclick: addAccount }, ic('plus'), 'Add another Discord account'),
    h('button', { class: 'row acc', onclick: async () => { await vl.clearCache(); await loadSounds(true); render(); toast('Cache cleared'); } }, ic('trash'), 'Clear saved sounds'),
    h('button', { class: 'row acc', onclick: async () => { await vl.signOut(); boot(); } }, ic('logout'), 'Sign out'));
  return h('header', {},
    h('div', { class: 'row who' }, avatar(S.me.bot.avatar, S.me.bot.name), h('div', { class: 'ell' }, h('b', { class: 'ell' }, S.me.bot.name), h('div', { class: 'small ' + (S.me.bot.standby ? 'mut' : S.me.bot.online ? 'ok' : 'bad') }, S.me.bot.standby ? 'Paused here' : S.me.bot.online ? 'Online' : 'Offline'))),
    gs.length > 1 ? h('select', { class: 'guild', 'aria-label': 'Server', onchange: (e) => pickGuild(e.target.value) }, gs.map((g) => h('option', { value: g.id, selected: g.id === S.g }, g.name))) : gs[0] ? h('div', { class: 'gname row', title: gs[0].name }, avatar(gs[0].icon, gs[0].name, 'av sm'), h('span', { class: 'ell' }, gs[0].name)) : null,
    h('div', { class: 'grow' }),
    h('div', { class: 'acct' }, h('button', { class: 'btn ghost', 'aria-label': 'Account', onclick: (e) => { e.stopPropagation(); menu.classList.toggle('hide'); } }, avatar(u.avatar, u.name), h('span', { class: 'uname ell' }, u.name)), menu));
}
document.addEventListener('click', () => $('.menu')?.classList.add('hide'));
function paintVoice() {
  const el = $('.voice'); if (!el) return; const v = S.st?.voice;
  if (!v) return el.replaceChildren();
  const [cls, text] = !v.bot ? ['grey', `${S.me.bot.name} is not in a voice channel. Bring it in with /vl join.`] : v.same ? ['good', `Ready: you and ${S.me.bot.name} are in 🔊 ${v.bot.name}`] : v.me ? ['amber', `You are in 🔊 ${v.me.name}. Join 🔊 ${v.bot.name} to play.`] : ['amber', `Join 🔊 ${v.bot.name} in Discord to play.`];
  el.className = 'voice ' + cls; el.title = text + '\nSounds play in the bot\'s voice channel; you must be in it too.';
  el.replaceChildren(...[h('i', {}), h('span', { class: 'ell grow' }, text), ['board', 'discord'].includes(S.tab) && h('span', { class: 'hint' }, 'Right-click a sound to preview')].filter(Boolean));
}
function body() {
  const m = h('main', {});
  setTimeout(paintVoice);
  if (!S.me.bot.online) return m.append(guide('plug', `${S.me.bot.name} is offline`, ['The bot is not connected to Discord right now.', 'Ask the VoiceLink admin to check the bot, then try again.'], [btn('Check again', loadMe, 'pri')])), m;
  if (S.me.bot.standby) return m.append(guide('pause', `${S.me.bot.name} is in use on ${S.me.bot.standby}`, ['The same bot runs on another VoiceLink device, so it is paused on this server.', `Connect this app to the VoiceLink server on ${S.me.bot.standby}, or ask the admin to use "Take over here" on this one.`],
    [btn('Check again', loadMe, 'pri'), others().length ? btn('Switch account', () => switchTo(others()[0].key)) : null])), m;
  if (!S.me.guilds.length) return m.append(guide('compass', `You are not in a server with ${S.me.bot.name}`, [
    `${S.me.bot.name} is in ${S.me.botGuilds} server${S.me.botGuilds === 1 ? '' : 's'}, but your Discord account (${S.me.user.name}) is not in any of them.`,
    'Join the Discord server where the bot is, with this account. Or sign in with the Discord account you use there.',
    'Server admins: add the bot to your server with the invite link below.'],
  [btn('Check again', loadMe, 'pri'), others().length ? btn('Switch account', () => switchTo(others()[0].key)) : btn('Use another Discord account', addAccount), S.me.bot.invite ? btn('Copy invite link', () => { navigator.clipboard.writeText(S.me.bot.invite); toast('Invite link copied'); }) : null])), m;
  if (!can('sounds') && !can('discord') && !can('upload')) return m.append(guide('lock', 'You do not have soundboard access here', [
    `You are in ${S.st?.name}, but nobody gave you access to ${S.me.bot.name}'s soundboard yet.`,
    'Ask a server admin to give you access. In Discord they type:', h('code', {}, `/vl allow target:@${S.me.user.name} access:Custom sounds`),
    'Or in the VoiceLink web panel: Access tab → add you → Custom sounds / Discord sounds / Add sounds.',
    'Have another Discord account with access? Sign in with it instead.'],
  [btn('Check again', loadMe, 'pri'), others().length ? btn('Switch account', () => switchTo(others()[0].key)) : btn('Use another Discord account', addAccount)])), m;
  const tabs = [['board', 'Soundboard', can('sounds')], ['discord', 'Discord sounds', can('discord')], ['add', 'Add sound', can('upload')], ['help', 'Help', true]].filter((t) => t[2]);
  if (!tabs.find((t) => t[0] === S.tab)) S.tab = tabs[0][0];
  m.append(h('div', { class: 'voice' }));
  m.append(h('nav', { class: 'tabs', role: 'tablist' }, tabs.map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(S.tab === k), class: S.tab === k ? 'on' : '', onclick: () => setTab(k) }, ic({ board: 'music', discord: 'vol', add: 'upload', help: 'help' }[k], 'sm'), l)),
    h('div', { class: 'grow' }), ['board', 'discord'].includes(S.tab) ? h('button', { class: 'btn sm danger', title: 'Stop the sounds you started', onclick: () => vl.stop(S.g) }, ic('stop', 'sm'), 'Stop') : null));
  m.append(S.tab === 'add' ? addTab() : S.tab === 'help' ? helpTab() : boardTab(S.tab === 'discord'));
  return m;
}
function guide(icon, title, lines, actions) {
  return h('div', { class: 'center' }, h('div', { class: 'card guide' }, h('div', { class: 'big' }, ic(icon, 'xl')), h('h2', {}, title), lines.map((l) => (l.nodeType ? l : h('p', {}, l))), h('div', { class: 'row wrap' }, actions)));
}
function boardTab(dc) {
  if (!S.list) return h('div', { class: 'center' }, h('div', { class: 'spin' }));
  const f = favs(); let items, chips = [];
  if (dc) items = (S.list.discord || []).map((s) => ({ kind: 'd', key: 'd' + s.id, id: s.id, name: s.name, emoji: s.emoji, emojiId: s.emojiId, group: s.own ? 'This server' : 'Discord defaults', locked: s.locked }));
  else { const bs = S.list.custom?.boards || []; items = (S.list.custom?.sounds || []).map((s) => ({ kind: 'c', key: 'c' + s.id, id: s.id, v: s.v, name: s.name, emoji: s.emoji, color: s.color, boards: s.boards }));
    chips = [['all', 'All'], ['fav', 'Favorites'], ...bs.map((b) => [String(b.id), `${b.emoji || ''} ${b.name}`.trim()])]; }
  if (dc) chips = [['all', 'All'], ['fav', 'Favorites'], ['This server', 'This server'], ['Discord defaults', 'Discord defaults']];
  if (!chips.find((c) => c[0] === S.board)) S.board = 'all';
  const shown = () => items.filter((s) => (S.board === 'all' || (S.board === 'fav' ? f.has(s.key) : dc ? s.group === S.board : s.boards?.includes(Number(S.board)))) && (!S.q || s.name.toLowerCase().includes(S.q.toLowerCase())));
  const grid = h('div', { class: 'grid' });
  const fill = () => { const l = shown(); grid.replaceChildren(...(l.length ? l.map((s) => {
    const b = h('button', { class: 'snd' + (s.locked ? ' locked' : ''), title: `${s.name}\nClick: play in voice · Right-click: preview here`, style: s.color ? `--c:${s.color}` : null,
      onclick: (e) => play(s.key, s.name, e.currentTarget), oncontextmenu: (e) => { e.preventDefault(); preview(s); } },
    emo(s, dc ? 'vol' : 'music'), h('span', { class: 'nm' }, s.name));
    return h('div', { class: 'cell' }, b, h('button', { class: 'star' + (f.has(s.key) ? ' on' : ''), 'aria-label': 'Favorite', title: 'Favorite', onclick: () => toggleFav(s.key) }, ic('star', 'sm')), h('button', { class: 'pv', 'aria-label': 'Preview', title: 'Preview on this PC', onclick: () => preview(s) }, ic('play', 'sm')));
  }) : [h('p', { class: 'mut empty' }, S.q ? 'No sound matches your search.' : S.board === 'fav' ? 'No favorites yet. Click ★ on a sound.' : 'No sounds here yet.')])); };
  fill();
  const search = h('input', { type: 'search', placeholder: 'Search sounds  ( / )', value: S.q, 'aria-label': 'Search sounds', oninput: (e) => { S.q = e.target.value; fill(); } });
  return h('section', { class: 'board' },
    h('div', { class: 'bar' }, search, h('div', { class: 'chips' }, chips.map(([k, l]) => h('button', { class: 'chip' + (S.board === k ? ' on' : ''), onclick: () => { S.board = k; render(); } }, k === 'fav' ? ic('star', 'sm') : null, l))), h('button', { class: 'btn icon sm ghost', title: 'Refresh', 'aria-label': 'Refresh', onclick: async () => { await loadSounds(true); render(); toast('Updated'); } }, ic('refresh', 'sm'))),
    grid);
}
function addTab() {
  let file = null; const bs = S.list?.custom?.boards || [];
  const name = h('input', { type: 'text', maxlength: 32, placeholder: 'Sound name', 'aria-label': 'Sound name' }), emoji = h('input', { type: 'text', maxlength: 8, placeholder: '🔊', class: 'emo', 'aria-label': 'Emoji' });
  const board = h('select', { 'aria-label': 'Board' }, h('option', { value: '' }, 'No board'), bs.map((b) => h('option', { value: b.id }, `${b.emoji || ''} ${b.name}`.trim())));
  const info = h('p', { class: 'mut small' }, 'MP3, OGG, WAV, M4A or WEBM, up to 3 MB. Short sounds work best.');
  const pick = h('input', { type: 'file', accept: 'audio/*,video/mp4,video/webm', class: 'hide', onchange: (e) => take(e.target.files[0]) });
  const drop = h('div', { class: 'drop', tabindex: 0, onclick: () => pick.click(), onkeydown: (e) => e.key === 'Enter' && pick.click(), ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); }, ondragleave: () => drop.classList.remove('over'), ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); take(e.dataTransfer.files[0]); } }, ic('upload', 'xl'), h('b', {}, 'Drop an audio file here'), h('span', { class: 'mut' }, 'or click to choose one'));
  const take = (f) => { if (!f) return; if (f.size > 3 * 1024 * 1024) return toast('That file is over 3 MB.', true); file = f; if (!name.value) name.value = f.name.replace(/\.[^.]+$/, '').slice(0, 32); drop.replaceChildren(h('b', { class: 'row' }, ic('music', 'sm'), f.name), h('span', { class: 'mut' }, `${(f.size / 1024).toFixed(0)} KB · click to change`)); };
  const go = h('button', { class: 'btn pri', onclick: async () => {
    if (!file) return toast('Choose an audio file first.', true); if (!name.value.trim()) return toast('Give the sound a name.', true);
    go.disabled = true; go.textContent = 'Adding…';
    const r = await vl.upload({ g: S.g, name: name.value.trim(), emoji: emoji.value.trim(), board: board.value, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) });
    go.disabled = false; go.textContent = 'Add sound';
    if (r.error) return toast(r.error, true); toast(`Added "${name.value.trim()}"`); await loadSounds(true); S.tab = 'board'; render();
  } }, 'Add sound');
  return h('section', { class: 'add' }, h('div', { class: 'card' }, h('h2', {}, 'Add a custom sound'), drop, pick, info,
    h('div', { class: 'row' }, h('label', { class: 'f emo-l' }, 'Emoji', emoji), h('label', { class: 'f grow' }, 'Name', name)), h('label', { class: 'f' }, 'Board', board), h('div', { class: 'row end' }, go)));
}
// Not at the server's home: the admin gives an online link, or everyone uses Tailscale (see docs/SETUP.md 5b).
const TS_DL = 'https://tailscale.com/download', FRIENDS = 'https://github.com/jpmb0816/voicelink/blob/main/docs/SETUP.md#5b-let-friends-connect-from-anywhere';
const ext = (url, text) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); vl.open(url); } }, text);
function reachHint() {
  return h('div', { class: 'note warn' }, h('b', {}, 'Not on the same network as the server?'),
    h('p', { class: 'small' }, 'Use the online link from the VoiceLink admin. If there is none, install ', ext(TS_DL, 'Tailscale'), ' on this PC, sign in, accept the server the admin shared with you, and enter its Tailscale address (https://100.x.x.x:3051 or https://name.tailnet.ts.net). ', ext(FRIENDS, 'Guide')));
}
function helpTab() {
  const n = S.me.bot.name;
  return h('section', { class: 'help' }, h('div', { class: 'card' }, h('h2', {}, 'How it works'),
    h('ol', {}, h('li', {}, `Join a voice channel in Discord where ${n} is (or bring it in with `, h('code', {}, '/vl join'), ').'), h('li', {}, 'Click a sound: everyone in the channel hears it.'), h('li', {}, 'Right-click or ▶ previews a sound on this PC only. ★ keeps it in Favorites.'), h('li', {}, 'Stop my sounds stops what you started.'), h('li', {}, 'Click as fast as you like: when too many sounds play, your oldest one makes room.'), h('li', {}, 'Several Discord accounts? Add them in the menu at the top right, then switch with one click or Ctrl+Shift+A.')),
    h('h3', {}, 'Problems'),
    h('ul', {}, h('li', {}, h('b', {}, '"Join the same voice channel": '), 'you and the bot must be in the same voice channel.'), h('li', {}, h('b', {}, 'No access: '), 'a server admin gives it with ', h('code', {}, '/vl allow'), ' or in the VoiceLink web panel, Access tab.'), h('li', {}, h('b', {}, 'Server not listed: '), 'your Discord account is not in that server. Join it, or use another account (menu at the top right).'), h('li', {}, h('b', {}, 'Offline: '), 'saved sounds still show; playing needs the server.'), h('li', {}, h('b', {}, 'Away from the server\'s home: '), 'use the online link from the VoiceLink admin, or ', ext(TS_DL, 'Tailscale'), ' with the server shared to you. ', ext(FRIENDS, 'Guide'))),
    h('p', { class: 'mut small' }, `Server: ${S.cfg.server} · App ${S.cfg.version}`)));
}
document.addEventListener('keydown', (e) => { if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'a' && others().length) { e.preventDefault(); return switchTo(others()[0].key); } if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') { e.preventDefault(); $('.bar input')?.focus(); } if (e.key === 'Escape' && S.q) { S.q = ''; render(); } });
boot();
