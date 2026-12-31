// VoiceLink web panel
const $ = (s, r = document) => r.querySelector(s);
const _rc = Element.prototype.replaceChildren;
Element.prototype.replaceChildren = function (...k) { return _rc.apply(this, k.flat(9).filter((x) => x != null && x !== false)); };
const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem('vl.' + k)) ?? d; } catch { return d; } }, set: (k, v) => localStorage.setItem('vl.' + k, JSON.stringify(v)) };
function h(tag, p, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(p || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v; // the CSP blocks style attributes, not this
    else if (k === 'value' || (k in e && k !== 'list' && typeof v !== 'string')) e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(9)) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}
const NS = 'http://www.w3.org/2000/svg';
function ic(n, cls = '') { const s = document.createElementNS(NS, 'svg'); s.setAttribute('class', 'i ' + cls); s.setAttribute('aria-hidden', 'true'); const u = document.createElementNS(NS, 'use'); u.setAttribute('href', '#i-' + n); s.append(u); return s; }
const img = (src, cls = 'av', alt = '') => /^(https:\/\/(cdn|media)\.discordapp\.(com|net)\/|data:image\/svg\+xml)/.test(src || '') ? h('img', { class: cls, src, alt, decoding: 'sync', referrerpolicy: 'no-referrer' }) : h('div', { class: cls + ' row', style: null }, ic('user', 'sm'));
const time = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
function toast(msg, err) { const t = h('div', { class: 'toast' + (err ? ' err' : '') }, msg); $('#toasts').append(t); setTimeout(() => t.remove(), err ? 5000 : 2800); }
const errT = (e) => toast(e.message || String(e), true);
// Replace el's children only when the new markup differs from the last one put there. Unchanged parts are not rebuilt, so nothing blinks or loses focus.
function put(el, kids) {
  kids = [kids].flat(9).filter((x) => x != null && x !== false); const html = kids.map((k) => (k.nodeType === 1 ? k.outerHTML : String(k.textContent ?? k))).join('');
  if (el._html === html) return false; el._html = html; el.replaceChildren(...kids); return true;
}

async function api(path, { method = 'GET', body, form, signal } = {}) {
  const r = await fetch('/api' + path, { method, signal, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: form || (body && JSON.stringify(body)) });
  const ct = r.headers.get('content-type') || '';
  const d = ct.includes('json') ? await r.json() : r;
  if (!r.ok) throw new Error(d.error || 'Request failed');
  return d;
}

// ---------- state ----------
const S = { me: null, cfg: {}, bots: [], botId: null, role: null, info: null, guilds: [], guildId: null, room: null, viewers: [], logs: [], perms: [], chat: [], chatFor: null, queue: { playing: null, items: [], history: [] }, sounds: [], boards: [], tab: 'chat', mv: 'room', page: 'bot', listening: false, cid: null };
const A = Object.assign({ inId: '', outId: '', gain: 1, gate: 0.015, ns: true, ec: true, agc: true, mode: 'open', pttKey: 'Space', outVol: 1, wake: false }, LS.get('audio', {}));
const saveA = () => LS.set('audio', A);
const VOL = LS.get('vol', {}), LMUTE = LS.get('lmute', {});

// ---------- websocket ----------
let ws, wsTry = 0, rid = 0; const pend = new Map();
function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => { wsTry = 0; setConn(true); };
  ws.onmessage = (ev) => {
    if (typeof ev.data !== 'string') return audio.incoming(ev.data);
    const m = JSON.parse(ev.data); onWs(m);
  };
  ws.onclose = (ev) => {
    for (const p of pend.values()) p.rej(new Error('Connection lost')); pend.clear();
    if (ev.code === 4001) { location.reload(); return; }
    localSpeech = null; updateSpeech();
    setConn(false); setTimeout(connect, Math.min(10000, 500 * 2 ** wsTry++));
  };
}
function req(t, data = {}) {
  return new Promise((res, rej) => {
    if (ws?.readyState !== 1) return rej(new Error('Not connected'));
    const id = ++rid; pend.set(id, { res, rej });
    ws.send(JSON.stringify({ t, rid: id, ...data }));
    setTimeout(() => pend.has(id) && (pend.delete(id), rej(new Error('Timed out'))), data.a === 'savesound' ? 165000 : 30000);
  });
}
const act = (a, d = {}) => req('act', { a, ...d });
let connT = 0; // floating notice, shown only if the link stays down for 2 s, so short blips are invisible and nothing moves
function setConn(on) { S.wsUp = on; const b = $('#connban'); if (on) { clearTimeout(connT); connT = 0; b?.classList.add('hide'); } else if (!connT) connT = setTimeout(() => { connT = 0; $('#connban')?.classList.toggle('hide', S.wsUp !== false); }, 2000); }
addEventListener('online', () => { if (ws?.readyState === 3) { wsTry = 0; connect(); } }); // network is back: retry now instead of waiting out the backoff
function onWs(m) {
  switch (m.t) {
    case 'speechProgress': localSpeech = m.status; updateSpeech(); break;
    case 'hello': S.cid = m.cid; if (S.botId) view(S.botId, S.guildId, true); break;
    case 'res': { const p = pend.get(m.rid); if (p) { pend.delete(m.rid); m.ok ? p.res(m.data) : p.rej(new Error(m.err)); } break; }
    case 'bot': S.info = m.info; renderHeader(); renderBanners(); loadBots(); break;
    case 'guilds': S.guilds = m.list; renderHeader(); loadBots(); break;
    case 'room': if (m.room?.guild.id === S.guildId) { S.room = m.room; onRoom(); } break;
    case 'presence': S.viewers = m.viewers; renderViewers(); break;
    case 'chat': if (m.m.ch === (S.chatCh || S.room?.channelId) && !S.chat.some((x) => x.id === m.m.id)) { S.chat.push(m.m); if (S.tab === 'chat') appendMsg(m.m, true); } break;
    case 'log': S.logs.push(m.e); if (S.logs.length > 200) S.logs.shift(); if (S.tab === 'log') { if (S.role === 'owner') { clearTimeout(S.audT); S.audT = setTimeout(() => !S.aud.q && !S.aud.source && loadAudit(), 600); } else renderSide(); } break;
    case 'duck': DUCK.g = m.g; DUCK.why = m.why; break;
    case 'speaking': { if (!S.room) break; const sp = new Set(S.room.speaking); m.on ? sp.add(m.id) : sp.delete(m.id); S.room.speaking = [...sp]; paintSpeaking(); break; }
    case 'queue': S.queue = { playing: m.playing, items: m.items, history: m.history || [], music: m.music, vols: m.vols, fx: m.fx }; syncMonitors(); if (['tts', 'sounds', 'music'].includes(S.tab)) renderQueue(); break;
    case 'sounds': loadSounds(); break;
    case 'clips': clearTimeout(S.clipT); S.clipT = setTimeout(() => { if (S.tab === 'clips' || CLIP_ED) loadClips(); }, 150); break;
    case 'clipErr': toast(m.error, true); break;
    case 'schedules': if (S.tab === 'sched') loadSched(); break;
    case 'rights': S.rights = m.rights; if (!can('listen') && S.listening) setListen(false); onRoom(true); break;
    case 'perms': if (S.tab === 'access') loadPerms(); break;
    case 'revoked': toast('Your access to this bot was removed.', true); S.botId = null; loadBots().then(renderMain); break;
  }
}

// ---------- audio engine ----------
const audio = {
  ctx: null, player: null, out: null, ana: null, dest: null, mic: null, micNode: null, micGain: null, stream: null,
  ptt: false, loud: 0, tx: false, level: 0,
  async ensure() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
      await this.ctx.audioWorklet.addModule('worklets.js');
      this.player = new AudioWorkletNode(this.ctx, 'vl-player', { numberOfInputs: 0, outputChannelCount: [2] });
      this.out = this.ctx.createGain(); this.out.gain.value = A.outVol;
      this.ana = this.ctx.createAnalyser(); this.ana.fftSize = 512;
      this.dest = this.ctx.createMediaStreamDestination();
      this.player.connect(this.out); this.out.connect(this.ana); this.out.connect(this.dest);
      const el = $('#out'); el.srcObject = this.dest.stream;
      if (A.outId && el.setSinkId) el.setSinkId(A.outId).catch(() => {});
      this.syncVol();
    }
    if (this.ctx.state !== 'running') await this.ctx.resume();
  },
  incoming(buf) {
    if (!this.player || !S.listening) return;
    const dv = new DataView(buf); if (dv.getUint8(0) !== 1) return;
    const i = dv.getUint16(1, true), d = new Int16Array(buf.slice(3));
    this.player.port.postMessage({ i, d }, [d.buffer]);
  },
  syncVol() {
    if (!this.player || !S.room) return;
    const v = {}; for (const c of S.room.channels) for (const m of c.members) v[m.idx] = LMUTE[m.id] ? 0 : VOL[m.id] ?? 1;
    this.player.port.postMessage({ vol: v });
  },
  async micStart() {
    await this.ensure();
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: A.inId ? { exact: A.inId } : undefined, noiseSuppression: A.ns, echoCancellation: A.ec, autoGainControl: A.agc, channelCount: 1 } });
    this.mic = this.ctx.createMediaStreamSource(this.stream);
    this.micGain = this.ctx.createGain(); this.micGain.gain.value = A.gain;
    this.micNode = new AudioWorkletNode(this.ctx, 'vl-mic');
    const sink = this.ctx.createGain(); sink.gain.value = 0;
    this.mic.connect(this.micGain).connect(this.micNode).connect(sink).connect(this.ctx.destination);
    if (rec.dest) this.micGain.connect(rec.dest);
    this.micNode.port.onmessage = ({ data }) => this.onFrame(data);
    this.stream.getAudioTracks()[0].onended = () => { toast('Microphone disconnected', true); this.micStop(); renderDock(); };
  },
  micStop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    try { this.mic?.disconnect(); this.micNode?.disconnect(); this.micGain?.disconnect(); } catch {}
    this.stream = this.mic = this.micNode = this.micGain = null; this.setTx(false); this.level = 0;
  },
  onFrame({ pcm, rms }) {
    this.level = rms;
    const now = performance.now();
    let open = A.mode === 'ptt' ? this.ptt : rms >= A.gate ? ((this.loud = now), true) : now - this.loud < 350;
    if (!canTalk()) open = false;
    this.setTx(open);
    if (open && ws?.readyState === 1 && ws.bufferedAmount < 64e3) { const f = new Uint8Array(1921); f[0] = 2; f.set(new Uint8Array(pcm), 1); ws.send(f); }
  },
  setTx(on) { if (on === this.tx) return; this.tx = on; $('#micbtn')?.classList.toggle('live', on); paintSpeaking(); navigator.mediaSession?.setMicrophoneActive?.(on); },
};
const lockedByOther = () => S.room?.lock && S.room.lock.accountId !== S.me.id;
const can = (r) => S.role === 'owner' || (S.rights || []).includes(r);
const canTalk = () => can('talk') && S.room?.channelId && !S.room.selfMute && !lockedByOther();

const rec = { mr: null, dest: null, t0: 0, chunks: [] };
async function toggleRec() {
  if (rec.mr) { rec.mr.stop(); return; }
  await audio.ensure();
  rec.dest = audio.ctx.createMediaStreamDestination(); audio.out.connect(rec.dest); audio.micGain?.connect(rec.dest);
  rec.chunks = []; rec.mr = new MediaRecorder(rec.dest.stream, MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? { mimeType: 'audio/webm;codecs=opus' } : {});
  rec.mr.ondataavailable = (e) => e.data.size && rec.chunks.push(e.data);
  rec.mr.onstop = () => {
    const b = new Blob(rec.chunks, { type: rec.mr.mimeType }), a = h('a', { href: URL.createObjectURL(b), download: `voicelink-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.webm` });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    try { audio.out.disconnect(rec.dest); audio.micGain?.disconnect(rec.dest); } catch {}
    rec.mr = rec.dest = null; renderDock(); toast('Recording saved');
  };
  rec.mr.start(1000); rec.t0 = Date.now(); renderDock();
  if (!S.listening) toast('Tip: turn on Listen to record the room');
}

async function setListen(on) {
  try {
    if (on) { await audio.ensure(); await $('#out').play().catch(() => {}); }
    else audio.player?.port.postMessage({ clear: true });
    S.listening = on; await req('listen', { on }).catch(() => {});
    mediaSession(); wake(); renderDock();
  } catch (e) { errT(e); }
}
async function toggleMic() {
  try {
    if (audio.stream) { audio.micStop(); renderDock(); return; }
    if (!can('talk')) throw new Error("You don't have permission to talk through this bot.");
    if (!S.room?.channelId) throw new Error('Join a voice channel first.');
    if (lockedByOther()) throw new Error(`In use by ${S.room.lock.username}. ${S.role === 'owner' ? 'Use Take over.' : ''}`);
    await audio.micStart(); renderDock(); meterLoop();
  } catch (e) { errT(e.name === 'NotAllowedError' ? new Error('Microphone permission denied.') : e); }
}
function mediaSession() {
  const ms = navigator.mediaSession; if (!ms) return;
  const ch = S.room?.channels.find((c) => c.id === S.room.channelId);
  ms.metadata = new MediaMetadata({ title: ch ? ch.name : 'VoiceLink', artist: `${S.info?.name || ''} · ${S.room?.guild.name || ''}`, artwork: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' }] });
  ms.playbackState = S.listening ? 'playing' : 'paused';
  const set = (a, f) => { try { ms.setActionHandler(a, f); } catch {} };
  set('play', () => setListen(true)); set('pause', () => setListen(false)); set('togglemicrophone', toggleMic);
}
let wl = null;
async function wake() { try { if (A.wake && S.listening && document.visibilityState === 'visible') wl = wl || await navigator.wakeLock?.request('screen'); else { await wl?.release(); wl = null; } } catch {} }
document.addEventListener('visibilitychange', () => { wl = null; wake(); if (document.visibilityState === 'visible' && audio.ctx?.state === 'suspended') audio.ctx.resume(); });
let meterRaf = 0;
function meterLoop() {
  cancelAnimationFrame(meterRaf);
  const buf = new Float32Array(512);
  const tick = () => {
    if (document.visibilityState === 'visible') {
      const om = $('#outm'), mm = $('#micm'), am = $('#am');
      if (om && audio.ana) { audio.ana.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; om.style.width = Math.min(100, Math.sqrt(s / 512) * 400) + '%'; }
      if (mm) mm.style.width = Math.min(100, audio.level * 400) + '%';
      if (am) am.style.width = Math.min(100, audio.level * 400) + '%';
    }
    if (audio.stream || S.listening) meterRaf = requestAnimationFrame(tick);
  };
  tick();
}
const typing = (e) => /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.target.isContentEditable;
document.addEventListener('keydown', (e) => { if (A.mode === 'ptt' && e.code === A.pttKey && !typing(e) && !e.repeat) { audio.ptt = true; e.preventDefault(); } });
// Sound hotkeys: one letter or number key, only while this page is focused. No Ctrl/Alt/Shift/Win, so they cannot clash with Windows or browser shortcuts.
const HK_OK = /^(Key[A-Z]|Digit\d|Numpad\d)$/, hkName = (c) => c.replace('Key', '').replace('Digit', '').replace('Numpad', 'Num ');
const HK = LS.get('hk', {}), hkMap = () => (HK[S.botId] ||= {}), hkOf = (id) => Object.keys(hkMap()).find((k) => hkMap()[k] === id);
document.addEventListener('keydown', (e) => {
  if (e.repeat || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.defaultPrevented || (typing(e) && !/^(checkbox|range)$/.test(e.target.type)) || !LS.get('hkon', true) || $('.modal') || (A.mode === 'ptt' && e.code === A.pttKey)) return;
  const x = HK_OK.test(e.code) && S.sounds?.find((s) => s.id === hkMap()[e.code]); if (!x || !can('sound')) return;
  e.preventDefault(); if (!S.room?.channelId) return toast('Join a voice channel first', true);
  playCustom(x);
});
function hkField(x) { // returns the button; .commit() stores the choice
  let code = hkOf(x.id) || null; const txt = () => (code ? hkName(code) : 'None');
  const b = h('button', { type: 'button', class: 'btn sm', onclick: () => {
    b.textContent = 'Press a letter or number…'; const end = () => { document.removeEventListener('keydown', k, true); b.removeEventListener('blur', end); b.textContent = txt(); };
    const k = (e) => { if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return; e.preventDefault(); e.stopImmediatePropagation(); if (e.key === 'Escape') return end();
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || !HK_OK.test(e.code)) return toast('Use one letter or number key, without Ctrl, Alt or Shift', true);
      if (A.mode === 'ptt' && e.code === A.pttKey) return toast('That is your push-to-talk key', true);
      const o = S.sounds.find((s) => s.id === hkMap()[e.code] && s.id !== x.id); if (o) return toast(`Already used by "${o.name}"`, true); code = e.code; end(); };
    document.addEventListener('keydown', k, true); b.addEventListener('blur', end); } }, txt());
  return { el: h('div', { class: 'row' }, h('span', { class: 'grow' }, 'Hotkey', h('div', { class: 'small mut' }, 'Works while this page is open and focused, in this browser only.')), b, ib('x', 'Remove hotkey', () => { code = null; b.textContent = txt(); }, 'ghost')),
    commit: () => { const m = hkMap(), old = hkOf(x.id); if (old) delete m[old]; if (code) m[code] = x.id; LS.set('hk', HK); } };
}
async function entranceModal() {
  const g = S.guildId, base = `/bots/${S.botId}/entrances`, box = h('div', { class: 'col' }); let L, M;
  try { L = await api(`${base}?g=${g}`); } catch (e) { return errT(e); }
  M = can('chat') ? await act('chatMembers').then((l) => l.map((x) => ({ id: x.id, name: x.n }))).catch(() => null) : null;
  const room = (S.room?.channels || []).flatMap((c) => c.members).filter((m) => !m.bot && !m.me); M = [...new Map([...(M || []), ...room].filter((x) => x.id !== S.room?.meId).map((x) => [x.id, x])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const set = async (user, sound) => { try { await api(base, { method: 'PUT', body: { g, user, sound } }); L = await api(`${base}?g=${g}`); } catch (e) { errT(e); } draw(); };
  const snd = (cur, label, on) => { const s = h('select', { 'aria-label': label, onchange: () => on?.(+s.value) }, S.sounds.map((x) => h('option', { value: String(x.id) }, x.name))); if (cur) s.value = String(cur); return s; };
  const draw = () => {
    const who = h('select', { 'aria-label': 'Person' }, M.filter((m) => !L.some((x) => x.id === m.id)).map((m) => h('option', { value: m.id }, m.name))), s = snd(null, 'Sound');
    box.replaceChildren(h('p', { class: 'small mut' }, 'Plays when the person joins the bot\'s voice channel (first 10 seconds). It never interrupts another sound.'),
      L.map((x) => h('div', { class: 'row' }, h('b', { class: 'grow ell' }, x.name), h('div', { class: 'grow' }, snd(x.sound, `Sound for ${x.name}`, (v) => set(x.id, v))), ib('trash', `Remove ${x.name}`, () => set(x.id, null), 'ghost'))),
      S.sounds.length ? h('div', { class: 'row' }, h('div', { class: 'grow' }, who), h('div', { class: 'grow' }, s), h('button', { class: 'btn pri', onclick: () => who.value && set(who.value, +s.value) }, 'Add')) : h('p', { class: 'mut' }, 'Add a custom sound first.'));
  };
  draw(); modal('Entrance sounds', box);
}
document.addEventListener('keyup', (e) => { if (e.code === A.pttKey) audio.ptt = false; });
addEventListener('blur', () => { audio.ptt = false; });

// ---------- modal ----------
function modal(title, body, foot, onClose) {
  const prev = document.activeElement;
  const close = () => { m.remove(); document.removeEventListener('keydown', esc); prev?.focus?.(); onClose?.(); };
  const esc = (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || m !== [...document.querySelectorAll('.modal')].at(-1)) return;
    e.preventDefault();
    close();
  };
  const m = h('div', { class: 'modal', onclick: (e) => e.target === m && close() },
    h('div', { class: 'card', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'row' }, h('h3', { class: 'grow' }, title), h('button', { class: 'btn icon ghost', 'aria-label': 'Close', onclick: close }, ic('x'))), body, foot ? h('div', { class: 'foot' }, foot) : null));
  document.body.append(m); document.addEventListener('keydown', esc);
  setTimeout(() => {
    const fields = m.querySelectorAll('input:not([type=hidden]):enabled,textarea:enabled,select:enabled');
    const first = fields.length <= 3 && [...fields].find(field => field.getClientRects().length);
    (first || m.querySelector('.foot .btn:enabled') || m.querySelector('[aria-label=Close]'))?.focus();
  }, 30);
  return close;
}
const confirmBox = (text, ok = 'Confirm', danger = true) => new Promise((res) => {
  let done = false; const fin = (v) => { if (!done) { done = true; res(v); close(); } };
  const close = modal('Are you sure?', h('p', { class: 'mut' }, text), [h('button', { class: 'btn', onclick: () => fin(false) }, 'Cancel'), h('button', { class: 'btn ' + (danger ? 'danger fill' : 'pri'), onclick: () => fin(true) }, ok)], () => res(false));
});
let popEl = null;
function pop(anchor, items) {
  popEl?.remove();
  const r = anchor.getBoundingClientRect();
  popEl = h('div', { class: 'pop', role: 'menu' }, items.filter(Boolean).map((it) => it === '-' ? h('hr') : h('button', { role: 'menuitem', class: it.danger ? 'bad' : '', onclick: () => { popEl.remove(); popEl = null; it.fn(); } }, ic(it.icon), it.label)));
  document.body.append(popEl);
  const pw = popEl.offsetWidth, ph = popEl.offsetHeight;
  popEl.style.left = Math.max(8, Math.min(innerWidth - pw - 8, r.right - pw)) + 'px';
  popEl.style.top = (r.bottom + ph + 8 > innerHeight ? Math.max(8, r.top - ph - 4) : r.bottom + 4) + 'px';
  popEl.querySelector('button')?.focus();
}
document.addEventListener('pointerdown', (e) => { if (popEl && !popEl.contains(e.target)) { popEl.remove(); popEl = null; } });

// ---------- auth ----------
const LEGAL = 'https://github.com/jpmb0816/voicelink/blob/main/legal/';
const legal = (pre = '') => { const a = (f, t) => h('a', { href: LEGAL + f, target: '_blank', rel: 'noopener noreferrer' }, t); return h('p', { class: 'mut small' }, pre, a('TERMS.md', 'Terms of Service'), pre ? ' and ' : ' · ', a('PRIVACY.md', 'Privacy Policy')); };
function renderAuth(mode = 'login') {
  const reg = mode === 'register', err = h('p', { class: 'bad small', role: 'alert' });
  const u = h('input', { type: 'text', name: 'username', autocomplete: 'username', required: true, maxlength: 32 });
  const p = h('input', { type: 'password', name: 'password', autocomplete: reg ? 'new-password' : 'current-password', required: true, minlength: reg ? 8 : 1, maxlength: 128 });
  const btn = h('button', { class: 'btn pri', type: 'submit' }, reg ? 'Create account' : 'Sign in');
  const code = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 9, 'aria-label': 'Two-factor code' }), codeL = h('label', { class: 'f hide' }, 'Two-factor code', code);
  const f = h('form', { class: 'col', onsubmit: async (e) => {
    e.preventDefault(); err.className = 'bad small'; err.textContent = ''; btn.disabled = true;
    try {
      const r = await api(reg ? '/register' : '/login', { method: 'POST', body: { username: u.value.trim(), password: p.value, code: code.value.trim() || undefined } });
      if (r.need2fa) { codeL.classList.remove('hide'); code.focus(); err.className = 'mut small'; err.textContent = 'Enter the 6-digit code from your authenticator app, or a recovery code.'; btn.disabled = false; btn.textContent = 'Verify'; return; }
      if (r.pending) { err.className = 'ok small'; err.textContent = 'Account created. Wait for an admin to approve it.'; btn.disabled = false; return; }
      boot();
    } catch (x) { err.textContent = x.message; btn.disabled = false; }
  } }, h('label', { class: 'f' }, 'Username', u), h('label', { class: 'f' }, 'Password', p), codeL, err, btn);
  $('#app').replaceChildren(h('div', { class: 'auth' }, h('div', { class: 'card col' },
    h('div', { class: 'brand' }, ic('logo'), 'VoiceLink'),
    h('p', { class: 'mut' }, S.cfg.firstRun ? 'Create the first account. It becomes the admin.' : reg ? 'Create your account.' : 'Sign in to control your Discord voice bots.'),
    S.cfg.registration && !S.cfg.firstRun ? h('div', { class: 'seg' }, h('button', { class: reg ? '' : 'on', type: 'button', onclick: () => renderAuth('login') }, 'Sign in'), h('button', { class: reg ? 'on' : '', type: 'button', onclick: () => renderAuth('register') }, 'Create account')) : null,
    f, S.cfg.demo ? h('p', { class: 'mut small' }, 'Demo mode: demo / demo1234') : null, legal(reg ? 'By creating an account you agree to the ' : ''))));
  u.focus();
}

// ---------- shell ----------
async function boot() {
  [S.cfg, S.me] = await Promise.all([api('/config'), api('/me')]);
  if (S.me) loadSpeechSettings(S.me);
  if (!S.me) return renderAuth(S.cfg.firstRun ? 'register' : 'login');
  renderShell(); await loadBots();
  const last = LS.get('last', {});
  const pick = S.bots.find((b) => b.id === last.bot) || S.bots[0];
  if (!ws) connect();
  if (pick) { S.botId = pick.id; S.guildId = last.guild || null; }
  renderMain();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
function renderShell() {
  $('#app').replaceChildren(h('div', { class: 'shell' },
    h('aside', { class: 'rail', id: 'rail' },
      h('div', { class: 'top' }, h('div', { class: 'brand' }, ic('logo'), 'VoiceLink'), h('button', { class: 'btn icon ghost menubtn', 'aria-label': 'Close menu', onclick: () => drawer(false) }, ic('x'))),
      h('h6', {}, 'Bots'), h('nav', { class: 'bots', id: 'bots', 'aria-label': 'Bots' }),
      h('div', { class: 'col', style: null }, h('button', { class: 'btn', onclick: addBotModal }, ic('plus'), 'Add bot')),
      h('div', { class: 'me' }, h('div', { class: 'av row' }, ic('user', 'sm')), h('div', { class: 'grow' }, h('div', { class: 'ell' }, S.me.username), h('div', { class: 'small mut' }, S.me.role === 'admin' ? 'Admin' : 'Member')),
        S.me.role === 'admin' ? h('button', { class: 'btn icon ghost', title: 'Admin', 'aria-label': 'Admin', onclick: () => { S.page = 'admin'; drawer(false); renderMain(); } }, ic('shield')) : null,
        h('button', { class: 'btn icon ghost', title: 'Account', 'aria-label': 'Account', onclick: accountModal }, ic('user')),
        h('button', { class: 'btn icon ghost', title: 'Sign out', 'aria-label': 'Sign out', onclick: logout }, ic('logout')))),
    h('div', { class: 'scrim', id: 'scrim', onclick: () => drawer(false) }),
    h('main', { class: 'main', id: 'main' })));
  $('#rail .col').style.padding = '8px 16px';
}
const drawer = (on) => { $('#rail').classList.toggle('open', on); $('#scrim').classList.toggle('open', on); };
async function logout() { await api('/logout', { method: 'POST' }).catch(() => {}); location.reload(); }
async function loadBots() {
  try { S.bots = await api('/bots'); } catch { return; }
  const nav = $('#bots'); if (!nav) return;
  nav.replaceChildren(...(S.bots.length ? S.bots.map((b) => {
    const a = b.active[0];
    const sub = b.standby ? `In use on ${b.standby.by || 'another device'}` : b.paused ? `Moved to ${b.paused.device}` : b.status !== 'online' ? (b.status === 'error' ? 'Error' : b.status === 'connecting' ? 'Connecting' : 'Offline') : a ? `${a.channel} · ${a.guild}${a.by ? ' · ' + a.by : ''}` : b.role === 'owner' ? 'Idle' : `Shared · ${b.role}`;
    return h('button', { class: 'botitem' + (b.id === S.botId && S.page === 'bot' ? ' on' : ''), onclick: () => { S.page = 'bot'; drawer(false); if (b.id !== S.botId) { S.botId = b.id; S.guildId = null; } renderMain(); } },
      h('span', { class: 'avwrap' }, b.avatar ? img(b.avatar) : h('div', { class: 'av row' }, ic('bot', 'sm')), h('span', { class: 'dot ' + b.status })),
      h('span', { class: 'grow' }, h('div', { class: 'ell' }, b.name), h('div', { class: 'small mut ell' }, sub)));
  }) : [h('p', { class: 'mut small', style: null }, 'No bots yet.')]));
}

// ---------- main ----------
async function renderMain() {
  const main = $('#main'); popEl?.remove();
  if (S.page === 'admin') return renderAdmin(main);
  loadBots();
  if (!S.botId) {
    main.replaceChildren(h('div', { class: 'hdr' }, h('button', { class: 'btn icon ghost menubtn', 'aria-label': 'Menu', onclick: () => drawer(true) }, ic('menu')), h('b', {}, 'VoiceLink')),
      h('div', { class: 'empty grow' }, ic('bot'), h('h3', {}, 'Add your first bot'), h('p', {}, 'Paste a Discord bot token to start. You can also ask someone to share their bot with you.'), h('button', { class: 'btn pri', onclick: addBotModal }, ic('plus'), 'Add bot')));
    return;
  }
  main.replaceChildren(
    h('header', { class: 'hdr', id: 'hdr' }),
    h('div', { class: 'connpill hide', id: 'connban', role: 'status' }, ic('power', 'sm'), 'Reconnecting…'), h('div', { class: 'connpill bot hide', id: 'botpill', role: 'status' }, ic('bot', 'sm'), h('span', { class: 'ell' })),
    h('div', { id: 'bans' }),
    h('nav', { class: 'tabs mtabs hide', id: 'mtabs', 'aria-label': 'Sections' }),
    h('div', { class: 'body', id: 'body', 'data-v': S.mv },
      h('section', { class: 'pane ch', id: 'chans', 'aria-label': 'Channels' }),
      h('section', { class: 'pane room', id: 'room', 'aria-label': 'Room' }),
      h('section', { class: 'pane side', 'aria-label': 'Tools' }, h('nav', { class: 'tabs', id: 'stabs', 'aria-label': 'Tools' }), h('div', { class: 'panel', id: 'side', role: 'tabpanel' })), grip('chw', 1), grip('sdw', -1)),
    h('footer', { class: 'dock', id: 'dock' }));
  setConn(S.wsUp !== false || !ws);
  renderHeader(); renderTabs(); renderDock();
  if (ws?.readyState === 1) view(S.botId, S.guildId);
}
async function view(botId, guildId, quiet) {
  try {
    const r = await req('view', { bot: botId, guild: guildId }), b0 = S.botId === botId && S.room ? S.guildId : undefined;
    if (botId !== S.botId) return;
    Object.assign(S, { role: r.role, rights: r.rights, info: r.info, guilds: r.guilds, room: r.room, logs: r.logs, perms: r.perms, viewers: [] });
    if (!r.room && r.guilds.length) { const g = r.guilds.find((x) => x.channelId) || r.guilds[0]; return view(botId, g.id, quiet); }
    S.guildId = r.room?.guild.id || null; LS.set('last', { bot: botId, guild: S.guildId });
    if (S.listening) req('listen', { on: true }).catch(() => {});
    S.aud = { rows: [], source: '', q: '', more: false };
    S.chatFor = undefined; if (!quiet) { SSEL = null; ASEL = null; } if (!quiet || b0 !== S.guildId) { monitorStop(); nativeSounds.clear(); DS = null; TOP = null; REC = null; TCH = null; MEM = null; } else if (S.tab === 'sounds') refreshDS(); S.chatCh = null; S.chatKey = null; S.queue = { playing: r.room?.playing, items: r.room?.queue || [], history: r.room?.history || [], music: r.room?.music, vols: r.room?.vols, fx: r.room?.fx };
    if (!quiet || S.tab === 'sounds') loadSounds();
    if (S.tab === 'access') loadPerms();
    S.clips = { on: false, rec: null, list: [] }; if (S.tab === 'clips') loadClips();
    if (S.tab === 'sched') loadSched();
    if (S.tab === 'integ') loadInteg();
    renderHeader(); renderTabs(); onRoom(true);
  } catch (e) { if (!quiet) errT(e); if (/access/i.test(e.message)) { S.botId = null; renderMain(); } }
}
function onRoom(force) {
  renderHeader(); renderBanners(); renderChannels(); renderRoom(); renderDock(); audio.syncVol(); mediaSession();
  const cid = S.room?.channelId || null;
  if (cid !== S.chatFor) {
    S.chatFor = cid; if (!S.chatCh) { S.chat = []; S.chatKey = null; if (S.tab === 'chat') openChat(); }
    if (force || ['chat', 'sounds', 'tts'].includes(S.tab)) renderSide();
  } else if (force) renderSide();
  if (audio.stream && (!cid || lockedByOther())) { audio.micStop(); renderDock(); if (cid) toast(`${S.room.lock.username} took control. Mic turned off.`, true); }
}
function renderHeader() {
  const hd = $('#hdr'); if (!hd || !S.info) return;
  const i = S.info, st = { online: ['ok', 'Online'], connecting: ['warn', 'Connecting'], error: ['bad', 'Error'], offline: ['', 'Offline'] }[i.status] || ['', i.status];
  const sel = h('select', { 'aria-label': 'Server', 'data-cur': S.guildId || '', onchange: (e) => { S.guildId = e.target.value; view(S.botId, S.guildId); } },
    S.guilds.length ? S.guilds.map((g) => h('option', { value: g.id, selected: g.id === S.guildId }, g.name + (g.channelId ? ` · in ${g.channelName}` : ''))) : h('option', {}, i.status === 'online' ? 'Bot is in no servers' : 'No servers'));
  sel.disabled = !S.guilds.length;
  if (!put(hd, [
    h('button', { class: 'btn icon ghost menubtn', 'aria-label': 'Menu', onclick: () => drawer(true) }, ic('menu')),
    h('div', { class: 'title' }, i.avatar ? img(i.avatar) : h('div', { class: 'av row' }, ic('bot', 'sm')), h('div', { class: 'grow' }, h('div', { class: 'row' }, h('b', { class: 'ell' }, i.name), h('span', { class: 'badge ' + st[0] }, st[1])), h('div', { class: 'small mut ell' }, i.tag || ''))),
    sel, h('div', { class: 'viewers grow', id: 'viewers' }),
    S.role === 'owner' ? h('button', { class: 'btn icon ghost', title: 'Bot settings', 'aria-label': 'Bot settings', onclick: botSettings }, ic('tune')) : null])) return;
  renderViewers();
}
function renderViewers() {
  const v = $('#viewers'); if (!v) return;
  const seen = new Map();
  for (const x of S.viewers) { const k = x.user + '|' + x.device; const p = seen.get(k) || { ...x, n: 0 }; p.n++; p.listening ||= x.listening; p.talking ||= x.talking; seen.set(k, p); }
  put(v, [...seen.values()].map((x) => {
    const g = S.guilds.find((g) => g.id === x.guildId);
    return h('span', { class: 'chip' + (x.user === S.me.username ? ' self' : ''), title: `${x.user} · ${x.device}${g ? ' · ' + g.name : ''}` }, ic(x.talking ? 'mic' : x.listening ? 'head' : 'eye', 'sm'), h('span', { class: 'ell' }, `${x.user === S.me.username ? 'You' : x.user} · ${x.device}`));
  }));
}
function renderBanners() {
  const b = $('#bans'); if (!b) return;
  const i = S.info || {}, r = S.room, out = [];
  if (i.status === 'error') out.push(h('div', { class: 'banner err' }, ic('power'), h('span', { class: 'grow' }, i.error || 'Bot error'), S.role === 'owner' ? h('button', { class: 'btn sm', onclick: botSettings }, 'Fix token') : null));

  // One bot, several devices (server/bot.js, peers.js): where it runs, and taking it over here.
  const own = S.role === 'owner', tk = (label = 'Take over here') => own ? h('button', { class: 'btn sm pri', onclick: takeOver }, label) : null;
  if (i.standby) out.push(h('div', { class: 'banner warn' }, ic('bot'), h('span', { class: 'grow' }, `${i.name} is in use on ${i.standby.by || 'another device'}${i.standby.where?.length ? ` (${i.standby.where.join(', ')})` : ''}. Paused here, so the two don't keep kicking each other out of voice.`,
    i.standby.back ? ' It was taken back right away: that device may run an older VoiceLink or another program. Update it, or stop the bot there.' : ''), tk()));
  else if (i.paused) out.push(h('div', { class: 'banner' }, ic('bot'), h('span', { class: 'grow' }, `Moved to ${i.paused.device} on ${new Date(i.paused.at).toLocaleString()}. Not running on this device.`), tk('Run it here')));
  else if (i.status === 'offline') out.push(h('div', { class: 'banner' }, ic('power'), h('span', { class: 'grow' }, 'Bot is offline.'), S.role === 'owner' ? h('button', { class: 'btn sm', onclick: () => power(true) }, 'Start') : null));
  if (i.elsewhere && !i.standby) out.push(h('div', { class: 'banner warn' }, ic('bot'), h('span', { class: 'grow' }, `Another copy of ${i.name} answers commands too${i.elsewhere.by ? ` (on ${i.elsewhere.by})` : ''}. Run it on one device only.`), tk(), own ? h('button', { class: 'btn sm', onclick: () => power(false) }, 'Stop here') : null));
  const bp = $('#botpill'); if (bp) { const t = i.status === 'connecting' && i.error ? i.error : ''; bp.classList.toggle('hide', !t); if (bp.lastChild.textContent !== t) bp.lastChild.textContent = t; }
  if (i.warn) out.push(h('div', { class: 'banner' }, ic('chat'), h('span', { class: 'grow' }, i.warn)));
  if (lockedByOther()) {
    const ch = r.channels.find((c) => c.id === r.channelId);
    out.push(h('div', { class: 'banner' }, ic('lock'), h('span', { class: 'grow' }, `In use by ${r.lock.username} (${r.lock.device}) in ${r.guild.name} / ${ch?.name || 'a room'}. You can listen and chat.`),
      S.role === 'owner' ? h('button', { class: 'btn sm', onclick: async () => { if (await confirmBox(`Take control from ${r.lock.username}?`, 'Take over', false)) act('takeover').catch(errT); } }, 'Take over') : null));
  } else if (r?.lock && r.lock.accountId === S.me.id && S.viewers.filter((v) => v.user === S.me.username && v.guildId === S.guildId).length > 1)
    out.push(h('div', { class: 'banner info' }, ic('screen'), h('span', { class: 'grow' }, 'You are also using this bot on another device.')));
  if (S.role !== 'owner') { const ctlR = ['talk', 'tts', 'sound', 'move', 'self', 'moderate'].filter(can); if (!ctlR.length) out.push(h('div', { class: 'banner info' }, ic('head'), 'You have listen-only access to this bot.')); }
  put(b, out);
}
const TABS = [['room', 'users', 'Room', 'm'], ['channels', 'vol', 'Channels', 'm'], ['chat', 'chat', 'Chat'], ['tts', 'wave', 'TTS'], ['sounds', 'music', 'Sounds'], ['music', 'head', 'Music'], ['clips', 'rec', 'Clips'], ['sched', 'clock', 'Schedules'], ['integ', 'plug', 'API'], ['log', 'list', 'Log'], ['access', 'key', 'Access']];
function tabKeys(e) {
  if (e.altKey || e.metaKey || e.ctrlKey) return;
  const buttons = [...e.currentTarget.children], i = buttons.indexOf(e.target);
  const n = buttons.length;
  const next = { ArrowLeft: (i + n - 1) % n, ArrowRight: (i + 1) % n, Home: 0, End: n - 1 }[e.key];
  if (next == null) return;
  e.preventDefault();
  buttons[next].focus();
  buttons[next].click();
}
function renderTabs() {
  for (const mobile of [false, true]) {
    const nav = $(mobile ? '#mtabs' : '#stabs');
    if (!nav) continue;
    if (!nav.childElementCount) {
      nav.setAttribute('role', 'tablist');
      nav.addEventListener('keydown', tabKeys);
      for (const [key, icon, label, phoneOnly] of TABS) {
        if (!mobile && phoneOnly) continue;
        const panel = key === 'channels' ? 'chans' : key === 'room' ? 'room' : 'side';
        nav.append(h('button', { role: 'tab', 'data-key': key, 'aria-controls': panel,
          title: label, 'aria-label': label, onclick: () => setTab(key) }, ic(icon), h('span', { class: 'tl' }, label)));
      }
    }
    const current = mobile && S.mv !== 'side' ? S.mv : S.tab;
    for (const button of nav.children) {
      const active = button.dataset.key === current;
      button.classList.toggle('on', active);
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
      if (active && mobile) button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
}
function setTab(key) {
  if (key !== 'sounds') SUB.expandedBoard = false;
  if (key === 'room' || key === 'channels') {
    S.mv = key;
  } else {
    if (key === S.tab && S.mv === 'side') return;
    ARR = null;
    S.tab = key;
    S.mv = 'side';
    if (key !== 'chat' && S.chatKey) {
      act('chatClose').catch(() => {});
      S.chatKey = null;
    }
    switch (key) {
      case 'chat': openChat(); break;
      case 'sounds': loadSounds(); refreshDS(); break;
      case 'tts': loadSounds().then(renderQueue); break;
      case 'access': loadPerms(); break;
      case 'clips': loadClips(); break;
      case 'sched': loadSched(); break;
      case 'integ': loadInteg(); break;
    }
  }
  $('#body')?.setAttribute('data-v', S.mv);
  renderTabs();
  if (S.mv === 'side') renderSide();
}

// ---------- channels ----------
function renderChannels() {
  const el = $('#chans'); if (!el) return;
  const r = S.room;
  if (!r) return put(el, h('div', { class: 'empty' }, ic('vol'), S.info?.status === 'online' ? 'Invite the bot to a server first.' : 'Bot is not online.'));
  let cat = null; const out = [];
  for (const c of r.channels) {
    if (c.cat !== cat) { cat = c.cat; out.push(h('div', { class: 'cat' }, cat || 'Channels')); }
    const here = c.id === r.channelId;
    out.push(h('button', { class: 'chan' + (here ? ' here' : ''), disabled: !c.can, 'aria-current': here ? 'true' : null, title: c.can ? (here ? 'Bot is here' : 'Join / move bot here') : 'Bot cannot join this channel',
      onclick: () => !here && joinChannel(c) },
      h('div', { class: 'row' }, ic(c.stage ? 'stage' : 'vol'), h('span', { class: 'grow ell' }, c.name), here ? h('span', { class: 'badge acc' }, 'Here') : null, !c.can ? ic('lock', 'sm') : null, c.members.length ? h('span', { class: 'small mut' }, c.limit ? `${c.members.length}/${c.limit}` : c.members.length) : null),
      c.members.length ? h('div', { class: 'mini' }, c.members.slice(0, 10).map((m) => img(m.avatar, '', m.name))) : null));
  }
  put(el, out);
}
async function joinChannel(c) {
  if (!can('move')) return toast("You don't have permission to move the bot.", true);
  const force = lockedByOther() && S.role === 'owner' && await confirmBox(`${S.room.lock.username} is using this bot. Take over and move it to ${c.name}?`, 'Take over', false);
  if (lockedByOther() && !force) return toast(`In use by ${S.room.lock.username}`, true);
  toast(S.room.channelId ? `Moving to ${c.name}…` : `Joining ${c.name}…`);
  act('join', { channel: c.id, force }).then(() => { if (innerWidth <= 980) setTab('room'); }).catch(errT);
}

// ---------- room ----------
function renderRoom() {
  const el = $('#room'); if (!el) return;
  const r = S.room, ch = r?.channels.find((c) => c.id === r.channelId);
  if (!ch) {
    const available = r?.channels.filter(c => c.can) || [];
    const browse = (e) => {
      if (innerWidth <= 980) return setTab('channels');
      pop(e.currentTarget, S.room.channels.filter(c => c.can).map(c => ({
        icon: c.stage ? 'stage' : 'vol', label: c.name, fn: () => joinChannel(c)
      })));
    };
    const enabled = available.length && can('move');
    const hint = !r ? 'Select a server to see its channels.' : !can('move') ? 'Ask the bot owner for permission to join.'
      : !available.length ? 'No channels are available.' : 'Choose a channel to connect ' + S.info.name + '.';
    return put(el, h('div', { class: 'empty grow welcome' }, ic('wave'),
      h('h3', {}, r ? 'Join a voice channel' : 'Choose a server'), h('p', {}, hint),
      enabled ? h('button', { class: 'btn pri', onclick: browse }, ic('vol'), 'Browse channels') : null));
  }
  const ctl = !lockedByOther();
  const fol = r.follow && r.channels.flatMap((c) => c.members).find((m) => m.id === r.follow);
  put(el, [
    h('div', { class: 'roomhead' }, ic(ch.stage ? 'stage' : 'vol', 'lg'), h('h2', { class: 'ell' }, ch.name), h('span', { class: 'badge ok' }, 'Connected'), h('span', { class: 'badge' }, `${ch.members.length} in room`),
      r.rejoining ? h('span', { class: 'badge warn' }, 'Reconnecting…') : null,
      r.follow ? h('span', { class: 'badge acc' }, ic('target', 'sm'), `Following ${fol?.name || 'user'}`) : null, r.selfMute ? h('span', { class: 'badge bad' }, 'Bot muted') : null, r.selfDeaf ? h('span', { class: 'badge bad' }, 'Bot deafened') : null,
      h('span', { class: 'grow' }), ctl && ['self', 'follow', 'tts', 'sound', 'move'].some(can) ? h('button', { class: 'btn sm', onclick: (e) => pop(e.currentTarget, [
        can('self') ? { icon: 'user', label: 'Set bot nickname', fn: nickModal } : null,
        r.follow && can('follow') ? { icon: 'target', label: 'Stop following', fn: () => act('follow', { user: null }).catch(errT) } : null,
        (r.playing || r.queue.length) && (can('tts') || can('sound')) ? { icon: 'stop', label: 'Stop audio', fn: () => act('stop').catch(errT) } : null,
        r.lock ? { icon: 'lock', label: 'Release control', fn: () => act('release').catch(errT) } : null,
        can('move') ? '-' : null, can('move') ? { icon: 'hangup', label: 'Disconnect bot', danger: true, fn: disconnect } : null]) }, ic('more', 'sm'), 'More') : null),
    h('div', { class: 'members', 'data-sig': JSON.stringify([S.role, S.rights, lockedByOther(), r.perms]) }, ch.members.map(memberCard))]); // menus depend on rights: redraw when they change
  paintSpeaking();
}
// Speaking rings change many times a second: toggled in place, never part of a re-render.
function paintSpeaking() { const sp = new Set(S.room?.speaking || []); document.querySelectorAll('.mem[data-uid]').forEach((e) => e.classList.toggle('speaking', sp.has(e.dataset.uid) || (e.dataset.uid === 'me' && audio.tx))); }
function memberCard(m) {
  const r = S.room, ctl = !lockedByOther(), mod = ctl && can('moderate');
  const items = m.me ? [] : [
    { icon: LMUTE[m.id] ? 'vol' : 'vol-x', label: LMUTE[m.id] ? 'Unmute for me' : 'Mute for me', fn: () => { LMUTE[m.id] ? delete LMUTE[m.id] : (LMUTE[m.id] = true); LS.set('lmute', LMUTE); audio.syncVol(); renderRoom(); } },
    ctl && can('follow') ? { icon: 'target', label: r.follow === m.id ? 'Stop following' : 'Bot follows this user', fn: () => act('follow', { user: r.follow === m.id ? null : m.id }).catch(errT) } : null,
    mod && (r.perms.mute || r.perms.deafen || r.perms.move) ? '-' : null,
    mod && r.perms.mute ? { icon: m.mm ? 'mic' : 'mic-off', label: m.mm ? 'Server unmute' : 'Server mute', fn: () => act('member', { user: m.id, action: 'mute', value: !m.mm }).catch(errT) } : null,
    mod && r.perms.deafen ? { icon: m.md ? 'head' : 'head-off', label: m.md ? 'Server undeafen' : 'Server deafen', fn: () => act('member', { user: m.id, action: 'deafen', value: !m.md }).catch(errT) } : null,
    mod && r.perms.move ? { icon: 'move', label: 'Move to…', fn: () => moveModal(m) } : null,
    mod && r.perms.move ? { icon: 'kick', label: 'Disconnect', danger: true, fn: async () => { if (await confirmBox(`Disconnect ${m.name} from voice?`, 'Disconnect')) act('member', { user: m.id, action: 'kick' }).catch(errT); } } : null,
  ];
  const vol = h('input', { type: 'range', min: 0, max: 2, step: 0.05, value: VOL[m.id] ?? 1, 'aria-label': `Volume for ${m.name}`, title: 'Volume', oninput: (e) => { VOL[m.id] = +e.target.value; LS.set('vol', VOL); audio.syncVol(); } });
  return h('div', { class: 'mem' + (LMUTE[m.id] ? ' lmute' : ''), 'data-uid': m.me ? 'me' : m.id },
    items.some(Boolean) ? h('button', { class: 'btn icon sm ghost menu', 'aria-label': `Actions for ${m.name}`, onclick: (e) => pop(e.currentTarget, items) }, ic('more', 'sm')) : null,
    img(m.avatar, 'av', m.name), h('div', { class: 'name ell', title: m.name }, m.name),
    h('div', { class: 'flags' }, m.bot ? h('span', { class: 'badge acc' }, m.me ? 'This bot' : 'BOT') : null,
      m.mm ? h('span', { class: 'srv', title: 'Server muted' }, ic('mic-off', 'sm')) : m.sm ? h('span', { title: 'Muted' }, ic('mic-off', 'sm')) : null,
      m.md ? h('span', { class: 'srv', title: 'Server deafened' }, ic('head-off', 'sm')) : m.sd ? h('span', { title: 'Deafened' }, ic('head-off', 'sm')) : null,
      m.st ? h('span', { title: 'Streaming' }, ic('screen', 'sm')) : null, m.cam ? h('span', { title: 'Camera on' }, ic('video', 'sm')) : null, LMUTE[m.id] ? h('span', { title: 'Muted for you' }, ic('vol-x', 'sm')) : null),
    m.me ? null : vol);
}
async function disconnect() { if (await confirmBox('Disconnect the bot from this voice channel?', 'Disconnect')) act('leave').catch(errT); }
function moveModal(m) {
  const opts = S.room.channels.filter((c) => c.id !== S.room.channelId && c.can);
  const close = modal(`Move ${m.name}`, h('div', { class: 'list' }, opts.length ? opts.map((c) => h('button', { class: 'li btn', onclick: () => { close(); act('member', { user: m.id, action: 'move', value: c.id }).catch(errT); } }, ic(c.stage ? 'stage' : 'vol'), h('span', { class: 'grow' }, c.name))) : h('p', { class: 'mut' }, 'No other channels.')));
}
function nickModal() {
  const i = h('input', { type: 'text', maxlength: 32, value: S.room.nick || '', placeholder: 'Leave empty to reset' });
  const close = modal('Bot nickname in this server', h('label', { class: 'f' }, 'Nickname', i), [h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn pri', onclick: () => act('nick', { nick: i.value }).then(() => { close(); toast('Nickname updated'); }).catch(errT) }, 'Save')]);
}

// ---------- side panels ----------
const keepFocus = (fn) => { const a = document.activeElement, lbl = a?.getAttribute?.('aria-label'), pos = a?.selectionStart; fn(); if (lbl && a.tagName === 'INPUT') { const n = document.querySelector(`input[aria-label="${CSS.escape(lbl)}"]`); if (n && n !== a) { n.focus(); try { n.setSelectionRange(pos, pos); } catch {} } } };
function renderSide() { if (!DRAG) keepFocus(renderSide0); }
function renderSide0() {
  const el = $('#side'); if (!el) return;
  const f = { chat: chatPanel, tts: ttsPanel, sounds: soundsPanel, music: musicPanel, clips: clipsPanel, sched: schedPanel, integ: integPanel, log: logPanel, access: accessPanel }[S.tab];
  const y = el.dataset.tab === S.tab ? el.scrollTop : 0; el.dataset.tab = S.tab;
  // Sound cards that did not change are kept as they are (no blink of emojis, no lost hover) when the list refreshes after a play.
  const keep = new Map(); el.querySelectorAll('.dsgrid > .dscard').forEach((c) => c._h && keep.set(c._h, c));
  const kids = [].concat(f ? f() : []);
  for (const k of kids.flat(9)) k?.querySelectorAll?.('.dsgrid > .dscard').forEach((c) => { const x = c.outerHTML, o = keep.get(x); if (o) { keep.delete(x); c.replaceWith(o); } else c._h = x; });
  if (S.tab !== 'tts') previewPlayer.pause();
  // Background sound updates should leave the pinned controls and their focus intact.
  const board = S.tab === 'sounds' && $('.boardBody', el);
  if (board && el.firstElementChild.outerHTML === kids[0].outerHTML) {
    board.replaceWith(kids.find(node => node.classList.contains('boardBody')));
  } else el.replaceChildren(...kids);
  if (['tts', 'sounds', 'music'].includes(S.tab)) { renderQueue(); const c = $('.bchips'); if (c) c.scrollLeft = CHX; } // same frame, so nothing collapses
  el.scrollTop = y;
  el.setAttribute('aria-label', TABS.find(([key]) => key === S.tab)[2]);
  if (S.tab === 'chat') { const ms = $('#msgs'); if (ms) ms.scrollTop = ms.scrollHeight; }
}
let REPLY = null, TCH = null, MEM = null, MSEL = 0;
const PICKED = new Map(); // display text -> user id; only real picks become mentions (sent as <@id>)
// Turn <@id>, <@&role>, <#chan>, @everyone into readable highlighted names.
function richText(m) {
  const M = m.men || { u: {}, r: {}, c: {} }, out = [], re = /<@!?(\d+)>|<@&(\d+)>|<#(\d+)>|@(everyone|here)|(https?:\/\/[^\s<]+)/g; let i = 0, x;
  while ((x = re.exec(m.content))) {
    out.push(m.content.slice(i, x.index)); i = re.lastIndex;
    if (x[1]) { const n = M.u[x[1]] || MEM?.find((y) => y.id === x[1])?.n || 'unknown-user'; out.push(h('span', { class: 'mention' + (x[1] === S.info?.appId ? ' me' : ''), title: n }, '@' + n)); }
    else if (x[2]) { const r = M.r[x[2]]; out.push(h('span', { class: 'mention', style: r?.c ? `color:${r.c}` : null }, '@' + (r?.n || 'role'))); }
    else if (x[3]) out.push(h('span', { class: 'mention', title: 'Open channel', onclick: () => { if (TCH?.some((c) => c.id === x[3])) { S.chatCh = x[3]; S.chatKey = null; openChat(); renderSide(); } } }, '#' + (M.c[x[3]] || 'channel')));
    else if (x[4]) out.push(h('span', { class: 'mention' }, '@' + x[4]));
    else out.push(h('a', { href: x[5], target: '_blank', rel: 'noopener noreferrer' }, x[5]));
  }
  out.push(m.content.slice(i)); return out;
}
// Chat is loaded only while the Chat tab is open; the server then sends live messages for that one channel only.
function menPop(ta) {
  $('#menpop')?.remove(); const pre = ta.value.slice(0, ta.selectionStart), x = pre.match(/@([^\s@]*)$/); if (!x || !MEM) return;
  const qq = x[1].toLowerCase(), L = MEM.filter((u) => u.n.toLowerCase().includes(qq) || u.u.toLowerCase().includes(qq)).slice(0, 8); if (!L.length) return;
  MSEL = Math.min(MSEL, L.length - 1);
  const pickU = (u) => { PICKED.set(u.n, u.id); const a = pre.slice(0, -x[0].length) + '@' + u.n + ' '; ta.value = a + ta.value.slice(ta.selectionStart); ta.focus(); ta.selectionStart = ta.selectionEnd = a.length; $('#menpop')?.remove(); ta.dispatchEvent(new Event('hl')); };
  ta.parentNode.before(h('div', { id: 'menpop', class: 'menpop', role: 'listbox' }, L.map((u, i) => h('button', { role: 'option', class: i === MSEL ? 'on' : '', 'aria-selected': String(i === MSEL), onmousedown: (e) => { e.preventDefault(); pickU(u); } }, img(u.av, 'av', ''), h('b', {}, u.n), h('span', { class: 'small mut' }, u.u)))));
}
function openChat() {
  const ch = S.chatCh || null, key = (ch || 'v:' + (S.room?.channelId || '')) + S.guildId; if (S.chatKey === key) return; S.chatKey = key; S.chat = [];
  if (!MEM) act('chatMembers').then((l) => { MEM = l; }).catch(() => {});
  if (!TCH) act('chatChannels').then((l) => { TCH = l; if (S.tab === 'chat') renderSide(); }).catch(() => {});
  if (!ch && !S.room?.channelId) return;
  act('chatHistory', { ch }).then((l) => { if (S.chatKey === key) { S.chat = l; if (S.tab === 'chat') renderSide(); } }).catch(errT);
}
function msgEl(m) {
  const rp = m.replyTo && S.chat.find((x) => x.id === m.replyTo);
  return h('div', { class: 'msg' + (m.ping ? ' ping' : '') }, img(m.author.avatar, 'av', ''), h('div', { class: 'grow' },
    m.replyTo ? h('div', { class: 'small mut ell' }, rp ? [h('span', { class: 'mention' }, '@' + rp.author.name), ' ', rp.content || '…'] : m.replyName ? h('span', { class: 'mention' }, '@' + m.replyName) : 'a message') : null,
    h('div', { class: 'row' }, h('b', { class: 'ell uname', title: 'Mention', onclick: () => { const ta = $('.composer textarea'); if (ta) { PICKED.set(m.author.name, m.author.id); ta.value += `@${m.author.name} `; ta.focus(); ta.dispatchEvent(new Event('hl')); } } }, m.author.name), m.author.bot ? h('span', { class: 'badge acc' }, 'BOT') : null, h('time', { class: 'small mut grow' }, time(m.ts)),
      can('chat') ? h('button', { class: 'btn sm ghost', onclick: () => { REPLY = m; renderSide(); $('.composer textarea')?.focus(); } }, 'Reply') : null),
    m.content ? h('div', { class: 'txt' }, richText(m)) : null,
    m.files.map((f) => /^https:\/\/(cdn|media)\.discordapp\.(com|net)\//.test(f.url) ? h('a', { href: f.url, target: '_blank', rel: 'noopener noreferrer', class: 'row small' }, ic('link', 'sm'), f.name) : null)));
}
function appendMsg(m, scroll) { const ms = $('#msgs'); if (!ms) return; $('#msgs .empty')?.remove(); const near = ms.scrollHeight - ms.scrollTop - ms.clientHeight < 80; ms.append(msgEl(m)); if (scroll && near) ms.scrollTop = ms.scrollHeight; }
function chatPanel() {
  if (!can('chat')) return h('div', { class: 'empty grow' }, ic('lock'), "You don't have chat permission.");
  const pick = h('select', { 'aria-label': 'Chat channel', onchange: (e) => { S.chatCh = e.target.value || null; S.chatKey = null; REPLY = null; openChat(); renderSide(); } },
    h('option', { value: '' }, 'Voice channel chat'), (TCH || []).map((c) => h('option', { value: c.id, selected: S.chatCh === c.id }, `# ${c.name}${c.cat ? '  ·  ' + c.cat : ''}${c.send ? '' : '  (read only)'}`)));
  if (!S.chatCh && !S.room?.channelId) return [pick, h('div', { class: 'empty grow' }, ic('chat'), 'Join a voice channel, or pick a text channel above.')];
  const hl = h('div', { class: 'hl', 'aria-hidden': 'true' });
  const paintHL = () => { const t = ta.value, names = [...PICKED.keys()].filter((n) => t.includes('@' + n)).sort((a, b) => b.length - a.length), out = [];
    for (const n of [...PICKED.keys()]) if (!t.includes('@' + n)) PICKED.delete(n);
    if (names.length) { const re = new RegExp(names.map((n) => '@' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g'); let i = 0, x;
      while ((x = re.exec(t))) { out.push(t.slice(i, x.index), h('mark', { class: 'mention' }, x[0])); i = re.lastIndex; } out.push(t.slice(i)); } else out.push(t);
    hl.replaceChildren(...out, '\u200b'); hl.scrollTop = ta.scrollTop; };
  const ta = h('textarea', { oninput: () => { MSEL = 0; menPop(ta); paintHL(); }, onscroll: () => { hl.scrollTop = ta.scrollTop; }, onblur: () => setTimeout(() => $('#menpop')?.remove(), 150), placeholder: S.chatCh ? `Message #${TCH?.find((c) => c.id === S.chatCh)?.name || 'channel'}` : 'Message the room chat', maxlength: 2000, 'aria-label': 'Message', onkeydown: (e) => { const pop = $('#menpop'); if (pop) { const n = pop.children.length; if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); MSEL = (MSEL + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; menPop(ta); pop.remove(); $('#menpop .on')?.scrollIntoView({ block: 'nearest' }); return; } if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pop.children[MSEL]?.dispatchEvent(new Event('mousedown')); return; } } if (e.key === 'Escape') $('#menpop')?.remove(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } } });
  ta.addEventListener('hl', paintHL); setTimeout(paintHL);
  const send = () => { let t = ta.value.trim(); if (!t) return; for (const [n, id] of [...PICKED].sort((a, b) => b[0].length - a[0].length)) t = t.split('@' + n).join(`<@${id}>`); PICKED.clear(); hl.textContent = ''; ta.value = ''; const r = REPLY; REPLY = null; $('#replybar')?.remove(); act('chat', { text: t, reply: r?.id, ch: S.chatCh }).catch((e) => { ta.value = t; errT(e); }); };
  return [pick, h('div', { class: 'msgs', id: 'msgs' }, S.chat.length ? S.chat.map(msgEl) : h('div', { class: 'empty' }, 'No messages yet.')),
    REPLY ? h('div', { class: 'row small mut', id: 'replybar' }, h('span', { class: 'ell grow' }, `Replying to ${REPLY.author.name}`), h('button', { class: 'btn sm ghost', onclick: () => { REPLY = null; renderSide(); } }, 'Cancel')) : null,
    h('div', { class: 'composer' }, h('div', { class: 'hlwrap grow' }, hl, ta), h('button', { class: 'btn pri icon', 'aria-label': 'Send', onclick: send }, ic('send')))];
}
let VOICES = null;
// ---------- sorting, drag and drop, layout profiles ----------
let LAY = null, ARR = null, DRAG = false; // LAY: { bot, list }, ARR: the view being arranged
const SORT_L = { custom: 'My order', def: 'Discord order', az: 'Name A–Z', za: 'Name Z–A', new: 'Newest first', old: 'Oldest first' };
const layCur = () => { const l = LAY?.bot === S.botId ? LAY.list : []; return l.find((x) => x.id === LS.get('lay.' + S.botId, 0)) || l[0]; };
const layView = (v) => layCur()?.data[v] || { order: [] };
function loadLay(done) {
  if (LAY?.bot === S.botId) return;
  const bot = S.botId, my = LAY = { bot, list: [] }; ARR = null;
  api(`/bots/${bot}/layouts`).then((l) => { if (LAY === my) { my.list = l; done(); } }).catch((e) => { if (LAY === my) errT(e); });
}
function setView(view, v) {
  const l = layCur(); if (!l) return toast('Profiles are not loaded. Refresh the page.', true);
  l.data[view] = v; api(`/bots/${S.botId}/layouts/${l.id}/${view}`, { method: 'PUT', body: v }).catch((e) => { LAY = null; errT(e); renderSide(); });
}
// Phrases stay in this browser; profiles only keep a short hash of each one.
function phKey(s) { let a = 0xdeadbeef, b = 0x41c6ce57; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); } a = Math.imul(a ^ (a >>> 16), 2246822507) ^ (b >>> 13); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ (a >>> 13); return 'p' + (a >>> 0).toString(36) + '_' + (b >>> 0).toString(36); }
const sndKey = (x) => String(x.id);
// list comes in its default order; items missing from a saved order go last.
function sorted(view, def, list, key = sndKey, name = (x) => x.name) {
  const L = layView(view), m = ARR === view && L.order.length ? 'custom' : L.sort || def, r = [...list];
  if (m === 'custom') { const at = new Map(L.order.map((k, i) => [k, i])), p = (x) => at.get(key(x)) ?? 1e9; return r.sort((a, b) => p(a) - p(b)); }
  if (m === 'az' || m === 'za') return r.sort((a, b) => (m === 'az' ? 1 : -1) * name(a).localeCompare(name(b), undefined, { numeric: true, sensitivity: 'base' }));
  if (m === 'def') return r;
  if (view === 'tts') return m === 'old' ? r.reverse() : r;
  return r.sort((a, b) => { const x = BigInt(a.id), y = BigInt(b.id), d = x < y ? -1 : x > y ? 1 : 0; return m === 'old' ? d : -d; });
}
function nameBox(title, value, fn) {
  const i = h('input', { type: 'text', maxlength: 32, value, 'aria-label': 'Profile name', onkeydown: (e) => { if (e.key === 'Enter') go(); } });
  const go = () => fn(i.value).then(() => close()).catch(errT);
  const close = modal(title, h('label', { class: 'f' }, 'Name', i), [h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn pri', onclick: go }, 'Save')]);
}
function layBar(view, def, n, redraw) {
  loadLay(redraw);
  const cur = layCur(), on = ARR === view, L = layView(view), base = `/bots/${S.botId}/layouts`, bot = S.botId;
  const use = (id) => { LS.set('lay.' + bot, id); ARR = null; redraw(); };
  const reload = async (id) => { const l = await api(base); if (S.botId !== bot) return; LAY = { bot, list: l }; use(id); };
  const menu = (e) => pop(e.currentTarget, [...LAY.list.map((l) => ({ icon: l === cur ? 'check' : 'list', label: l.name, fn: () => use(l.id) })), '-',
    { icon: 'plus', label: 'Save as new profile', fn: () => nameBox('New profile', '', async (name) => { const r = await api(base, { method: 'POST', body: { name, from: cur.id } }); await reload(r.id); toast('Profile created'); }) },
    { icon: 'tune', label: 'Rename profile', fn: () => nameBox('Rename profile', cur.name, async (name) => { await api(`${base}/${cur.id}`, { method: 'PATCH', body: { name } }); await reload(cur.id); }) },
    LAY.list.length > 1 ? { icon: 'trash', label: 'Delete profile', danger: true, fn: async () => { if (await confirmBox(`Delete profile "${cur.name}"? Your sounds and phrases stay.`, 'Delete')) api(`${base}/${cur.id}`, { method: 'DELETE' }).then(() => reload(0)).catch(errT); } } : null]);
  const modes = ['custom', ...(def === 'def' ? ['def'] : []), 'az', 'za', 'new', 'old'];
  return h('div', { class: 'laybar' },
    h('div', { class: 'row' }, h('button', { class: 'btn sm grow', disabled: !cur, 'aria-haspopup': 'menu', 'aria-label': `Profile: ${cur?.name || 'loading'}`, title: 'Profile. Profiles keep your own arrangement. Only you see them.', onclick: menu }, ic('user', 'sm'), h('span', { class: 'ell' }, cur?.name || '…')),
      h('select', { class: 'grow', 'aria-label': 'Sort', disabled: !cur || on, onchange: (e) => { setView(view, { sort: e.target.value, order: L.order }); redraw(); } }, modes.map((m) => h('option', { value: m, selected: m === (on ? 'custom' : L.sort || def) }, SORT_L[m]))),
      h('button', { class: 'btn sm' + (on ? ' pri' : ''), disabled: !cur || (!on && n < 2), 'aria-pressed': String(on), onclick: () => { ARR = on ? null : view; DSQ = ''; SEDIT = false; SSEL = null; redraw(); } }, ic('move', 'sm'), on ? 'Done' : 'Arrange')),
    on ? h('div', { class: 'small mut' }, `Drag to reorder (on touch, use the handle), or focus an item and press the arrow keys. Saved to "${cur.name}".`) : null);
}
// Makes the [data-k] children of box reorderable. Neighbours move around the dragged item, so it is never detached.
function arrangeable(box, view, redraw) {
  const items = () => [...box.children].filter((c) => c.dataset.k);
  const moveTo = (d, t) => { const L = items(), i = L.indexOf(d), j = L.indexOf(t); if (i < j) for (const x of L.slice(i + 1, j + 1)) box.insertBefore(x, d); else { let ref = d.nextSibling; for (const x of L.slice(j, i).reverse()) { box.insertBefore(x, ref); ref = x; } } };
  const commit = () => {
    const now = items().map((c) => c.dataset.k), has = new Set(now); let order = now;
    if (view === 'tts') { let i = 0; order = layView(view).order.map((k) => (has.has(k) ? now[i++] : k)).concat(now.slice(i)).slice(0, 500); } // phrases saved on other devices keep their place
    setView(view, { sort: 'custom', order });
  };
  box.addEventListener('dragstart', (e) => e.preventDefault());
  box.addEventListener('keydown', (e) => {
    const d = e.target.closest('[data-k]'), s = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key]; if (!d || !s || DRAG) return; e.preventDefault();
    const L = items(), t = L[L.indexOf(d) + s]; if (!t) return; moveTo(d, t); commit(); d.scrollIntoView({ block: 'nearest' });
  });
  box.addEventListener('pointerdown', (e) => {
    const d = e.target.closest('[data-k]'); if (!d || DRAG || e.button || (e.pointerType !== 'mouse' && !e.target.closest('.dhandle'))) return;
    let x = e.clientX, y = e.clientY, moved = false, raf; const id = e.pointerId; DRAG = true; d.classList.add('drag');
    let sc = box; while (sc && !(sc.scrollHeight > sc.clientHeight && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    const hit = () => { const t = document.elementFromPoint(x, y)?.closest('[data-k]'); if (t && t !== d && t.parentNode === box) { moveTo(d, t); moved = true; } };
    const tick = () => { if (sc) { const r = sc.getBoundingClientRect(), top = Math.max(0, r.top), bot = Math.min(innerHeight, r.bottom), v = y < top + 48 ? -8 : y > bot - 48 ? 8 : 0; if (v) { const o = sc.scrollTop; sc.scrollTop += v; if (sc.scrollTop !== o) hit(); } } raf = requestAnimationFrame(tick); };
    const mv = (m) => { if (m.pointerId !== id) return; if (!raf) raf = requestAnimationFrame(tick); x = m.clientX; y = m.clientY; hit(); };
    const end = (m) => { if (m.pointerId !== id) return; cancelAnimationFrame(raf); removeEventListener('pointermove', mv); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); DRAG = false; d.classList.remove('drag'); if (moved && m.type === 'pointerup' && box.isConnected) commit(); redraw(); };
    addEventListener('pointermove', mv); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  });
  return box;
}
const handle = () => h('span', { class: 'dhandle', 'aria-hidden': 'true' }, ic('move', 'sm'));
// Legacy phrases have no owner. Never assign them to the next account to sign in.
let TTSS, localSpeech, pendingSpeech, speechTimer, previewURL, cancellingSpeech;
const previewPlayer = h('audio', { controls: true, class: 'speechPreview', 'aria-label': 'Speech preview', hidden: true });
async function cancelSpeech() {
  const job = localSpeech || pendingSpeech;
  if (!job || cancellingSpeech) return;
  cancellingSpeech = job;
  updateSpeech();
  try {
    // Aborting the HTTP preview also stops its server job on connection close.
    pendingSpeech?.controller?.abort(new Error('Speech cancelled.'));
    if (job.id) await req('cancelSpeech', { id: job.id });
  } catch (err) { errT(err); }
  finally { cancellingSpeech = null; updateSpeech(); }
}
function speechStatus() {
  return h('div', { class: 'speechStatus', hidden: true },
    h('div', { class: 'row small' }, h('span', { class: 'grow', role: 'status' }),
      h('span', { class: 'tnum' }), h('button', { class: 'btn sm danger', 'aria-label': 'Cancel generation', onclick: cancelSpeech }, 'Cancel')),
    h('progress', { 'aria-label': 'Speech generation progress', max: 1, value: 0 }),
    h('div', { class: 'small mut speechDetail' }));
}
function updateSpeech() {
  const job = localSpeech || pendingSpeech;
  for (const box of document.querySelectorAll('.speechStatus')) {
    box.hidden = !job;
    if (!job) continue;
    const label = box.querySelector('[role=status]');
    const stage = cancellingSpeech ? 'Cancelling…' : job.stage;
    if (label.textContent !== stage) label.textContent = stage;
    box.querySelector('.tnum').textContent = Math.max(0, Math.floor((Date.now() - job.started) / 1000)) + 's';
    const cancel = box.querySelector('button');
    cancel.hidden = !job.id && !pendingSpeech?.controller;
    cancel.disabled = !!cancellingSpeech;
    const bar = box.querySelector('progress');
    bar.max = job.max || 1;
    bar.value = job.value || 0;
    const details = [];
    if (job.max) details.push(Math.floor(job.value) + ' of ' + job.max + ' steps complete');
    if (job.frames) details.push((job.frames / 12.5).toFixed(2) + 's of audio');
    const detail = details.join(' · ');
    bar.setAttribute('aria-valuetext', detail || stage);
    box.querySelector('.speechDetail').textContent = detail;
  }
  for (const btn of document.querySelectorAll('.speechAction')) {
    if (job && !btn.disabled) { btn.disabled = true; btn.dataset.speechLocked = '1'; }
    if (!job && btn.dataset.speechLocked) { btn.disabled = false; delete btn.dataset.speechLocked; }
  }
  if (job && !speechTimer) speechTimer = setInterval(updateSpeech, 1000);
  if (!job) { clearInterval(speechTimer); speechTimer = null; }
}
async function speechRequest(stage, run, controller) {
  if (pendingSpeech || localSpeech) throw new Error('Speech is already being generated.');
  pendingSpeech = { stage, controller, started: Date.now() };
  previewPlayer.pause();
  updateSpeech();
  try { return await run(); }
  finally { pendingSpeech = null; updateSpeech(); }
}
function speechAct(action, data) {
  return speechRequest(action === 'savesound' ? 'Saving sound' : 'Preparing speech', () => act(action, data));
}
async function playPreview(text) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error('Preview timed out.')), 165000);
  const blob = await speechRequest('Preparing preview', async () => {
    const r = await api('/tts/preview', { method: 'POST', signal: controller.signal, body: { text, ...speechOptions() } });
    const audio = await r.blob();
    if (!audio.size) throw new Error('No audio received. Try another voice.');
    return audio;
  }, controller).finally(() => clearTimeout(timeout));
  controller.signal.throwIfAborted();
  previewPlayer.pause();
  if (previewURL) URL.revokeObjectURL(previewURL);
  previewPlayer.src = previewURL = URL.createObjectURL(blob);
  previewPlayer.hidden = false;
  if (previewPlayer.setSinkId && previewPlayer.sinkId !== A.outId) {
    try { await previewPlayer.setSinkId(A.outId); }
    catch { toast('Selected output unavailable. Check your audio settings.', true); }
  }
  if (!previewPlayer.isConnected) return;
  try { await previewPlayer.play(); }
  catch (e) {
    if (e.name === 'NotAllowedError') toast('Preview ready. Press Play in the audio player.');
    else if (e.name !== 'AbortError') throw e;
  }
}
function loadSpeechSettings(account) {
  const scope = account.id + '.' + account.created;
  const { engine = 'edge', localVoice = 'aiden', lang = 'auto', voice = '', rate = 0 } = LS.get('tts.' + scope, {});
  TTSS = { scope, engine, localVoice, lang, voice, rate, text: '' };
}
function speechOptions() {
  return ['qwen', 'remote'].includes(TTSS.engine) ? { engine: TTSS.engine, voice: TTSS.localVoice, lang: TTSS.localVoice === 'noesis-fil' ? 'fil' : 'en' }
    : { engine: 'edge', lang: TTSS.lang, voice: TTSS.voice, rate: TTSS.rate };
}
function edgeVoiceLabel(voice) {
  const name = voice.split('-').pop().replace(/(Multilingual)?Neural$/, '');
  if (voice.startsWith('fil-PH-')) return name + ' · Tagalog / Taglish';
  if (voice.startsWith('en-PH-')) return name + ' · Philippine English';
  if (voice.endsWith('MultilingualNeural')) return name + ' · Try Taglish';
  return name + ' · ' + voice.slice(0, 5);
}
function toolHeading(title, ...actions) {
  return h('div', { class: 'row toolHeading' }, h('h2', { class: 'grow' }, title), ...actions);
}
function toolOptions(key, label, hint, ...controls) {
  return h('details', { class: 'toolOptions', open: SUB[key], ontoggle: e => { SUB[key] = e.currentTarget.open; } },
    h('summary', {}, ic(key === 'voiceOptions' ? 'wave' : 'tune', 'sm'), h('span', {}, label), h('span', { class: 'grow ell small mut' }, hint)),
    h('div', { class: 'col' }, controls));
}
function ttsPanel() {
  const remote = TTSS.engine === 'remote';
  const qwen = remote || TTSS.engine === 'qwen';
  const presets = VOICES?.[TTSS.engine] || [];
  const fil = qwen && TTSS.localVoice === 'noesis-fil';
  const hasFilipino = presets.includes('noesis-fil');
  const limit = fil ? VOICES?.noesisLimit || 50 : qwen ? VOICES?.qwenLimit || 100 : 500;
  if (!VOICES) api('/tts/voices').then((v) => { VOICES = v; if (S.tab === 'tts') renderSide(); }).catch(() => {});
  const save = () => {
    const { scope, engine, localVoice, lang, voice, rate } = TTSS;
    LS.set('tts.' + scope, { engine, localVoice, lang, voice, rate });
  };
  const phrasesKey = 'phr.' + TTSS.scope;
  const cnt = h('span', { class: 'small mut' }, `${TTSS.text.length}/${limit}`);
  const ta = h('textarea', { maxlength: limit, placeholder: fil ? 'Kumusta ka? Tara, join ka na!' : qwen ? 'Type a short English phrase…' : 'Type in English, Tagalog, or Taglish…', 'aria-label': 'Text to speak', id: 'ttsin', value: TTSS.text, oninput: (e) => { TTSS.text = e.target.value; cnt.textContent = `${TTSS.text.length}/${limit}`; }, onkeydown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) speak(); } });
  const list = TTSS.lang === 'auto' ? [] : (VOICES?.[TTSS.lang] ?? []);
  const vs = qwen ? h('select', { 'aria-label': 'Voice', onchange: (e) => { TTSS.localVoice = e.target.value; save(); renderSide(); } },
    fil && !hasFilipino ? h('option', { selected: true, disabled: true }, 'NOESIS · Unavailable') : null,
    presets.map((v) => h('option', { value: v, selected: v === TTSS.localVoice }, v === 'noesis-fil' ? 'NOESIS · Tagalog / Taglish (beta)' : v.replaceAll('_', ' ').replace(/\b\w/g, c => c.toUpperCase()) + ' · English only')))
    : h('select', { 'aria-label': 'Voice', disabled: TTSS.lang === 'auto', onchange: (e) => { TTSS.voice = e.target.value; save(); renderSide(); } }, h('option', { value: '' }, TTSS.lang === 'auto' ? 'Auto voice' : list.length ? 'Default · ' + edgeVoiceLabel(list[0]) : 'Default voice'), list.map((v) => h('option', { value: v, selected: v === TTSS.voice }, edgeVoiceLabel(v))));
  const rl = h('span', { class: 'small mut' }, `${TTSS.rate > 0 ? '+' : ''}${TTSS.rate}%`);
  const ctl = can('tts');
  const speak = (text = ta.value) => { text = text.trim(); if (!text) return toast('Type something first', true); speechAct('tts', { text, ...speechOptions() }).then(() => toast('Queued')).catch(errT); };
  const preview = () => {
    const text = ta.value.trim();
    if (!text) return toast('Type something first', true);
    playPreview(text).catch(errT);
  };
  const PH = LS.get(phrasesKey, []);
  const phrases = () => {
    ARR = null; const wrap = h('div', { class: 'col' });
    const draw = () => {
      if (DRAG) return; const bar = layBar('tts', 'new', PH.length, draw), L = sorted('tts', 'new', PH, phKey, (t) => t), box = h('div', { class: 'list' });
      if (ARR === 'tts') { box.append(...L.map((t) => h('div', { class: 'li arr', 'data-k': phKey(t), tabindex: 0, 'aria-label': `Move ${t}` }, handle(), h('span', { class: 'grow ell' }, t)))); return wrap.replaceChildren(bar, arrangeable(box, 'tts', draw)); }
      box.replaceChildren(...(L.length ? L.map((t) => h('div', { class: 'li' }, h('button', { class: 'grow ell btn ghost sm speechAction', title: 'Speak in room', disabled: !ctl || !S.room?.channelId, onclick: () => speak(t) }, ic('play', 'sm'), h('span', { class: 'ell' }, t)),
      can('sound') ? ib('music', 'Add to soundboard', () => saveTTS(t), 'ghost speechAction') : null, ib('x', 'Remove phrase', () => { PH.splice(PH.indexOf(t), 1); LS.set(phrasesKey, PH); draw(); renderSide(); }, 'ghost'))) : [h('div', { class: 'small mut' }, 'No saved phrases.')])); wrap.replaceChildren(speechStatus(), bar, box); updateSpeech();
    };
    draw(); modal('Saved phrases', wrap); updateSpeech();
  };
  const engineName = remote ? 'Remote Qwen' : qwen ? 'Local Qwen' : 'Edge';
  return [
    toolHeading('Text to speech', PH.length ? h('button', { class: 'btn sm', onclick: phrases }, ic('list', 'sm'), `Saved phrases (${PH.length})`) : null),
    h('div', { class: 'col speechComposer' }, ta,
      h('div', { class: 'row small mut' }, cnt, h('span', { class: 'grow' }), S.room?.channelId ? 'Ctrl+Enter to speak' : 'Join a voice channel to speak'),
      h('div', { class: 'row' }, h('button', { class: 'btn speechAction', title: 'Only you hear the preview', onclick: preview }, ic('play', 'sm'), 'Preview'),
        h('button', { class: 'btn pri grow speechAction', disabled: !ctl || !S.room?.channelId, title: !S.room?.channelId ? 'Join a voice channel first' : null, onclick: () => speak() }, ic('wave', 'sm'), 'Speak in room')),
      speechStatus(), previewPlayer,
      h('div', { class: 'row saveActions' },
        h('button', { class: 'btn sm ghost speechAction', title: 'Save phrase', 'aria-label': 'Save phrase', onclick: () => { const t = ta.value.trim(); if (t && !PH.includes(t)) { PH.unshift(t); LS.set(phrasesKey, PH.slice(0, 20)); renderSide(); } } }, ic('plus', 'sm'), 'Save phrase'),
        can('sound') ? h('button', { class: 'btn sm ghost speechAction', title: 'Save this text as a soundboard sound', onclick: () => saveTTS(ta.value) }, ic('music', 'sm'), 'Add to soundboard') : null)),
    toolOptions('voiceOptions', 'Voice settings', engineName + ' · ' + vs.selectedOptions[0]?.textContent,
      h('label', { class: 'f' }, 'Speech engine', h('select', { onchange: (e) => { TTSS.engine = e.target.value; save(); renderSide(); } },
        h('option', { value: 'edge', selected: !qwen }, 'Microsoft Edge'),
        h('option', { value: 'qwen', selected: TTSS.engine === 'qwen', disabled: !VOICES?.qwen?.length }, VOICES?.qwen?.length ? 'Qwen3-TTS · Local' : 'Qwen3-TTS · Local unavailable'),
        h('option', { value: 'remote', selected: remote, disabled: !VOICES?.remote?.length }, VOICES?.remote?.length ? 'Qwen3-TTS · Remote PC' : 'Remote PC · Pair in Admin'))),
      remote ? h('div', { class: 'small mut' }, presets.length ? 'Your text goes to the paired PC. Keep its Qwen server open.' : 'Pair the PC in Admin → Remote Qwen or choose another engine.') :
      qwen ? h('div', { class: 'small mut' }, VOICES?.qwen?.length ? 'New phrases can take 30 seconds or more. Preview once for faster playback.' : 'Local speech is unavailable. Check VL_QWEN_DIR or select Edge.') :
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Language' }, [['auto', 'Auto'], ['en', 'English'], ['tl', 'Tagalog'], ['taglish', 'Taglish']].map(([k, l]) => h('button', { class: TTSS.lang === k ? 'on' : '', 'aria-pressed': String(TTSS.lang === k), onclick: () => { TTSS.lang = k; TTSS.voice = ''; save(); renderSide(); } }, l))),
      h('label', { class: 'f' }, 'Voice', vs),
      qwen ? h('div', { class: 'small mut' }, hasFilipino
        ? fil ? 'Experimental Filipino voice. Keep clips under 6 seconds. Taglish pronunciation varies.' : 'For Tagalog or Taglish, choose NOESIS in the voice list.'
        : fil ? 'NOESIS is unavailable. Choose another voice.' : 'For Tagalog or Taglish, switch to Microsoft Edge and choose Blessica or Angelo.') :
        TTSS.lang !== 'en' ? h('div', { class: 'small mut' }, 'Try Blessica or Angelo for Tagalog and Taglish. Preview mixed phrases to check pronunciation.') : null,
      qwen ? null : h('label', { class: 'f' }, h('span', { class: 'row' }, 'Speed', h('span', { class: 'grow' }), rl), h('input', { type: 'range', min: -50, max: 50, step: 5, value: TTSS.rate, oninput: (e) => { TTSS.rate = +e.target.value; rl.textContent = `${TTSS.rate > 0 ? '+' : ''}${TTSS.rate}%`; save(); } })),
      h('div', { id: 'mvol', class: 'col' })),
    h('div', { id: 'queue' }),
  ];
}
let MT = null;
// Live graph of the music level (1 = full, 0.25 = turned down); samples 10x/s, drawn only while visible
let ARTEL = null; // reuse the cover image so it does not blink on every update
const ART = (yt) => (ARTEL?.dataset.yt === yt ? ARTEL : (ARTEL = h('img', { class: 'thumb big', 'data-yt': yt, src: `https://i.ytimg.com/vi/${yt}/mqdefault.jpg`, alt: '', referrerpolicy: 'no-referrer' })));
const DUCK = { g: 1, why: '', pts: new Array(100).fill(1), cv: null };
function duckGraph(M) {
  if (!DUCK.cv) {
    DUCK.cv = h('canvas', { class: 'duckcv', width: 300, height: 44, title: 'Music level: dips when someone talks or a TTS/sound plays' });
    setInterval(() => { DUCK.pts.push(DUCK.g); DUCK.pts.shift(); const c = DUCK.cv; if (!c.isConnected) return;
      const x = c.getContext('2d'), W = c.width, H = c.height, st = getComputedStyle(c), acc = st.getPropertyValue('--acc') || '#5865f2';
      x.clearRect(0, 0, W, H); x.strokeStyle = 'rgba(128,128,128,.3)'; x.setLineDash([3, 3]); x.beginPath(); x.moveTo(0, H - 0.25 * (H - 6) - 3); x.lineTo(W, H - 0.25 * (H - 6) - 3); x.stroke(); x.setLineDash([]);
      x.beginPath(); DUCK.pts.forEach((v, i) => { const px = i * W / 99, py = H - v * (H - 6) - 3; i ? x.lineTo(px, py) : x.moveTo(px, py); });
      x.strokeStyle = acc.trim(); x.lineWidth = 2; x.stroke(); x.lineTo(W, H); x.lineTo(0, H); x.globalAlpha = 0.15; x.fillStyle = acc.trim(); x.fill(); x.globalAlpha = 1;
      const l = document.getElementById('ducklbl'); const s = `Level ${Math.round(DUCK.g * 100)}%` + (DUCK.why ? ` · ${DUCK.why === 'voice' ? 'someone talking' : DUCK.why === 'mic' ? 'web mic' : 'TTS / sound'}` : ''); if (l && l.textContent !== s) l.textContent = l.title = s;
    }, 100);
  }
  const on = M?.duckTalk !== false;
  return h('div', { class: 'duckbox' }, h('div', { class: 'row' }, h('div', { id: 'ducklbl', class: 'small mut grow ell' }, 'Music level'),
    h('label', { class: 'small', title: 'Lower the music while someone in the voice channel talks (TTS and sounds always lower it)' },
      h('input', { type: 'checkbox', checked: on, onchange: (e) => api(`/bots/${S.botId}/settings`, { method: 'PUT', body: { duckTalk: e.target.checked } }).then(() => { M.duckTalk = e.target.checked; toast('Saved'); }).catch((er) => { e.target.checked = !e.target.checked; errT(er); }) }), ' Lower when people talk')), DUCK.cv);
}
function musicPlayer(M) {
  clearInterval(MT); if (!M) return null;
  const mc = (d, x = {}) => act('music', { do: d, ...x }).catch(errT), mm = (d) => `${Math.floor(d / 60)}:${String(Math.floor(d % 60)).padStart(2, '0')}`;
  const t0 = Date.now(), cur = h('span', { class: 'small mut tnum' }), tot = h('span', { class: 'small mut tnum' }, M.dur ? mm(M.dur) : 'live');
  let drag = false;
  const bar = h('input', { type: 'range', min: 0, max: M.dur || 1, step: 1, value: 0, class: 'grow seek', 'aria-label': 'Seek', disabled: !M.dur,
    oninput: () => { drag = true; cur.textContent = mm(bar.value); }, onchange: () => { drag = false; mc('seek', { v: +bar.value }); } });
  const tick = () => { if (drag) return; const p = Math.min(M.pos + (M.paused ? 0 : (Date.now() - t0) / 1000), M.dur || 1e9); bar.value = p; bar.style.setProperty('--p', (M.dur ? p / M.dur * 100 : 0) + '%'); cur.textContent = mm(p); };
  tick(); MT = setInterval(() => { if (!bar.isConnected) return clearInterval(MT); tick(); }, 500);
  const vol = h('input', { type: 'range', min: 0, max: 150, class: 'grow', value: Math.round(M.vol * 100), 'aria-label': 'Music volume', oninput: (e) => { vl.textContent = e.target.value + '%'; }, onchange: (e) => mc('vol', { v: e.target.value / 100 }) });
  const vl = h('span', { class: 'small mut tnum' }, Math.round(M.vol * 100) + '%');
  const rp = { off: ['', 'Repeat: off'], all: ['', 'Repeat: all'], one: ['1', 'Repeat: this song'] }[M.repeat || 'off'];
  return h('div', { class: 'player' },
    h('div', { class: 'row' }, M.yt ? ART(M.yt) : ic('head'),
      h('div', { class: 'grow' }, h('div', { class: 'small mut' }, M.paused ? 'Paused' : 'Now playing'), h('b', { class: 'ell', title: M.label, style: 'display:block' }, M.label))),
    h('div', { class: 'row' }, cur, bar, tot),
    h('div', { class: 'row ctrls' },
      ib('shuffle', 'Shuffle queue', () => mc('shuffle'), 'ghost'),
      ib('skip', 'Previous', () => mc('prev'), 'ghost flip'),
      ib('back10', 'Back 10 seconds', () => mc('jump', { v: -10 }), 'ghost', !M.dur),
      h('button', { class: 'btn icon pri', title: M.paused ? 'Resume' : 'Pause', 'aria-label': M.paused ? 'Resume' : 'Pause', onclick: () => mc('pause') }, ic(M.paused ? 'play' : 'pause')),
      ib('forward10', 'Forward 10 seconds', () => mc('jump', { v: 10 }), 'ghost', !M.dur),
      ib('skip', 'Next', () => mc('next'), 'ghost'),
      h('button', { class: 'btn icon sm ghost rep' + (M.repeat !== 'off' ? ' on' : ''), title: rp[1], 'aria-label': rp[1], onclick: () => mc('repeat') }, ic('repeat', 'sm'), rp[0] ? h('sup', {}, rp[0]) : null)),
    h('div', { class: 'row musicLevel' }, ic(M.vol ? 'vol' : 'vol-x'), vol, vl),
    h('div', { class: 'row musicActions' }, h('button', { class: 'btn sm ghost danger', 'aria-label': 'Stop music', title: 'Stop music and clear the queue', onclick: () => act('stopmusic').catch(errT) }, ic('stop', 'sm'), 'Stop'),
      M.yt ? h('button', { class: 'btn sm ghost', title: 'Pause in Discord and keep listening only in your browser', onclick: () => { const p = Math.floor(+bar.value); if (!M.paused) mc('pause'); preview('yt:' + M.yt, null, `/api/music/preview/${M.yt}?ss=${p}`, { id: M.yt, title: M.label, dur: M.dur, off: p }); } }, ic('head', 'sm'), 'Listen privately') : null));
}
const SUB = {};
function seg(k, opts) {
  if (!opts.some((o) => o[0] === SUB[k])) SUB[k] = opts[0][0];
  return h('div', { class: 'seg', role: 'tablist' }, opts.map(([v, l]) => h('button', { role: 'tab', 'aria-selected': String(SUB[k] === v), class: SUB[k] === v ? 'on' : '', onclick: () => { SUB[k] = v; renderQueue(); } }, l)));
}
let YTBOX = null, YTDRAW = null, YMODE = 'songs';
function plRow(x, off) {
  const go = (add) => act('ytpl', { list: x.pl, add }).then((r) => toast(`${r.name}: ${r.count} songs ${add ? 'added to queue' : 'playing'}`)).catch(errT);
  return h('div', { class: 'li yt' }, x.thumb ? h('img', { class: 'thumb', src: x.thumb, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : h('div', { class: 'thumb art' }, ic('list')),
    h('div', { class: 'grow' }, h('div', { class: 'ell', title: x.title }, x.title), h('div', { class: 'small mut ell' }, h('span', { class: 'badge' }, 'Playlist'), ' ', x.channel || '')),
    ib('play', 'Play whole playlist in Discord', () => go(false), '', off), ib('plus', 'Add whole playlist to Discord queue', () => go(true), '', off));
}
// Adds a sound; if the name is taken, asks for another one and tries again. Resolves to the name used, or null if cancelled.
async function addNamed(name, fn) {
  for (;;) { try { await fn(name); return name; } catch (e) { if (!/already exists/.test(e.message)) throw e; name = prompt(`${e.message} Type another name:`, name); if (name == null) return null; } }
}
function saveTTS(t) { t = String(t || '').trim(); if (!t) return toast('Type something first', true); const name = prompt('Sound name', t.slice(0, 32)); if (name == null) return;
  addNamed(name, (name) => speechAct('savesound', { board: curBoard(), text: t, ...speechOptions(), name })).then((n) => { if (n != null) { toast('Added to soundboard'); loadSounds(); } }).catch(errT); }
let DS = null;
let DSK = null; // request in flight, so re-renders while loading do not fire duplicates
async function loadDS() { const id = S.botId, g = S.guildId, k = `${id}/${g}`; if (!g) { DS = { err: 'Bot is not in a server yet.' }; return; } if (DSK === k) return; DSK = k; let d; try { d = await api(`/bots/${id}/dsounds?g=${g}`); } catch (e) { d = { err: e.message }; } finally { if (DSK === k) DSK = null; } if (id !== S.botId || g !== S.guildId) return; DS = d; if (S.tab === 'sounds') renderSide(); }
// Refresh the Discord sound lists in the background, keeping the old ones on screen until the new ones arrive
function refreshDS() { if (!S.botId || !S.guildId) return; const id = S.botId, g = S.guildId, u = `/bots/${id}/topsounds?g=${g}`; loadDS(); Promise.all([api(u), api(u + '&order=recent')]).then(([a, b]) => { if (id !== S.botId || g !== S.guildId) return; TOP = a; REC = b; if (S.tab === 'sounds') renderSide(); }).catch(() => {}); }
// Opens in its own window; sounds go to the board that is open behind it.
function importWin() {
  const add = (url, name, btn) => { if (btn) btn.disabled = true; return addNamed(name, (name) => api(`/bots/${S.botId}/sounds/import`, { method: 'POST', body: { url, name, board: curBoard() } })).then((n) => { if (n != null) { toast(`Added "${n || 'sound'}" to soundboard`); loadSounds(); } }).catch(errT).finally(() => { if (btn) btn.disabled = false; }); };
  const res = h('div', { class: 'col' }); let tmr, seq = 0, src = 'mi';
  const go = async () => { const qq = qin.value.trim(), n = ++seq; if (qq.length < 2) return res.replaceChildren(); res.replaceChildren(h('div', { class: 'small mut' }, 'Searching…'));
    try { const r = await api(`/sfx/search?src=${src}&q=` + encodeURIComponent(qq)); if (n !== seq) return;
      res.replaceChildren(...(r.length ? r.map((x) => h('div', { class: 'li' }, ic('music', 'sm'), h('div', { class: 'grow' }, h('div', { class: 'ell', title: x.name }, x.name), h('div', { class: 'small mut ell' }, x.dur ? `${x.dur.toFixed(1)}s · ${x.license} · by ${x.user}` : 'MyInstants')),
        ib('head', 'Preview (only you hear it)', (e) => { e.currentTarget.dataset.name = x.name; preview(src + ':' + x.id, e.currentTarget, x.url); }, 'ghost'),
        ib('plus', 'Add to soundboard', (e) => add(x.url, x.name.slice(0, 32), e.currentTarget)))) : [h('div', { class: 'small mut' }, 'No results.')])); }
    catch (e) { if (n === seq) res.replaceChildren(h('div', { class: 'small mut' }, e.message)); } };
  const qin = h('input', { type: 'search', placeholder: 'Search MyInstants', 'aria-label': 'Search sounds', oninput: () => { clearTimeout(tmr); tmr = setTimeout(go, 600); } });
  const url = h('input', { type: 'text', placeholder: 'https://… direct link to an mp3/ogg/wav', 'aria-label': 'Audio link' }), nm = h('input', { type: 'text', placeholder: 'Name (optional)', maxlength: 32, 'aria-label': 'Sound name' });
  const note = h('div', { class: 'small mut' });
  const fs = h('div', { class: 'col' }, qin, note, res);
  const ln = h('div', { class: 'col' }, url, nm, h('button', { class: 'btn pri', onclick: (e) => { if (!url.value.trim()) return toast('Paste a link first', true); add(url.value.trim(), nm.value.trim(), e.currentTarget).then(() => { url.value = ''; nm.value = ''; }); } }, ic('download', 'sm'), 'Add from link'),
    h('div', { class: 'small mut' }, 'Works with direct audio links (for example a MyInstants .mp3 link). Max 3 MB. Only add sounds you are allowed to use.'));
  const NOTES = { mi: 'Meme sounds and sound effects uploaded by MyInstants users. Copyright varies: use them for fun, not for anything commercial.', fs: 'Free sounds under Creative Commons. CC BY sounds need credit to the author if you share them.' };
  const setSrc = (v) => { if (v !== 'ln') { src = v; qin.placeholder = v === 'mi' ? 'Search MyInstants' : 'Search Freesound.org'; note.textContent = NOTES[v]; res.replaceChildren(); seq++; if (qin.value.trim()) go(); } body.replaceChildren(v === 'ln' ? ln : fs); };
  const body = h('div', {}, fs); note.textContent = NOTES.mi;
  const tabs = h('div', { class: 'seg', role: 'tablist', 'aria-label': 'Source' }, [['mi', 'MyInstants'], ['fs', 'Freesound'], ['ln', 'From link']].map(([v, l], i) => h('button', { class: i ? '' : 'on', onclick: (e) => { [...tabs.children].forEach((b) => b.classList.toggle('on', b === e.currentTarget)); setSrc(v); } }, l)));
  const b = S.boards.find((x) => x.id === curBoard());
  modal('Find sounds online', h('div', { class: 'col' }, h('div', { class: 'small mut' }, 'Adds to: ', h('b', {}, b ? `${b.emoji || ''} ${b.name}` : 'All (no board open)')), tabs, body));
}
let DSQ = '', SEDIT = false, SSEL = null, SSHOW = []; // SSEL: ids picked in select mode
const selDraw = () => { const el = $('#side'), y = el?.scrollTop; renderSide(); if (el) el.scrollTop = y; };
async function copySoundsModal() {
  const ids = [...SSEL].filter((id) => S.sounds.some((x) => x.id === id)), from = S.botId; if (!ids.length) return toast('Select at least one sound', true);
  let bots; try { bots = (await api('/bots')).filter((b) => b.id !== from && b.canSound); } catch (e) { return errT(e); }
  if (!bots.length) return toast('You have no other bot with the Soundboard right', true);
  const to = new Set(bots.length === 1 ? [bots[0].id] : []), keep = h('input', { type: 'checkbox', checked: true });
  const go = h('button', { class: 'btn pri', onclick: async () => {
    if (!to.size) return toast('Pick at least one bot', true); go.disabled = true;
    try {
      const r = await api(`/bots/${from}/sounds/copy`, { method: 'POST', body: { ids, to: [...to], boards: keep.checked } }); close(); if (S.botId === from) { SSEL = null; selDraw(); }
      for (const x of r) toast(`${x.bot}: ${x.added} copied` + (x.skipped ? `, ${x.skipped} already there` : '') + (x.failed ? `, ${x.failed} failed (${x.error})` : ''), !!x.failed);
    } catch (e) { errT(e); go.disabled = false; }
  } }, 'Copy');
  const close = modal(`Copy ${ids.length} sound${ids.length > 1 ? 's' : ''} to`, h('div', { class: 'col' }, bots.map((b) => h('label', { class: 'switch' }, b.name, h('input', { type: 'checkbox', checked: to.has(b.id), onchange: (e) => (e.target.checked ? to.add(b.id) : to.delete(b.id)) }))),
    h('label', { class: 'switch sec' }, h('span', {}, 'Keep boards', h('div', { class: 'small mut' }, 'Creates boards with the same name if missing.')), keep)), [go]);
}
// ---- custom boards ----
const BCOL = ['', '#7b6cff', '#3b9dff', '#36d399', '#f5b84a', '#ff8a4c', '#ff5d6c', '#f472b6'];
const BCOL_L = ['No color', 'Purple', 'Blue', 'Green', 'Yellow', 'Orange', 'Red', 'Pink'];
const curBoard = () => (S.boards.some((b) => 'b' + b.id === SUB.ds) ? +SUB.ds.slice(1) : null);
// Name + emoji + color form, shared by boards and sounds.
function lookForm(x, extra, onSave, onDel, onClose) {
  let color = x.color || '';
  const name = h('input', { type: 'text', maxlength: 32, value: x.name || '', placeholder: 'Name' }), emoji = h('input', { type: 'text', maxlength: 32, value: x.emoji || '', placeholder: '🎵', class: 'emoin' });
  const cols = h('div', { class: 'bcols', role: 'group', 'aria-label': 'Color' }, BCOL.map((c, i) => h('button', { type: 'button', class: c === color ? 'on' : '', style: c ? `background:${c}` : null, title: BCOL_L[i], 'aria-label': BCOL_L[i], onclick: (e) => { color = c; [...cols.children].forEach((b) => b.classList.toggle('on', b === e.currentTarget)); } })));
  const save = async () => {
    if (submit.disabled) return;
    if (!name.value.trim()) return toast('Enter a name', true);
    submit.disabled = true;
    try { await onSave({ name: name.value, emoji: emoji.value, color }); close(); }
    catch (e) { errT(e); submit.disabled = false; }
  };
  const submit = h('button', { class: 'btn pri', onclick: save }, 'Save');
  name.addEventListener('keydown', (e) => e.key === 'Enter' && save());
  const close = modal(x.id ? `Edit ${x.name}` : 'New board', h('div', { class: 'col' }, h('div', { class: 'row' }, h('label', { class: 'f grow' }, 'Name', name), h('label', { class: 'f' }, 'Emoji', emoji)), cols, extra),
    [onDel ? h('button', { class: 'btn danger', onclick: () => { close(); onDel(); } }, ic('trash', 'sm'), 'Delete') : null, submit], onClose);
  name.focus();
}
function editBoard(b) {
  const base = `/bots/${S.botId}/boards`;
  lookForm(b || {}, null, async (v) => { const r = await api(b ? `${base}/${b.id}` : base, { method: b ? 'PATCH' : 'POST', body: v }); await loadSounds(); if (!b) { SUB.ds = 'b' + r.id; renderSide(); } });
}
function boardMenu(el, b) {
  const base = `/bots/${S.botId}/boards/${b.id}`, i = S.boards.indexOf(b), mv = (move) => api(base, { method: 'PATCH', body: { move } }).then(loadSounds).catch(errT);
  pop(el, [{ icon: 'tune', label: 'Name, emoji and color', fn: () => editBoard(b) }, i > 0 ? { icon: 'move', label: 'Move left', fn: () => mv(-1) } : null, i < S.boards.length - 1 ? { icon: 'move', label: 'Move right', fn: () => mv(1) } : null, '-',
    { icon: 'trash', label: 'Delete board', danger: true, fn: async () => { if (await confirmBox(`Delete board "${b.name}"? Its sounds stay in All.`, 'Delete')) api(base, { method: 'DELETE' }).then(loadSounds).catch(errT); } }]);
}
// Shared by the multitrack clip editor and single-file sound editor.
// The caller owns playback and persistence. All tracks share one selection and clock.
function audioTimeline({ total, edit, at, playing, play, stop, seek, change, min = 0.001, precise = false }) {
  const waves = [], clock = h('span', { class: 'mut small' });
  const pb = h('button', { class: 'btn pri', onclick: async () => {
    try { if (playing()) stop(); else await play(); } catch (e) { errT(e); }
  } });
  function btn() { pb.replaceChildren(ic(playing() ? 'pause' : 'play', 'sm'), playing() ? 'Pause' : 'Play'); }
  function head() {
    const now = Math.min(total, at());
    const time = (s) => precise ? s.toFixed(3) + 's' : dur(s);
    clock.textContent = time(now) + ' / ' + time(total) + ' · selection ' + (edit.end - edit.start).toFixed(precise ? 3 : 1) + 's';
    for (const wave of waves) wave.line.style.left = now / total * 100 + '%';
  }
  const inputs = {}, gap = Math.min(total, min);
  const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
  const round = v => +v.toFixed(3);
  const limits = key => key === 'start' ? [0, round(edit.end - gap)] : [round(edit.start + gap), total];
  function update(key, value, anchor) {
    if (anchor === undefined) {
      edit[key] = clamp(round(value), ...limits(key));
    } else {
      edit.start = clamp(round(Math.min(anchor, value)), 0, round(total - gap));
      edit.end = clamp(round(Math.max(anchor, value)), round(edit.start + gap), total);
    }
    for (const [k, input] of Object.entries(inputs)) {
      if (input.valueAsNumber !== edit[k]) input.value = edit[k];
    }
    change(key); redraw(); head();
  }
  function handle(key) {
    return h('span', { class: 'trimGrip ' + key, role: 'slider', tabIndex: 0, 'data-edge': key,
      'aria-label': 'Trim ' + key, title: 'Drag to trim ' + key,
      onkeydown(e) {
        const [low, high] = limits(key), step = e.shiftKey ? 1 : precise ? 0.001 : 0.05;
        const next = { ArrowLeft: edit[key] - step, ArrowDown: edit[key] - step,
          ArrowRight: edit[key] + step, ArrowUp: edit[key] + step, Home: low, End: high };
        if (!Object.hasOwn(next, e.key)) return;
        e.preventDefault(); e.stopPropagation(); update(key, next[e.key]);
      } });
  }
  // Capture on the stationary waveform. Keep the grab offset so the edge never jumps.
  function bindDrag(el) {
    let drag;
    el.onpointerdown = e => {
      if (drag || !e.isPrimary || e.button !== 0) return;
      const rect = el.getBoundingClientRect(), key = e.target.dataset.edge;
      const anchor = key ? edit[key] : (e.clientX - rect.left) / rect.width * total;
      drag = { id: e.pointerId, key, anchor, x: e.clientX, scale: total / rect.width, moved: false };
      el.setPointerCapture(e.pointerId);
    };
    el.onpointermove = e => {
      if (e.pointerId !== drag?.id) return;
      const dx = e.clientX - drag.x;
      if (!drag.moved && Math.abs(dx) < 3) return;
      if (!drag.moved && playing()) stop();
      drag.moved = true;
      const value = drag.anchor + dx * drag.scale;
      if (drag.key) update(drag.key, value);
      else update('start', value, drag.anchor);
    };
    el.onpointerup = e => {
      if (e.pointerId !== drag?.id) return;
      el.onpointermove(e);
      if (!drag.key && !drag.moved) seek(drag.anchor);
      drag = null;
    };
    el.onlostpointercapture = el.onpointercancel = e => { if (drag?.id === e.pointerId) drag = null; };
  }
  function track(peaks, muted = () => false) {
    const cv = h('canvas', { width: 600, height: 44 }), line = h('i', {});
    const grips = [handle('start'), handle('end')];
    const selection = h('div', { class: 'trimWindow' }, grips);
    const el = h('div', { class: 'cwav', title: 'Click to seek or drag to select' }, cv, selection, line);
    bindDrag(el);
    const draw = () => {
      selection.style.left = edit.start / total * 100 + '%';
      selection.style.right = (total - edit.end) / total * 100 + '%';
      for (const grip of grips) {
        const key = grip.dataset.edge, [low, high] = limits(key);
        grip.setAttribute('aria-valuemin', low);
        grip.setAttribute('aria-valuemax', high);
        grip.setAttribute('aria-valuenow', edit[key]);
        grip.setAttribute('aria-valuetext', edit[key] + ' seconds');
      }
      const g = cv.getContext('2d'), pk = peaks(), off = muted();
      g.clearRect(0, 0, 600, 44);
      pk?.forEach((v, i) => {
        const s = i / pk.length * total, y = Math.max(1, Math.min(42, v * 0.6));
        g.fillStyle = off || s < edit.start || s >= edit.end ? '#3a4252' : '#7b6cff';
        g.fillRect(i, 22 - y / 2, 1, y);
      });
    };
    waves.push({ line, draw });
    draw();
    return { el, draw };
  }
  const redraw = () => waves.forEach(w => w.draw());
  function field(key, label) {
    const input = inputs[key] = h('input', { type: 'number', min: 0, max: total, step: 0.001,
      value: edit[key], required: true, 'aria-label': label + ' seconds' });
    input.oninput = () => {
      const v = input.valueAsNumber, [low, high] = limits(key);
      if (input.validity.valid && v >= low && v <= high) update(key, v);
    };
    return h('label', {}, label, input, 's');
  }
  const controls = precise ? h('div', { class: 'trimTimes' }, field('start', 'Start'), field('end', 'End')) : null;
  btn();
  return { transport: h('div', { class: 'row' }, pb, clock), controls, track, redraw, head, btn, pb,
    valid: () => Object.entries(inputs).every(([key, input]) => input.validity.valid && input.valueAsNumber === edit[key]) };
}

function soundPeaks(buf) {
  const peaks = new Float32Array(600);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const samples = buf.getChannelData(c);
    for (let i = 0; i < peaks.length; i++) {
      const end = Math.floor((i + 1) * samples.length / peaks.length);
      let peak = 0;
      for (let j = Math.floor(i * samples.length / peaks.length); j < end; j++) peak = Math.max(peak, Math.abs(samples[j]));
      peaks[i] = Math.max(peaks[i], peak * 70);
    }
  }
  return peaks;
}

// Decode only when requested. Unchanged selections keep the original bytes.
function soundTrim(file, sound) {
  let source, read = () => undefined;
  let stop = () => {};
  const open = h('button', { class: 'btn sm', onclick: async () => {
    open.disabled = true;
    try {
      let buf;
      if (file) {
        await audio.ensure();
        buf = await audio.ctx.decodeAudioData(await file.arrayBuffer());
      } else buf = await sndBuf(sndUrl(sound));
      if (!el.isConnected) return;
      const total = Math.ceil(buf.duration * 1000) / 1000, edit = { start: 0, end: total };
      const peaks = soundPeaks(buf), status = h('small', { class: 'mut grow', role: 'status' });
      let pos = 0, origin = 0, frame;
      const at = () => source ? Math.min(edit.end, audio.ctx.currentTime - origin) : pos;
      stop = () => {
        pos = at(); cancelAnimationFrame(frame);
        if (source) { source.onended = null; source.stop(); source = null; }
        timeline.btn(); timeline.head();
      };
      function tick() { timeline.head(); if (source) frame = requestAnimationFrame(tick); }
      function play() {
        if (pos < edit.start || pos >= edit.end) pos = edit.start;
        audio.ctx.resume().catch(errT);
        const node = audio.ctx.createBufferSource();
        node.buffer = buf; node.connect(audio.ctx.destination);
        node.onended = () => { if (source === node) { source = null; pos = edit.start; stop(); } };
        node.start(0, pos, edit.end - pos);
        source = node; origin = audio.ctx.currentTime - pos;
        timeline.btn(); tick();
      }
      function seek(s) {
        const resume = !!source;
        stop(); pos = Math.min(edit.end, Math.max(edit.start, s));
        if (resume) play(); else timeline.head();
      }
      const timeline = audioTimeline({ total, edit, at, playing: () => !!source, play, stop, seek, precise: true,
        change(key) {
          seek(key === 'start' || at() >= edit.end ? edit.start : at());
          status.textContent = edit.end > edit.start + 120 && (edit.start || edit.end !== total) ? 'Select up to 120 seconds.' : 'Only you hear this preview.';
        } });
      read = () => {
        const { start, end } = edit;
        if (!timeline.valid()) throw new Error('Enter valid times within the sound.');
        if (start === 0 && end === total) return;
        if (end > start + 120) throw new Error('Select up to 120 seconds.');
        return { start, end, v: sound?.v };
      };
      status.textContent = 'Only you hear this preview.';
      el.closest('.card').classList.add('wide');
      el.replaceChildren(timeline.transport, h('div', { class: 'ctrk' }, timeline.track(() => peaks).el, timeline.controls),
        h('div', { class: 'row' }, status, h('button', { class: 'btn sm', onclick: () => {
          stop(); stop = () => {}; read = () => undefined; el.replaceChildren(open); el.closest('.card').classList.remove('wide');
        } }, 'Reset')),
        sound ? h('small', { class: 'mut' }, 'Saving a trim permanently replaces this sound on every board.') : null);
      timeline.head();
    } catch { toast('This browser could not decode the audio for trimming.', true); }
    finally { open.disabled = false; }
  } }, 'Trim audio');
  const el = h('div', { class: 'col' }, open);
  return { el, stop: () => stop(), read: () => read() };
}
function uploadSound(file) {
  if (file.size > 3 * 1024 * 1024) return toast('Pick an audio file up to 3 MB.', true);
  const board = curBoard(), url = '/bots/' + S.botId + '/sounds', trim = soundTrim(file);
  const name = h('input', { type: 'text', maxlength: 32, value: file.name.replace(/\.[^.]+$/, '').slice(0, 32) });
  const save = h('button', { class: 'btn pri', onclick: async () => {
    save.disabled = true;
    try {
      const fd = new FormData(), cut = trim.read();
      fd.append('file', file); fd.append('name', name.value);
      if (board) fd.append('board', board);
      if (cut) { fd.append('start', cut.start); fd.append('end', cut.end); }
      await api(url, { method: 'POST', form: fd });
      close(); toast('Sound added'); loadSounds();
    } catch (e) { errT(e); save.disabled = false; }
  } }, 'Add sound');
  const close = modal('Add sound', h('div', { class: 'col' }, h('label', { class: 'f' }, 'Name', name), trim.el), [save], trim.stop);
}
function editSound(x) {
  const trim = soundTrim(null, x);
  const on = new Set(x.boards), base = `/bots/${S.botId}/sounds/${x.id}`, hk = hkField(x);
  lookForm(x, h('div', { class: 'col' }, trim.el, hk.el, S.boards.length ? h('div', { class: 'col bpick' }, h('b', {}, 'Show on boards'), S.boards.map((b) => h('label', { class: 'switch' }, `${b.emoji || ''} ${b.name}`, h('input', { type: 'checkbox', checked: on.has(b.id), onchange: (e) => (e.target.checked ? on.add(b.id) : on.delete(b.id)) })))) : null),
    async (v) => { await api(base, { method: 'PATCH', body: { ...v, boards: [...on], trim: trim.read() } }); hk.commit(); await loadSounds(); }, () => delSound(x), trim.stop);
}
async function delSound(x) { if (await confirmBox(`Delete sound "${x.name}" from every board?`, 'Delete')) api(`/bots/${S.botId}/sounds/${x.id}`, { method: 'DELETE' }).then(() => { TOP = null; REC = null; loadSounds(); }).catch(errT); }
const favSound = (x) => api(`/bots/${S.botId}/sounds/${x.id}/fav`, { method: 'PUT', body: { on: !x.fav } }).then(loadSounds).catch(errT);
let TOP = null, REC = null, MON = [], CHX = 0;
// Optional: also play the sound in this browser at the same moment, so you hear it with no Discord delay.
// The URL changes when a sound's file is replaced (?v=), so an updated sound is never served from an old copy.
const sndUrl = (x) => `/api/bots/${S.botId}/sounds/${x.id}/file${x.v ? '?v=' + x.v : ''}`;
// Decoded sounds kept in memory for this page only (last 60 used), so "Also play in my browser" starts at once. Warmed on hover.
const BUF = new Map();
function sndBuf(url) {
  let p = BUF.get(url); if (p) { BUF.delete(url); BUF.set(url, p); return p; }
  p = audio.ensure().then(() => fetch(url, { credentials: 'same-origin' })).then((r) => { if (!r.ok) throw new Error('fetch'); return r.arrayBuffer(); }).then((b) => audio.ctx.decodeAudioData(b));
  p.catch(() => BUF.delete(url)); BUF.set(url, p); while (BUF.size > 60) BUF.delete(BUF.keys().next().value); return p;
}
const own = (url) => url.startsWith('/'); // the page may only fetch its own server; Discord's CDN plays through an <audio> element
const warm = (url) => { if (LS.get('monitor', false) && audio.ctx && own(url)) sndBuf(url).catch(() => {}); };
let monitorGeneration = 0;
function monitor(url, name) {
  const generation = monitorGeneration;
  if (!LS.get('monitor', false)) return; const vol = Math.min(1, (S.queue.vols?.master ?? 1) * (S.queue.vols?.sfx ?? 1));
  if (!own(url)) { const el = new Audio(url), m = { src: { stop: () => el.pause() }, name }; el.volume = vol; MON.push(m); el.onended = () => { MON = MON.filter((x) => x !== m); }; el.play().catch(() => {}); return; }
  sndBuf(url).then((buf) => { if (generation !== monitorGeneration) return; const src = audio.ctx.createBufferSource(), g = audio.ctx.createGain(); g.gain.value = Math.min(1.5, (S.queue.vols?.master ?? 1) * (S.queue.vols?.sfx ?? 1));
    src.buffer = buf; src.connect(g).connect(audio.ctx.destination); const m = { src, name }; MON.push(m); src.onended = () => { MON = MON.filter((x) => x !== m); }; src.start(); }).catch(() => {});
}
function monitorStop() {
  monitorGeneration++;
  waitingMonitors.clear();
  for (const m of MON) { try { m.src.stop(); } catch {} }
  MON = [];
}
function stopSounds() {
  monitorStop();
  if (PV && !PV.yt) preview(PV.id, PV.b);
  act('stop').catch(errT);
}
const soundModes = { queue: 'Play in order', overlap: 'Overlap sounds', replace: 'Replace current sound' };
function soundMode() {
  const multi = LS.get('multi', null);
  return LS.get('soundMode', multi == null ? 'queue' : multi ? 'overlap' : 'replace');
}
const waitingMonitors = new Map();
function playCustom(x) {
  const mode = soundMode(), generation = monitorGeneration;
  act('sound', { id: x.id, multi: mode === 'overlap', sequential: mode === 'queue' }).then(result => {
    if (!LS.get('monitor', false) || generation !== monitorGeneration) return;
    // Older servers acknowledge playback without a queue ID and play immediately.
    if (!result?.id) return monitor(sndUrl(x), x.name);
    waitingMonitors.set(result.id, x);
    syncMonitors();
  }).catch(errT);
}
function syncMonitors() {
  const fx = S.queue.fx;
  for (const [id, x] of waitingMonitors) {
    if (fx?.pending?.some(item => item.id === id)) continue;
    waitingMonitors.delete(id);
    if (fx?.list?.some(item => item.id === id)) monitor(sndUrl(x), x.name);
  }
}
// Discord handles native playback itself. Estimate the end from the audio metadata.
const nativeSounds = new Map();
function nativeIndicator(key, url) {
  const audio = new Audio(), start = performance.now();
  const clear = () => {
    if (nativeSounds.get(key) !== audio) return;
    nativeSounds.delete(key);
    drawSoundActivity();
  };
  nativeSounds.set(key, audio);
  drawSoundActivity();
  audio.preload = 'metadata';
  audio.onloadedmetadata = () => {
    if (Number.isFinite(audio.duration)) setTimeout(clear, audio.duration * 1000 - (performance.now() - start));
  };
  audio.src = url;
  setTimeout(clear, 5500);
}
function drawSoundActivity() {
  if (S.tab !== 'sounds') return;
  const fx = S.queue.fx, pending = fx?.pending || [];
  const active = (fx?.list || []).filter(x => !x.paused);
  const keys = new Set([...active.map(x => x.soundKey), ...nativeSounds.keys()]);
  const counts = new Map();
  for (const { soundKey } of pending) counts.set(soundKey, (counts.get(soundKey) || 0) + 1);
  for (const card of document.querySelectorAll('.dscard[data-sound]')) {
    const key = card.dataset.sound, n = counts.get(key), playing = keys.has(key);
    card.classList.toggle('playing', playing);
    const status = [playing && 'Playing', n && n + ' pending'].filter(Boolean).join(' · ');
    $('.dsplay', card).setAttribute('aria-description', status);
    $('.soundPending', card).textContent = n ? '+' + n : '';
  }
  const totals = new Map([['all', pending.length]]);
  if (pending.length) for (const x of S.sounds) {
    const n = counts.get(String(x.id));
    if (!n) continue;
    const boards = x.boards.map(id => 'b' + id);
    if (x.fav) boards.push('fav');
    for (const id of boards) totals.set(id, (totals.get(id) || 0) + n);
  }
  for (const badge of document.querySelectorAll('[data-pending]')) {
    const n = totals.get(badge.dataset.pending) || 0;
    const label = n ? n + ' pending' : '';
    if (badge.dataset.count === String(n)) continue;
    badge.dataset.count = String(n);
    badge.title = label;
    badge.setAttribute('aria-label', label);
    badge.replaceChildren(n ? [ic('clock', 'sm'), String(n)] : []);
  }
}
function sndCard({ key, name, emo, title, off, locked, play, pv, del, badge, color, fav, onFav, edit, sel, hk, rm, url }) {
  return h('div', { class: 'dscard' + (locked ? ' locked' : '') + (off ? ' off' : '') + (edit ? ' edit' : '') + (sel ? ' sel' : ''), title, 'data-sound': key, 'data-audio': url, style: color ? `--c:${color}` : null, onpointerenter: url && !off ? () => warm(url) : null, onfocusin: url && !off ? () => warm(url) : null },
    h('button', { class: 'dsplay', disabled: off, 'aria-pressed': sel == null ? null : String(sel), 'aria-label': sel != null ? `Select ${name}` : edit ? `Edit ${name}` : `Play ${name} in Discord`, onclick: (e) => { const c = e.currentTarget.parentNode; c.classList.add('hit'); setTimeout(() => c.classList.remove('hit'), 400); play(); } }, emo, h('span', { class: 'dsname ell' }, name)),
    h('span', { class: 'soundPending', title: 'Pending plays' }),
    pv ? ib('head', `Preview ${name} (only you hear it)`, (e) => { e.currentTarget.dataset.name = name; pv(e.currentTarget); }, 'ghost dspv' + (PV?.id === key ? ' on' : '')) : null,
    del ? ib('trash', `Delete ${name}`, del, 'ghost dsdel') : onFav ? ib('star', fav ? `Remove ${name} from favorites` : `Add ${name} to favorites`, onFav, 'ghost dsdel dsfav' + (fav ? ' on' : '')) : null, locked ? h('span', { class: 'dslock' }, ic('lock', 'sm')) : null, rm ? ib('x', `Remove ${name} from recent`, rm, 'ghost dsdel dsrm') : null, badge || hk ? h('span', { class: 'dsbadge' }, [hk && hkName(hk), badge].filter(Boolean).join(' · ')) : null);
}
async function clearRecent(what, fn) { if (await confirmBox(`Clear all recent ${what} in this server? This is for everyone who uses this bot.`, 'Clear all')) fn().then(() => toast('Recent cleared')).catch(errT); }
function dsPanel() {
  const ctl = can('sound'), inV = !!S.room?.channelId, dsOk = DS && !DS.err && !DS.blocked;
  if (!DS) loadDS(); if (!TOP) api(`/bots/${S.botId}/topsounds?g=${S.guildId}`).then((l) => { TOP = l; if (S.tab === 'sounds') renderSide(); }).catch(() => { TOP = []; });
  const dEmo = (x) => x.emojiId ? h('img', { class: 'dsemo', decoding: 'sync', src: `https://cdn.discordapp.com/emojis/${x.emojiId}.webp?size=64`, alt: '' }) : (x.emoji ? h('span', { class: 'dsemo' }, x.emoji) : h('span', { class: 'dsemo' }, ic('vol')));
  const cEmo = (x) => h('span', { class: 'dsemo' }, x.emoji || ic('music'));
  const why = (dis) => !ctl ? "You don't have sound permission." : !inV ? 'Join a voice channel first' : dis;
  const refresh = () => setTimeout(() => { const u = `/bots/${S.botId}/topsounds?g=${S.guildId}`, id = S.botId; Promise.all([api(u), api(u + '&order=recent')]).then(([a, b]) => { if (id !== S.botId) return; TOP = a; REC = b; if (S.tab === 'sounds' && ['recent', 'top'].includes(SUB[SUB.snd !== 'dc' ? 'ds' : 'dc'])) renderSide(); }).catch(() => {}); }, 400);
  const forget = (id) => act('forget', { k: SUB.snd !== 'dc' ? 'custom' : 'discord', id }).then(() => { REC = (REC || []).filter((x) => !kind(x) || (id != null && String(x.id) !== String(id))); if (S.tab === 'sounds') renderSide(); });
  const rmOf = (x, badge) => (badge === 'recent' && ctl ? () => forget(x.id).catch(errT) : null);
  const custom = (y, badge) => { const x = S.sounds.find((z) => z.id === +y.id) || { ...y, boards: [] }, edit = SEDIT && ctl && mine, pick = SSEL && ctl && mine;
    if (pick) { const on = SSEL.has(x.id); return sndCard({ key: x.id, name: x.name, emo: cEmo(x), color: x.color, badge: on ? '✓' : badge, sel: on, title: `Select "${x.name}"`, play: () => { on ? SSEL.delete(x.id) : SSEL.add(x.id); selDraw(); }, pv: (b) => preview(x.id, b) }); }
    return sndCard({ key: x.id, name: x.name, emo: cEmo(x), color: x.color, badge, edit, fav: x.fav, off: !edit && (!ctl || !inV), title: edit ? `Edit "${x.name}"` : why(null) || `Play "${x.name}" in Discord`,
      play: edit ? () => editSound(x) : () => { playCustom(x); refresh(); }, pv: (b) => preview(x.id, b), hk: hkOf(x.id), rm: rmOf(x, badge), url: sndUrl(x),
      del: edit ? () => delSound(x) : null, onFav: () => favSound(x) }); };
  const viaBot = LS.get('dsbot', true);
  const disc = (x, badge) => { const alt = !!(x.locked || DS?.blocked), off = !ctl || !inV || (alt && !viaBot); /* alt: Discord's soundboard can't play it, so the bot plays the file like a custom sound */ return sndCard({ key: 'ds:' + x.id, name: x.name, emo: dEmo(x), badge, rm: rmOf(x, badge), locked: alt, off, url: `https://cdn.discordapp.com/soundboard-sounds/${x.id}`, title: why(alt && !viaBot ? x.locked || DS.blocked : null) || `Play "${x.name}" in Discord${alt ? ' (through the bot, like a custom sound)' : ''}`,
    play: () => { monitor(`https://cdn.discordapp.com/soundboard-sounds/${x.id}`, x.name); act('dsound', { multi: LS.get('multi', true), id: x.id, src: x.src, name: x.name, emoji: x.emoji, emojiId: x.emojiId, native: !alt }).then(() => { if (!alt) nativeIndicator('ds:' + x.id, `https://cdn.discordapp.com/soundboard-sounds/${x.id}`); }).catch(errT); refresh(); }, pv: (b) => preview('ds:' + x.id, b, `https://cdn.discordapp.com/soundboard-sounds/${x.id}`) }); };
  if (!REC) api(`/bots/${S.botId}/topsounds?order=recent&g=${S.guildId}`).then((l) => { REC = l; if (S.tab === 'sounds') renderSide(); }).catch(() => { REC = []; });
  const cust = SUB.snd !== 'dc', kind = (x) => (x.kind === 'custom') === cust, used2 = [['top', 'Most used'], ['recent', 'Recent']];
  const tabs = cust ? used2 : [['guild', `This server${DS?.guild ? ` (${DS.guild.length})` : ''}`], ['def', `Discord defaults${DS?.defaults ? ` (${DS.defaults.length})` : ''}`], ...used2];
  const chips = !cust ? [] : [['fav', '★', 'Favorites', S.sounds.filter((x) => x.fav).length], ['all', '', 'All', S.sounds.length], ...S.boards.map((b) => ['b' + b.id, b.emoji, b.name, S.sounds.filter((x) => x.boards.includes(b.id)).length, b.color])];
  const key = cust ? 'ds' : 'dc', sub = SUB[key] = [...tabs, ...chips].some((t) => t[0] === SUB[key]) ? SUB[key] : cust ? 'all' : 'guild', mine = chips.some((c) => c[0] === sub), board = S.boards.find((b) => 'b' + b.id === sub);
  const f = (x) => !DSQ || x.name.toLowerCase().includes(DSQ.toLowerCase());
  const view = mine ? sub : sub === 'guild' ? 'g' + S.guildId : sub === 'def' ? 'def' : null, sdef = mine ? 'az' : 'def', dsl = sub === 'guild' ? DS?.guild : DS?.defaults;
  const bar = view && (mine || dsl) ? layBar(view, sdef, mine ? S.sounds.filter((x) => sub === 'all' || (board ? x.boards.includes(board.id) : x.fav)).length : dsl.length, renderSide) : null, arr = !!bar && ARR === view;
  const arrCard = (x, emo) => h('div', { class: 'dscard arr', 'data-k': sndKey(x), style: x.color ? `--c:${x.color}` : null }, h('button', { class: 'dsplay', 'aria-label': `Move ${x.name}` }, emo, h('span', { class: 'dsname ell' }, x.name)), handle());
  let items, empty;
  if (sub === 'top') { items = (TOP || []).filter(kind).filter(f).map((x, i) => { const b = `#${i + 1} · ${x.n}×`; if (x.kind === 'custom') return custom(x, b); const live = DS?.guild?.concat(DS.defaults || []).find((y) => y.id === x.id); return disc({ ...x, ...(live || {}) }, b); }); empty = TOP ? 'Nothing played yet. Your most used sounds will show here.' : 'Loading…'; }
  else if (sub === 'recent') { items = (REC || []).filter(kind).filter(f).map((x) => { if (x.kind === 'custom') return custom(x, 'recent'); const live = DS?.guild?.concat(DS.defaults || []).find((y) => y.id === x.id); return disc({ ...x, ...(live || {}) }, 'recent'); }); empty = REC ? 'Nothing played yet.' : 'Loading…'; }
  else if (mine) { // searching looks through every board
    const vis = sorted(view, sdef, S.sounds.filter((x) => (DSQ ? f(x) : sub === 'all' || (board ? x.boards.includes(board.id) : x.fav)))); SSHOW = vis.map((x) => x.id);
    items = vis.map((x) => arr ? arrCard(x, cEmo(x)) : custom(x, DSQ ? S.boards.filter((b) => x.boards.includes(b.id)).map((b) => b.name).join(', ') : ''));
    empty = sub === 'fav' ? 'No favorites yet. Use the star on a sound. Only you see your favorites.' : board && S.sounds.length ? 'This board is empty. Use Add sound, or open All, press Edit and pick this board on a sound.' : 'No custom sounds yet. Use Add sound.'; }
  else if (!DS) { items = Array.from({ length: 6 }, () => h('div', { class: 'dscard skel' })); }
  else if (DS.err) { items = []; empty = DS.err; }
  else { items = sorted(view, sdef, dsl.filter(f)).map((x) => arr ? arrCard(x, dEmo(x)) : disc(x)); empty = sub === 'guild' ? 'This server has no custom sounds yet.' : 'No default sounds.'; }
  const grid = h('div', { class: 'dsgrid' }, items.length ? items : h('div', { class: 'small mut' }, DSQ ? 'No sounds match.' : empty));
  if (arr) arrangeable(grid, view, renderSide);
  const locked = DS?.guild?.filter(x => x.locked).length || 0;
  const available = (DS?.guild?.length || 0) - locked;
  const go = (v) => { ARR = null; SUB[key] = v; if (v === 'top') TOP = null; if (v === 'recent') REC = null; renderSide(); };
  const boardOptions = toolOptions('boardOptions', 'Playback settings', cust && ctl ? soundModes[soundMode()] : '',
    cust && ctl ? h('label', { class: 'f' }, 'When I play another sound',
      h('select', { onchange: e => { LS.set('soundMode', e.target.value); renderSide(); } },
        Object.entries(soundModes).map(([value, label]) => h('option', { value, selected: value === soundMode() }, label)))) : null,
    h('div', { id: 'mvol', class: 'col' }),
    h('label', { class: 'row small', title: 'Plays the sound in your browser at the same time as in Discord, so you hear it instantly. Mute or deafen yourself in Discord to avoid hearing it twice.' },
      h('input', { type: 'checkbox', checked: !!LS.get('monitor', false), onchange: (e) => { LS.set('monitor', e.target.checked); if (!e.target.checked) monitorStop(); } }), h('span', { class: 'grow' }, 'Also play in my browser (hear it instantly)')),
    !cust && DS?.guild ? h('div', { class: 'small mut' },
      `Server sounds · ${available} available · ${locked} locked · ${DS.slots} slots`) : null,
    !cust && ctl ? h('label', { class: 'row small', title: 'On: a new sound plays over the ones already playing (limit is in the bot settings). Off: it replaces them.' }, h('input', { type: 'checkbox', checked: LS.get('multi', true), onchange: (e) => LS.set('multi', e.target.checked) }), h('span', { class: 'grow' }, 'Play sounds at the same time')) : null,
    !cust && ctl ? h('label', { class: 'row small', title: "When Discord's soundboard can't play a sound, the bot plays the file itself. Off keeps those sounds locked." }, h('input', { type: 'checkbox', checked: viaBot, onchange: (e) => { LS.set('dsbot', e.target.checked); renderSide(); } }), h('span', { class: 'grow' }, 'Play locked sounds as custom sounds')) : null,
    cust && ctl ? h('div', { class: 'row small' }, h('label', { class: 'row grow', title: 'Set a key in Edit. Works only while this page is focused.' }, h('input', { type: 'checkbox', checked: LS.get('hkon', true), onchange: (e) => LS.set('hkon', e.target.checked) }), 'Sound hotkeys'), h('button', { class: 'btn sm', onclick: entranceModal }, 'Entrance sounds')) : null);
  return h('div', { class: 'col boardBody' },
    boardOptions,
    h('input', { type: 'search', placeholder: mine ? 'Search all boards' : cust ? 'Filter sounds' : 'Search Discord sounds', 'aria-label': 'Filter sounds', value: DSQ, disabled: arr, oninput: (e) => { DSQ = e.target.value; $('.dsgrid')?.replaceWith(dsPanel().querySelector('.dsgrid')); drawSoundActivity(); } }),
    h('div', { class: 'bchips', onscroll: (e) => { CHX = e.currentTarget.scrollLeft; } }, chips.map(([v, e, l, n, c]) => h('button', { class: 'bchip' + (sub === v ? ' on' : ''), 'aria-pressed': String(sub === v), style: c ? `--c:${c}` : null, onclick: () => go(v) }, e ? h('span', {}, e) : null, l, h('span', { class: 'mut' }, String(n)), h('span', { class: 'pendingCount', role: sub === v ? 'status' : null, 'data-pending': v }))),
      tabs.map(([v, l]) => h('button', { class: 'bchip' + (sub === v ? ' on' : ''), 'aria-pressed': String(sub === v), onclick: () => go(v) }, l)),
      ctl && cust ? h('button', { class: 'bchip', title: 'New board', 'aria-label': 'New board', onclick: () => editBoard() }, ic('plus', 'sm')) : null),
    h('div', { class: 'row boardTitle' },
      mine && ctl && !arr && S.sounds.length ? h('button', { class: 'btn sm' + (SSEL ? ' pri' : ''), 'aria-pressed': String(!!SSEL), onclick: () => { SSEL = SSEL ? null : new Set(); SEDIT = false; renderSide(); } }, SSEL ? 'Cancel' : 'Select') : null,
      mine && ctl && !arr && !SSEL && S.sounds.length ? h('button', { class: 'btn sm' + (SEDIT ? ' pri' : ''), 'aria-pressed': String(SEDIT), onclick: () => { SEDIT = !SEDIT; renderSide(); } }, SEDIT ? 'Done' : 'Edit') : null,
      board && ctl ? ib('more', 'Board options', (e) => boardMenu(e.currentTarget, board), 'ghost') : null,
      sub === 'recent' && ctl && (REC || []).some(kind) ? h('button', { class: 'btn sm ghost', onclick: () => clearRecent(cust ? 'sounds' : 'Discord sounds', () => forget()) }, 'Clear all') : null),
    bar,
    SSEL && mine && ctl ? h('div', { class: 'row selbar' }, h('button', { class: 'btn sm', onclick: () => { const all = SSHOW.every((id) => SSEL.has(id)); for (const id of SSHOW) all ? SSEL.delete(id) : SSEL.add(id); selDraw(); } }, 'Select all'), h('span', { class: 'grow small mut' }, `${SSEL.size} selected`),
      h('button', { class: 'btn sm pri', disabled: !SSEL.size, onclick: copySoundsModal }, ic('copy', 'sm'), 'Copy to bot')) : null,
    (sub === 'guild' || sub === 'def') && DS?.blocked ? h('div', { class: 'dsnote' }, ic('lock', 'sm'), h('span', {}, DS.blocked + (inV && viaBot ? ' Sounds play through the bot like custom sounds instead.' : ''))) : null,
    grid);
}
const COLS = Object.assign({ chw: 250, sdw: 360 }, LS.get('cols', {}));
function grip(k, dir) {
  const g = h('div', { class: 'grip grip-' + k, role: 'separator', title: 'Drag to resize · double-click to reset', ondblclick: () => { COLS[k] = k === 'chw' ? 250 : 360; apply(); },
    onpointerdown: (e) => { e.preventDefault(); g.setPointerCapture(e.pointerId); const x0 = e.clientX, w0 = COLS[k];
      g.onpointermove = (m) => { COLS[k] = Math.max(k === 'sdw' ? 320 : 180, Math.min(window.innerWidth * 0.45, w0 + dir * (m.clientX - x0))); apply(); };
      g.onpointerup = () => { g.onpointermove = null; LS.set('cols', COLS); }; } });
  const apply = () => { const b = $('#body'); if (b) { b.style.setProperty('--chw', COLS.chw + 'px'); b.style.setProperty('--sdw', COLS.sdw + 'px'); } };
  setTimeout(apply); return g;
}
function ib(icon, label, fn, cls = '', disabled = false) { return h('button', { class: 'btn icon sm ' + cls, title: label, 'aria-label': label, disabled, onclick: fn }, ic(icon, 'sm')); }
let PV = null;
// Local preview: plays only in this browser, never in Discord.
function preview(id, btn, url, yt) {
  if (PV) { PV.a.pause(); PV.b?.classList.remove('on'); const same = PV.id === id; PV = null; pvBar(); if (same) return; }
  const a = new Audio(url || sndUrl(S.sounds.find((z) => z.id === id) || { id })); PV = { a, id, b: btn, name: yt?.title || btn?.dataset.name || '', yt }; btn?.classList.add('on'); pvBar();
  const end = () => { if (PV?.a === a) { btn?.classList.remove('on'); PV = null; pvBar(); } }; a.onended = end; a.onerror = () => { end(); toast('Cannot preview this', true); }; a.play().catch(end);
}
function pvBar() {
  let b = $('#pvbar'); if (!PV) return b?.remove();
  const el = h('div', { id: 'pvbar', class: 'pvbar', role: 'status' }, ic('head', 'sm'), h('span', { class: 'ell grow' }, h('b', {}, 'Previewing (only you hear this): '), PV.name), PV.yt && can('sound') ? h('button', { class: 'btn sm pri', disabled: !S.room?.channelId, title: 'Continue this song in Discord from here', onclick: () => { const y = PV.yt, t = (y.off || 0) + PV.a.currentTime; preview(PV.id, PV.b); act('yt', { id: y.id, title: y.title, dur: y.dur, ss: t }).then(() => toast('Now broadcasting in Discord')).catch(errT); } }, ic('vol', 'sm'), 'Broadcast') : null,
    ib('stop', 'Stop preview', () => preview(PV.id, PV.b), 'ghost'));
  b ? b.replaceWith(el) : document.body.append(el);
}
function ytBox() {
  if (YTBOX) return YTBOX;
  const ctl = can('sound'), yres = h('div', { class: 'col' }); let seq = 0, tmr;
  const mm = (d) => d ? `${Math.floor(d / 60)}:${String(Math.floor(d % 60)).padStart(2, '0')}` : '';
  const ys = async () => { const qq = yin.value.trim(), n = ++seq; if (qq.length < 2) return yres.replaceChildren();
    const off0 = !ctl || !S.room?.channelId;
    if (/^https:\/\/open\.spotify\.com\//.test(qq)) { last = null; const go = (add) => act('spotify', { url: qq, add }).then((r) => toast(`${r.name}: ${r.count} song${r.count > 1 ? 's' : ''} ${add ? 'added to queue' : 'playing'}`)).catch(errT);
      return yres.replaceChildren(h('div', { class: 'li' }, h('span', { class: 'dsemo' }, ic('music')), h('div', { class: 'grow' }, h('b', {}, 'Spotify link'), h('div', { class: 'small mut' }, 'Track, album or playlist. Songs play from their YouTube match.')),
        ib('play', 'Play in Discord', () => go(false), '', off0), ib('plus', 'Add to Discord queue', () => go(true), '', off0))); }
    const pl = qq.match(/[?&]list=([\w-]{12,64})/); if (pl) { last = null; return yres.replaceChildren(plRow({ pl: pl[1], title: 'YouTube playlist link', channel: 'Plays up to 100 songs' }, off0)); }
    if (YMODE === 'pl') { last = null; try { const r = await api('/music/search?type=pl&q=' + encodeURIComponent(qq)); if (n !== seq) return; yres.replaceChildren(...(r.length ? r.map((x) => plRow(x, off0)) : [h('div', { class: 'small mut' }, 'No playlists found.')])); } catch (x) { if (n === seq) { yres.replaceChildren(); errT(x); } } return; }
    const yl = qq.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/))([\w-]{11})/); if (yl) { last = [{ id: yl[1], title: 'YouTube video', channel: 'Link', dur: 0 }]; return draw(); } yres.replaceChildren(h('div', { class: 'small mut' }, 'Searching…'));
    try { const r = await api('/music/search?q=' + encodeURIComponent(qq)); if (n !== seq) return; last = r; draw(); } catch (x) { if (n === seq) { yres.replaceChildren(); errT(x); } } };
  let last = null;
  const draw = () => { if (!last) return; const r = last, off = !ctl || !S.room?.channelId, on = S.queue.music?.yt;
      yres.replaceChildren(...(r.length ? r.map((v) => h('div', { class: 'li yt' + (on === v.id ? ' live' : '') }, h('img', { class: 'thumb', src: `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }),
        h('div', { class: 'grow' }, h('div', { class: 'ell', title: v.title }, v.title), h('div', { class: 'small mut ell' }, on === v.id ? h('span', { class: 'badge ok' }, 'Playing in Discord') : null, ' ', [v.channel, mm(v.dur)].filter(Boolean).join(' · '))),
        ib('head', 'Preview (only you hear it)', (e) => { e.currentTarget.dataset.name = v.title; preview('yt:' + v.id, e.currentTarget, '/api/music/preview/' + v.id, { id: v.id, title: v.title, dur: v.dur, off: 0 }); }, 'ghost' + (PV?.id === 'yt:' + v.id ? ' on' : '')),
        ib('play', 'Play in Discord', () => { if (PV?.id === 'yt:' + v.id) preview(PV.id, PV.b); act('yt', { id: v.id, title: v.title, dur: v.dur }).then(() => toast('Playing in Discord')).catch(errT); }, '', off),
        ib('plus', 'Add to Discord queue', () => act('yt', { id: v.id, title: v.title, dur: v.dur, add: true }).then(() => toast('Added to queue')).catch(errT), '', off))) : [h('div', { class: 'small mut' }, 'No results.')])); };
  YTDRAW = draw;
  const yin = h('input', { type: 'search', placeholder: 'Search YouTube, or paste a YouTube / Spotify link', 'aria-label': 'Search YouTube or paste a link', class: 'grow', oninput: () => { clearTimeout(tmr); tmr = setTimeout(ys, 600); }, onkeydown: (e) => { if (e.key === 'Enter') { clearTimeout(tmr); ys(); } } });
  const mode = h('div', { class: 'seg' }, [['songs', 'Songs'], ['pl', 'Playlists']].map(([v, l]) => h('button', { class: YMODE === v ? 'on' : '', onclick: (e) => { YMODE = v; [...mode.children].forEach((b) => b.classList.toggle('on', b === e.currentTarget)); yin.placeholder = v === 'pl' ? 'Search YouTube playlists, or paste a playlist link' : 'Search YouTube, or paste a YouTube / Spotify link'; ys(); } }, l)));
  return (YTBOX = h('div', { class: 'col' }, mode, yin, yres));
}
function musicWin() { YTBOX = null; modal('Find music', ytBox()); }
function musicPanel() {
  return [
    toolHeading('Music', can('sound') ? h('button', { class: 'btn pri sm', onclick: musicWin }, ic('search', 'sm'), 'Find music') : null),
    h('div', { id: 'queue' }),
    toolOptions('musicOptions', 'Audio settings', '', h('div', { id: 'mvol' }), h('div', { id: 'duckSettings' })),
  ];
}
const VROW = {};
function volRowEl(k, label) {
  const R = (VROW[k] ||= (() => { const vl = h('span', { class: 'small mut tnum' }), inp = h('input', { type: 'range', min: 0, max: 150, class: 'grow', 'aria-label': label, oninput: (e) => { vl.textContent = e.target.value + '%'; }, onchange: (e) => act('vol', { k, v: e.target.value / 100 }).catch(errT) });
    return { inp, vl, el: h('div', { class: 'row' + (k === 'master' ? ' master' : '') }, ic('vol', 'sm'), h('span', { class: 'small vlab' }, label), inp, vl) }; })());
  const v = Math.round((S.queue.vols?.[k] ?? 1) * 100); if (document.activeElement !== R.inp) { R.inp.value = v; R.vl.textContent = v + '%'; }
  return R.el;
}
function renderQueue() {
  const mv = $('#mvol');
  if (!mv) return;
  const Q = S.queue, t = S.tab, M = Q.music;
  const rows = [volRowEl('master', 'Master volume')];
  if (t === 'sounds') { rows.push(volRowEl('sfx', 'Sound volume')); drawSoundActivity(); }
  if (t === 'tts') rows.push(volRowEl('tts', 'Speech volume'));
  if (mv.firstChild !== rows[0]) mv.replaceChildren(rows);
  const q = $('#queue');
  if (!q) return;
  const empty = (x) => h('div', { class: 'empty' }, x);
  const recent = (kind) => { const L = (Q.history || []).map((x, i) => [x, i]).filter(([x]) => x.kind === kind);
    const ok = can(kind === 'tts' ? 'tts' : 'sound');
    return L.length ? [ok ? h('div', { class: 'row' }, h('span', { class: 'small mut grow' }, `${L.length} item${L.length > 1 ? 's' : ''}`), h('button', { class: 'btn sm ghost', onclick: () => clearRecent(kind === 'tts' ? 'TTS' : 'music', () => act('forget', { k: kind })) }, 'Clear all')) : null, ...L.map(([x, i]) => h('div', { class: 'li' }, ic(x.kind === 'music' ? 'head' : x.kind === 'tts' ? 'wave' : 'music', 'sm'), h('span', { class: 'ell grow' }, x.label),
      ib('play', 'Replay', () => (x.tts ? speechAct : act)('replay', { i }).catch(errT), x.tts ? 'speechAction' : '', !S.room?.channelId),
      x.tts && S.tab === 'tts' ? ib('copy', 'Put text back in the box', () => { const ta = $('#ttsin'); if (!ta) return; ta.value = x.text || x.label; ta.dispatchEvent(new Event('input')); ta.focus(); }, 'ghost') : null,
      x.tts && can('sound') ? h('button', { class: 'btn sm ghost speechAction', title: 'Save to soundboard', onclick: () => { const name = prompt('Sound name', x.label.slice(0, 32)); if (name != null) addNamed(name, (name) => speechAct('savesound', { board: curBoard(), i, name })).then((n) => { if (n != null) { toast('Saved to soundboard'); loadSounds(); } }).catch(errT); } }, 'Save') : null,
      ok ? ib('x', 'Remove from recent', () => act('forget', { k: kind, i, label: x.label }).catch(errT), 'ghost') : null))].filter(Boolean) : [empty('Nothing played yet.')]; };
  if (t === 'music') {
    YTDRAW?.();
    $('#duckSettings').replaceChildren(M ? duckGraph(M) : null);
    const mc = (d, x = {}) => act('music', { do: d, ...x }).catch(errT);
    const up = M?.queue.length ? [h('div', { class: 'row' }, h('span', { class: 'grow' }), h('button', { class: 'btn sm ghost', onclick: () => mc('clear') }, ic('trash', 'sm'), 'Clear queue')),
      M.queue.map((x, i) => h('div', { class: 'li' }, h('span', { class: 'small mut' }, i + 1), h('span', { class: 'ell grow' }, x), ib('x', 'Remove', () => mc('remove', { i }), 'ghost')))] : M ? empty('No more songs in the queue.') : h('div', { class: 'empty musicEmpty' }, ic('music'), h('b', {}, 'Your queue is empty'),
      can('sound') ? 'Use Find music to search for songs or paste a YouTube or Spotify link.' : 'Songs will appear here when someone adds music.');
    const tab = seg('music', [['queue', `Up next${M?.queue.length ? ` (${M.queue.length})` : ''}`], ['recent', 'Recent']]);
    return q.replaceChildren(musicPlayer(M), tab, SUB.music === 'queue' ? up : h('div', { class: 'col' }, recent('music')));
  }
  const speech = Q.fx?.kind === 'tts' ? Q.fx : null;
  q.replaceChildren(speech ? h('div', { class: 'row speakingNow' }, ic('wave'),
    h('div', { class: 'grow' }, h('div', { class: 'small mut' }, speech.generating ? 'Generating speech…' : speech.paused ? 'Paused' : 'Speaking in room'),
      h('div', { class: 'ell' }, speech.label)),
    speech.generating ? null : ib(speech.paused ? 'play' : 'pause', speech.paused ? 'Resume speech' : 'Pause speech', () => act('fx', { do: 'pause' }).catch(errT)),
    ib('stop', 'Stop speech and sounds', stopSounds, 'danger')) : null,
    h('b', {}, 'Recent speech'), ...recent('tts'));
  updateSpeech();
}
async function loadSounds() { const id = S.botId; try { const [s, b] = await Promise.all([api(`/bots/${id}/sounds`), api(`/bots/${id}/boards`)]); if (id !== S.botId) return;
    const versions = new Map(s.map(x => [x.id, x.v]));
    for (const old of S.sounds) if (versions.get(old.id) !== old.v) {
      BUF.delete(sndUrl(old));
      if (PV?.id === old.id) preview(PV.id, PV.b);
    }
    S.sounds = s; S.boards = b; if (S.tab === 'sounds') renderSide(); else renderQueue(); } catch {} }
function soundsPanel() {
  const ctl = can('sound');
  const file = h('input', { type: 'file', accept: 'audio/*,video/mp4,video/webm', class: 'hide', onchange: async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (f) uploadSound(f);
  } });
  const cust = SUB.snd !== 'dc';
  const toolsOpen = !!SUB.boardTools, expanded = !!SUB.expandedBoard;
  const tools = h('button', { class: 'btn sm boardTools', 'aria-expanded': String(toolsOpen),
    title: 'Search, playback settings and editing', onclick: () => {
      SUB.boardTools = !toolsOpen;
      if (toolsOpen) { DSQ = ''; ARR = null; SEDIT = false; SSEL = null; }
      $('#side').scrollTop = 0;
      renderSide();
      $('.boardTools').focus({ preventScroll: true });
    } }, ic('tune', 'sm'), 'Tools');
  const expand = ib(expanded ? 'collapse' : 'expand', expanded ? 'Exit expanded view' : 'Expand soundboard', () => {
    SUB.expandedBoard = !expanded;
    renderSide();
    $('.boardExpand').focus({ preventScroll: true });
  }, 'boardExpand');
  expand.setAttribute('aria-pressed', String(expanded));
  return [
    h('div', { class: 'row toolHeading' },
      h('div', { class: 'seg', role: 'tablist', 'aria-label': 'Sound type' },
        [['mine', 'My soundboards'], ['dc', 'Discord sounds']].map(([v, label]) => {
          const active = (v === 'mine') === cust;
          return h('button', { role: 'tab', 'aria-selected': String(active), class: active ? 'on' : '', onclick: () => {
            if (active) return;
            ARR = null; SUB.snd = v; DSQ = ''; CHX = 0;
            $('#side').scrollTop = 0;
            renderSide();
            $('.toolHeading [aria-selected=true]').focus({ preventScroll: true });
            if (v === 'dc') refreshDS();
            else loadSounds();
          } }, label);
        })),
      cust && ctl ? h('button', { class: 'btn sm pri', title: 'Add sound', 'aria-label': 'Add sound', 'aria-haspopup': 'menu', onclick: (e) => pop(e.currentTarget, [{ icon: 'upload', label: 'Upload a file', fn: () => file.click() }, { icon: 'search', label: 'Find online', fn: importWin }, can('tts') ? { icon: 'wave', label: 'Make from TTS', fn: () => setTab('tts') } : null]) }, ic('plus', 'sm'), h('span', {}, 'Add sound')) : null,
      tools,
      ctl ? h('button', { class: 'btn sm danger', title: 'Stop all sounds and speech. Music keeps playing.', onclick: stopSounds }, ic('stop', 'sm'), 'Stop all') : null, expand),
    file,
    dsPanel(),
  ].filter(Boolean);
}
S.aud = { rows: [], source: '', q: '', more: false };
async function loadAudit(more) {
  if (S.role !== 'owner') return;
  try { const l = await act('audit', { source: S.aud.source, q: S.aud.q, before: more ? S.aud.rows.at(-1)?.id : undefined }); S.aud.rows = more ? S.aud.rows.concat(l) : l; S.aud.more = l.length === 100; if (S.tab === 'log') renderSide(); } catch (e) { errT(e); }
}
const SRC_B = { web: 'acc', discord: 'ok', api: 'warn', schedule: '', system: '' };
const fmtFull = (ts) => new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
function auditRow(r, showBot) {
  return h('div', { class: 'aud' }, h('div', { class: 'row small' }, h('time', { class: 'mut' }, fmtFull(r.ts)), h('span', { class: 'badge ' + SRC_B[r.source] }, r.source), showBot && r.botName ? h('span', { class: 'badge' }, r.botName) : null, h('span', { class: 'grow' })),
    h('div', {}, r.detail), r.device || r.ip ? h('div', { class: 'small mut ell' }, [r.actor, r.device, r.ip].filter(Boolean).join(' · ')) : null);
}
function auditFilters(onChange, base) {
  let t;
  return h('div', { class: 'col' }, h('div', { class: 'row' }, h('select', { 'aria-label': 'Source', onchange: (e) => onChange({ source: e.target.value }) }, [['', 'All sources'], ['web', 'Web'], ['discord', 'Discord'], ['api', 'API'], ['schedule', 'Schedule'], ['system', 'System']].map(([v, l]) => h('option', { value: v, selected: v === base.source }, l))),
    h('a', { class: 'btn icon', title: 'Export CSV', 'aria-label': 'Export CSV', download: '', href: `${base.url}${base.url.includes('?') ? '&' : '?'}format=csv&source=${base.source}&q=${encodeURIComponent(base.q)}` }, ic('download'))),
    h('input', { type: 'search', placeholder: 'Search actor or details', value: base.q, 'aria-label': 'Search audit log', oninput: (e) => { clearTimeout(t); t = setTimeout(() => onChange({ q: e.target.value.trim() }), 300); } }));
}
function logPanel() {
  if (S.role === 'owner') {
    if (!S.aud.loaded) { S.aud.loaded = true; loadAudit(); }
    return [h('b', {}, 'Audit log'), h('p', { class: 'small mut' }, 'Kept for 90 days. Includes web, Discord, API and schedule actions.'),
      auditFilters((o) => { Object.assign(S.aud, o); loadAudit(); }, { ...S.aud, url: `/api/bots/${S.botId}/audit` }),
      h('div', { class: 'list' }, S.aud.rows.length ? S.aud.rows.map((r) => auditRow(r)) : h('div', { class: 'empty' }, ic('list'), 'No entries.')),
      S.aud.more ? h('button', { class: 'btn sm', onclick: () => loadAudit(true) }, 'Load older') : null];
  }
  return S.logs.length ? h('div', { class: 'log' }, [...S.logs].reverse().map((e) => h('div', {}, h('time', {}, time(e.ts)), h('span', {}, e.text)))) : h('div', { class: 'empty' }, ic('list'), 'No activity yet.');
}
// ---------- clips: multitrack recording and editor ----------
S.clips = { on: false, rec: null, list: [] };
let CLIP_ED = null; // refreshes the open editor
const cp = (x = '') => `/bots/${S.botId}/clips${x}`;
const dur = (s) => { s = Math.max(0, s); const m = Math.floor(s / 60); return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
async function loadClips() { if (!can('record') || !S.guildId) return; try { S.clips = await api(cp(`?g=${S.guildId}`)); for (const id of TRO.keys()) { const c = S.clips.list.find((x) => x.id === id); if (c) await trLoad(id); else TRO.delete(id); } if (S.tab === 'clips') renderSide(); CLIP_ED?.(); } catch (e) { if (S.tab === 'clips') errT(e); } }
const clipPost = (p, body = {}) => api(cp(p), { method: 'POST', body: { g: S.guildId, ...body } });
function clipDownload(id, fmt) { toast('Preparing download…'); h('a', { href: '/api' + cp(`/${id}/export?fmt=${fmt}`), download: '' }).click(); }
function clipSound(c, before) {
  if (!c.edit.skip && c.edit.end - c.edit.start > 120) return toast('Sounds can be up to 2 minutes. Trim the clip first.', true);
  const name = h('input', { type: 'text', maxlength: 32, value: c.name.slice(0, 32) }), board = h('select', {}, h('option', { value: '' }, 'No board'), S.boards.map((b) => h('option', { value: String(b.id) }, `${b.emoji || ''} ${b.name}`.trim())));
  board.value = String(curBoard() || S.boards[0]?.id || '');
  const go = async (e) => { e?.preventDefault(); ok.disabled = true; try { await before?.(); await clipPost(`/${c.id}/sound`, { name: name.value, board: board.value }); close(); toast('Added to soundboard'); } catch (x) { errT(x); ok.disabled = false; } };
  const ok = h('button', { class: 'btn pri', onclick: go }, 'Add');
  const close = modal('Add to soundboard', h('form', { class: 'col', onsubmit: go }, h('label', { class: 'f' }, 'Name', name), h('label', { class: 'f' }, 'Board', board)), [ok]);
}
const TRO = new Map(); // transcripts opened in the list: clip id -> lines
const trLoad = async (id) => { const c = await api(cp('/' + id)); TRO.set(id, { start: c.edit.start, lines: (c.live || c.transcript)?.lines || [] }); };
const trToggle = async (id) => { try { if (!TRO.delete(id)) await trLoad(id); selDraw(); } catch (e) { errT(e); } };
function modelSel() {
  const T = S.clips.stt; if (!T) return null; const adm = S.me.role === 'admin';
  const hint = { tiny: 'fastest, least accurate', base: 'fast', small: 'better, slower', medium: 'much better, very slow', 'large-v3-turbo': 'best, very slow' };
  const s = h('select', { 'aria-label': 'Transcription model', disabled: !adm, title: adm ? 'Used for clip transcripts' : 'Only admins can change the model', onchange: async () => {
    try { await api('/stt/model', { method: 'PUT', body: { model: s.value } }); S.clips.stt.model = s.value; toast(`Model changed. The first use downloads about ${T.models.find((m) => m.id === s.value).size}.`); } catch (e) { errT(e); s.value = S.clips.stt.model; } } },
    T.models.map((m) => h('option', { value: m.id }, `${m.name}: ${hint[m.id]}`)), T.models.some((m) => m.id === T.model) ? null : h('option', { value: T.model }, T.model));
  s.value = T.model; return s;
}
// Pause / resume / stop for a transcription (c.job is missing on an older server)
const trText = (c) => (c.job?.paused ? 'Transcription paused ' : S.clips.stt?.status === 'starting' ? 'Loading speech model… ' : 'Transcribing… ') + Math.round((c.busy ?? c.job?.p ?? 0) * 100) + '%';
function trCtl(c) {
  if (!c.job) return null; const op = (o) => () => clipPost(`/${c.id}/transcribe/${o}`).catch(errT);
  return [c.job.paused ? ib('play', 'Resume transcribing', op('resume')) : ib('pause', 'Pause transcribing', op('pause')),
    ib('stop', 'Stop transcribing', async () => { if (await confirmBox('Stop transcribing? The text so far is kept, but it cannot be resumed.', 'Stop')) op('stop')(); })];
}
const mb = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n >= 1e6 ? Math.round(n / 1e6) + ' MB' : Math.ceil((n || 0) / 1e3) + ' KB');
async function clipPostTo(c, before) { // send to a Discord channel
  const L = await act('chatChannels').catch(() => []), s = h('select', { 'aria-label': 'Channel' }, S.room?.channelId ? h('option', { value: '' }, 'Voice room chat') : null, L.filter((x) => x.send).map((x) => h('option', { value: x.id }, '#' + x.name)));
  const go = h('button', { class: 'btn pri', onclick: async () => { go.disabled = true; go.textContent = 'Posting…'; try { await before?.(); await clipPost(`/${c.id}/post`, { ch: s.value }); close(); toast('Posted to Discord'); } catch (e) { errT(e); go.disabled = false; go.textContent = 'Post'; } } }, 'Post');
  const close = modal('Post clip to Discord', h('label', { class: 'f' }, 'Channel', s), [go]);
}
let CLQ = '', CLT = null;
async function clipFind() {
  const box = $('#clipres'); if (!box) return; if (CLQ.length < 2) return box.replaceChildren();
  const k = CLQ; try { const L = await api(cp(`/search?g=${S.guildId}&q=${encodeURIComponent(k)}`)); if (k !== CLQ) return;
    $('#clipres')?.replaceChildren(L.length ? h('div', { class: 'ctxt' }, L.map((x) => h('button', { title: x.clip, onclick: () => clipEditor(x.id, x.t) }, h('span', { class: 'mut small' }, dur(x.t)), h('b', {}, x.name), h('span', {}, x.text, h('div', { class: 'small mut' }, x.clip))))) : h('p', { class: 'small mut' }, 'No matches. Only transcribed clips are searched.')); } catch (e) { errT(e); }
}
function recSettings() {
  const C = S.clips, T = C.storage, gone = C.outs || []; if (!T) return null;
  const set = (on, user) => (e) => clipPost('/allow', { on: e.target.checked, user }).catch((x) => { e.target.checked = !e.target.checked; errT(x); });
  const room = (S.room?.channels.find((c) => c.id === S.room.channelId)?.members || []).filter((m) => !m.bot && !m.me), P = [...new Map([...room, ...gone].map((x) => [x.id, x])).values()];
  const max = h('select', { 'aria-label': 'Storage limit', disabled: S.role !== 'owner', onchange: async () => { const gb = +max.value; if (gb && T.used > gb * 1e9 && !(await confirmBox('Clips already use more than this. The oldest clips that are not kept will be deleted now.', 'Delete oldest'))) { max.value = String(T.max); return; } api(cp('/limit'), { method: 'PUT', body: { gb } }).then(() => toast('Saved')).catch(errT); } }, [[0, 'No limit'], ...[1, 2, 5, 10, 20].map((n) => [n, `${n} GB`])].map(([v, l]) => h('option', { value: String(v) }, l))); max.value = String(T.max);
  return h('details', { class: 'sec', open: !!S.recOpen, ontoggle: (e) => { S.recOpen = e.target.open; } }, h('summary', {}, 'Recording and storage'),
    h('label', { class: 'switch' }, h('span', {}, 'Allow recording in this server', h('div', { class: 'small mut' }, 'Off stops clip mode and recordings for everyone.')), h('input', { type: 'checkbox', checked: C.allowed, onchange: set() })),
    P.length ? h('b', { class: 'small' }, 'Who can be recorded') : null,
    P.map((m) => { const o = gone.find((x) => x.id === m.id); return h('label', { class: 'switch' }, h('span', {}, m.name, o?.self ? h('div', { class: 'small mut' }, 'Opted out with /vl recordme') : null), h('input', { type: 'checkbox', checked: !o, disabled: !!o?.self, onchange: (e) => clipPost('/allow', { on: e.target.checked, user: m.id }).catch((x) => { e.target.checked = !e.target.checked; errT(x); }) })); }),
    h('div', { class: 'row small' }, h('span', { class: 'grow' }, `${T.count} clip${T.count === 1 ? '' : 's'} use ${mb(T.used)}`), T.free != null ? h('span', { class: 'mut' }, `${mb(T.free)} free on the server`) : null),
    h('div', { class: 'meter' }, h('div', { style: `width:${Math.min(100, T.used / (T.max ? T.max * 1e9 : T.used + T.free || 1) * 100)}%` })), h('label', { class: 'f' }, 'Storage limit (oldest clips are deleted first, kept ones stay)', max));
}
function clipsPanel() {
  if (CLQ) setTimeout(clipFind);
  if (!can('record')) return [h('div', { class: 'empty' }, ic('lock'), 'You need the Record & clips right. Ask the bot owner.')];
  const C = S.clips, inCh = !!S.room?.channelId, run = (f) => (e) => { const b = e.currentTarget; b.disabled = true; f().catch(errT).finally(() => { b.disabled = false; }); };
  return [
    h('label', { class: 'switch' }, h('span', {}, h('b', {}, 'Clip mode'), h('div', { class: 'small mut' }, inCh ? 'Keeps the last 5 minutes of each person. The room is notified.' : 'Join a voice channel first.')),
      h('input', { type: 'checkbox', checked: C.on, disabled: !inCh || C.allowed === false, onchange: (e) => clipPost('/mode', { on: e.target.checked }).catch((x) => { e.target.checked = !e.target.checked; errT(x); }) })),
    h('div', { class: 'row' }, [[30, '30s'], [60, '1m'], [120, '2m'], [300, '5m']].map(([n, l]) => h('button', { class: 'btn grow', title: `Save the last ${l}`, disabled: !C.on || !inCh, onclick: run(async () => { const r = await clipPost('/save', { secs: n }); toast('Clip saved'); clipEditor(r.id); }) }, `Clip ${l}`))),
    h('button', { class: 'btn ' + (C.rec ? 'danger fill' : ''), disabled: (!inCh || C.allowed === false) && !C.rec, onclick: run(() => clipPost('/rec', { on: !C.rec })) }, ic(C.rec ? 'stop' : 'rec', 'sm'), C.rec ? `Stop recording (started ${time(C.rec)})` : 'Record everyone (up to 1 hour)'),
    h('input', { type: 'search', placeholder: 'Search what people said', 'aria-label': 'Search transcripts', value: CLQ, oninput: (e) => { CLQ = e.target.value.trim(); clearTimeout(CLT); CLT = setTimeout(clipFind, 300); } }), h('div', { id: 'clipres' }),
    C.list.length ? C.list.map((c) => h('div', { class: 'cap' },
      h('div', { class: 'row' }, h('b', { class: 'ell grow' }, c.name), c.keep ? ic('star', 'sm') : null, h('span', { class: 'small mut' }, dur(c.edit.end - c.edit.start))),
      h('div', { class: 'small mut ell' }, (c.size ? mb(c.size) + ' · ' : '') + c.tracks.map((t) => t.name).join(', ')),
      c.busy != null || c.job ? h('div', { class: 'row small' }, h('span', { class: 'grow' }, trText(c)), trCtl(c)) : null,
      h('div', { class: 'row' }, h('button', { class: 'btn sm grow', onclick: () => clipEditor(c.id) }, ic('tune', 'sm'), 'Edit'),
        can('sound') ? ib('music', 'Add to soundboard', () => clipSound(c)) : null, ib('download', 'Download MP3', () => clipDownload(c.id, 'mp3')),
        c.transcript || c.job?.n ? ib('cc', TRO.has(c.id) ? 'Hide transcript' : 'Show transcript', () => trToggle(c.id), TRO.has(c.id) ? 'on' : '') : ib('cc', 'Transcribe', () => clipPost(`/${c.id}/transcribe`).then(() => toast('Transcribing…')).catch(errT), '', c.busy != null || !!c.job),
        ib('trash', 'Delete clip', async () => { if (await confirmBox(`Delete "${c.name}"?`, 'Delete')) api(cp('/' + c.id), { method: 'DELETE' }).catch(errT); })),
      TRO.has(c.id) ? h('div', { class: 'ctxt' }, TRO.get(c.id).lines.length ? TRO.get(c.id).lines.map((l) => h('p', {}, h('span', { class: 'mut small' }, dur(l.t - TRO.get(c.id).start)), ' ', h('b', {}, l.name), ' ', l.text)) : h('p', { class: 'mut' }, 'No speech found.')) : null)) : h('div', { class: 'empty' }, ic('rec'), 'No clips yet.'),
    recSettings(), C.stt ? h('label', { class: 'f' }, 'Transcription model', modelSel()) : null,
    h('p', { class: 'small mut' }, 'Clips are deleted after 7 days unless you keep them.'),
  ];
}
async function clipEditor(id, jump) {
  let c; try { c = await api(cp('/' + id)); } catch (e) { return errT(e); }
  const base = cp('/' + id), E = c.edit, total = c.len / 1000, P = new Map(); let ctx = null, playing = false, pos = E.start, t0 = 0, lastFix = 0, tmr = null;
  const send = () => api(base, { method: 'PATCH', body: { name: name.value, keep: keep.checked, edit: E } });
  const flush = () => { clearTimeout(tmr); tmr = null; return send(); };
  const save = () => { clearTimeout(tmr); tmr = setTimeout(() => { tmr = null; send().catch(errT); }, 400); };
  const name = h('input', { type: 'text', maxlength: 60, value: c.name, 'aria-label': 'Clip name', oninput: save }), keep = h('input', { type: 'checkbox', checked: c.keep, onchange: save });
  const at = () => (playing ? pos + ctx.currentTime - t0 : pos);
  const gains = () => { for (const [u, p] of P) if (p.g) p.g.gain.value = E.t[u].mute ? 0 : E.t[u].vol; };
  const load = (u) => { const p = P.get(u); p.el.src = `/api${base}/t/${u}?ns=${E.t[u].ns ? 1 : 0}`; };
  const ready = (el) => new Promise((r) => { if (el.readyState >= 3) return r(); el.addEventListener('canplay', r, { once: true }); el.addEventListener('error', r, { once: true }); });
  const stop = () => { if (playing) pos = Math.min(at(), E.end); playing = false; for (const p of P.values()) p.el.pause(); btn(); };
  async function play() {
    if (!ctx) { ctx = new AudioContext(); for (const p of P.values()) { p.g = ctx.createGain(); ctx.createMediaElementSource(p.el).connect(p.g).connect(ctx.destination); } gains(); }
    await ctx.resume(); if (pos >= E.end - 0.05 || pos < E.start) pos = E.start;
    pb.disabled = true; for (const p of P.values()) p.el.currentTime = pos; await Promise.all([...P.values()].map((p) => ready(p.el))); pb.disabled = false;
    if (!root.isConnected) return; for (const p of P.values()) p.el.play().catch(() => {}); t0 = ctx.currentTime; playing = true; btn(); requestAnimationFrame(tick);
  }
  const seek = (s) => { pos = Math.min(total, Math.max(0, s)); if (playing) { t0 = ctx.currentTime; for (const p of P.values()) p.el.currentTime = pos; } head(); };
  const quiet = (s) => c.tracks.every((t) => E.t[t.uid].mute || (P.get(t.uid).pk && P.get(t.uid).pk[Math.floor(s / total * 600)] < 1)), step = total / 600;
  function tick() {
    if (!root.isConnected) return; if (!playing) return; let now = at();
    if (E.skip && quiet(now)) { let s = now; while (s < E.end && quiet(s)) s += step; if (s - now > 0.8) { seek(Math.min(E.end, s - 0.15)); now = at(); } }
    if (now >= E.end) { stop(); pos = E.start; head(); return; }
    if (ctx.currentTime - lastFix > 1) { lastFix = ctx.currentTime; for (const p of P.values()) if (p.el.readyState >= 2 && Math.abs(p.el.currentTime - now) > 0.1) { p.el.currentTime = now; if (p.el.paused) p.el.play().catch(() => {}); } }
    head(); requestAnimationFrame(tick);
  }
  const timeline = audioTimeline({ total, edit: E, at, playing: () => playing, play, stop, seek, min: 0.2,
    change(key) { if (key === 'start') seek(E.start); save(); } });
  const { pb, btn, head } = timeline;
  const sync = () => { gains(); timeline.redraw(); for (const t of c.tracks) { const b = P.get(t.uid).mb; b.replaceChildren(ic(E.t[t.uid].mute ? 'vol-x' : 'vol', 'sm')); b.classList.toggle('danger', E.t[t.uid].mute); } };
  const rows = c.tracks.map(({ uid, name: nm }) => {
    const el = new Audio(); el.preload = 'auto'; const x = E.t[uid];
    const mb = ib('vol', `Mute ${nm}`, () => { x.mute = !x.mute; sync(); save(); });
    const p = { el, mb };
    P.set(uid, p); load(uid);
    const wave = timeline.track(() => p.pk, () => x.mute);
    api(`${base}/peaks/${uid}`).then((pk) => { p.pk = pk; wave.draw(); }).catch(() => {});
    return h('div', { class: 'ctrk' },
      h('div', { class: 'row' }, h('b', { class: 'ell grow' }, nm), mb,
        h('button', { class: 'btn sm', title: `Hear only ${nm} (again: everyone)`, onclick: () => { const only = !x.mute && c.tracks.every((t) => t.uid === uid || E.t[t.uid].mute); for (const t of c.tracks) E.t[t.uid].mute = !only && t.uid !== uid; sync(); save(); } }, 'Solo'),
        h('button', { class: 'btn sm ' + (x.ns ? 'pri' : ''), 'aria-pressed': String(x.ns), title: 'Noise suppression', onclick: (e) => { x.ns = !x.ns; e.currentTarget.classList.toggle('pri', x.ns); e.currentTarget.setAttribute('aria-pressed', String(x.ns)); stop(); load(uid); save(); } }, ic('wave', 'sm'), 'Denoise'),
        h('input', { class: 'vol', type: 'range', min: 0, max: 3, step: 0.05, value: x.vol, 'aria-label': `${nm} volume`, oninput: (e) => { x.vol = +e.target.value; gains(); save(); } })),
      wave.el);
  });
  const fmt = h('select', { 'aria-label': 'Format' }, [['mp3', 'MP3'], ['wav', 'WAV'], ['ogg', 'OGG'], ['flac', 'FLAC'], ['m4a', 'M4A']].map(([k, l]) => h('option', { value: k }, l)));
  const lang = h('select', { 'aria-label': 'Language' }, [['auto', 'Auto (Taglish)'], ['en', 'English'], ['tl', 'Tagalog']].map(([k, l]) => h('option', { value: k }, l)));
  const audible = () => c.tracks.some((t) => !E.t[t.uid].mute && E.t[t.uid].vol > 0) || (toast('Everyone is muted. Unmute at least one person.', true), false);
  const tr = h('div', { class: 'col' }), msel = modelSel();
  const file = (ext, text) => { const u = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); h('a', { href: u, download: `${name.value || 'clip'}.${ext}` }).click(); setTimeout(() => URL.revokeObjectURL(u), 5000); };
  function transcript() {
    const T = c.job ? c.live : c.transcript, show = LS.get('trshow', true), y = $('.ctxt', tr)?.scrollTop || 0, L = T?.lines || [], rel = (t) => Math.max(0, t - E.start), st = (t) => new Date(rel(t) * 1000).toISOString().slice(11, 23).replace('.', ',');
    const txt = () => L.map((l) => `[${dur(rel(l.t))}] ${l.name}: ${l.text}`).join('\n');
    tr.replaceChildren(h('div', { class: 'row cact' }, h('div', { class: 'grow' }, lang), msel ? h('div', { class: 'grow' }, msel) : null, c.busy != null || c.job ? [h('span', { class: 'small' }, trText(c)), trCtl(c)] : h('button', { class: 'btn', onclick: async () => { if (!audible()) return; try { await flush(); await clipPost(`/${id}/transcribe`, { lang: lang.value }); } catch (e) { errT(e); } } }, ic('cc', 'sm'), T ? 'Transcribe again' : 'Transcribe')),
      L.length ? h('button', { class: 'btn sm', 'aria-expanded': String(show), onclick: () => { LS.set('trshow', !show); transcript(); } }, show ? 'Hide transcript' : `Show transcript (${L.length} lines)`) : null,
      T && show && (L.length || !c.job) ? [L.length ? h('div', { class: 'ctxt' }, L.map((l) => h('button', { onclick: () => seek(l.t) }, h('span', { class: 'mut small' }, dur(rel(l.t))), h('b', {}, l.name), l.text))) : h('p', { class: 'mut' }, 'No speech found.'),
        T.partial ? h('p', { class: 'small mut' }, 'Stopped early: only part of the clip is transcribed.') : null, T.missed ? h('p', { class: 'small bad' }, `${T.missed} part(s) could not be transcribed.`) : null,
        L.length ? h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => navigator.clipboard.writeText(txt()).then(() => toast('Copied'), () => toast('Copy failed', true)) }, 'Copy'), h('button', { class: 'btn sm', onclick: () => file('txt', txt()) }, '.txt'),
          h('button', { class: 'btn sm', onclick: () => file('srt', L.map((l, i) => `${i + 1}\n${st(l.t)} --> ${st(l.t + l.d)}\n${l.name}: ${l.text}\n`).join('\n')) }, '.srt')) : null] : null); const bx = $('.ctxt', tr); if (bx) bx.scrollTop = y;
  }
  const root = h('div', { class: 'col' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, name), h('label', { class: 'switch' }, 'Keep', keep)),
    timeline.transport, rows, h('label', { class: 'switch' }, h('span', {}, 'Skip silence', h('div', { class: 'small mut' }, 'Cuts quiet parts in playback, downloads and sounds.')), h('input', { type: 'checkbox', checked: E.skip, onchange: (e) => { E.skip = e.target.checked; save(); } })),
    h('div', { class: 'row cact' }, h('div', {}, fmt), h('button', { class: 'btn', onclick: () => audible() && flush().then(() => clipDownload(id, fmt.value)).catch(errT) }, ic('download', 'sm'), 'Download'),
      can('sound') ? h('button', { class: 'btn pri', onclick: () => audible() && clipSound({ ...c, name: name.value }, flush) }, ic('music', 'sm'), 'Add to soundboard') : null,
      can('chat') ? h('button', { class: 'btn', onclick: () => audible() && clipPostTo(c, flush) }, ic('send', 'sm'), 'Post to Discord') : null), tr);
  if (can('sound') && !S.boards.length) loadSounds();
  modal('Edit clip', root); root.closest('.card').classList.add('wide'); btn(); sync(); head(); transcript(); if (jump != null) seek(jump);
  const mine = CLIP_ED = async () => { if (!root.isConnected) { if (CLIP_ED === mine) CLIP_ED = null; return; } try { const n = await api(base); c.busy = n.busy; c.job = n.job; c.live = n.live; c.transcript = n.transcript; transcript(); } catch {} };
  const gone = new MutationObserver(() => { if (root.isConnected) return; gone.disconnect(); if (tmr) flush().catch(() => {}); playing = false; for (const p of P.values()) { p.el.pause(); p.el.removeAttribute('src'); } ctx?.close(); if (CLIP_ED === mine) CLIP_ED = null; });
  gone.observe(document.body, { childList: true });
}

S.sched = [];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
async function loadSched() { if (!can('schedule')) return; try { S.sched = await api(`/bots/${S.botId}/schedules?guild=${S.guildId}`); if (S.tab === 'sched') renderSide(); } catch {} }
const fmtWhen = (ts) => new Date(ts).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
function actLabel(x) {
  const p = x.params, ch = S.room?.channels.find((c) => c.id === p.channel)?.name;
  return { join: `Join ${ch || 'channel'}`, leave: 'Leave voice', tts: `Say "${(p.text || '').slice(0, 40)}"`, sound: `Play ${S.sounds.find((z) => z.id === p.id)?.name || 'sound'}`, mute: p.on ? 'Mute bot' : 'Unmute bot', deafen: p.on ? 'Deafen bot' : 'Undeafen bot', stop: 'Stop all audio', music: p.do === 'play' ? `Play music: ${(p.value || '').slice(0, 40)}` : p.do === 'volume' ? `Music volume ${p.value}%` : `Music: ${MUSIC_L[p.do] || p.do}` }[x.action] || x.action;
}
function schedPanel() {
  if (!can('schedule')) return h('div', { class: 'empty' }, ic('lock'), "You don't have permission to manage schedules.");
  if (!S.guildId) return h('div', { class: 'empty' }, 'Select a server.');
  const base = `/bots/${S.botId}/schedules/`;
  return [
    h('div', { class: 'row' }, h('b', { class: 'grow' }, 'Scheduled actions'), h('button', { class: 'btn sm pri', onclick: schedModal }, ic('plus', 'sm'), 'New')),
    S.sched.length ? h('div', { class: 'list' }, S.sched.map((x) => h('div', { class: 'li' + (x.enabled ? '' : ' mut') },
      h('div', { class: 'grow' }, h('div', { class: 'row' }, h('b', { class: 'ell' }, x.name), x.lastResult && x.lastResult !== 'OK' ? h('span', { class: 'badge bad', title: x.lastResult }, 'Failed') : null),
        h('div', { class: 'small mut ell' }, `${x.kind === 'once' ? fmtWhen(x.at) : x.when}${x.tz !== TZ ? ' ' + x.tz : ''} · ${actLabel(x)}`),
        h('div', { class: 'small mut' }, x.next ? `Next: ${fmtWhen(x.next)}` : x.lastRun ? `Ran ${fmtWhen(x.lastRun)}${x.lastResult && x.lastResult !== 'OK' ? ': ' + x.lastResult : ''}` : 'Paused')),
      h('label', { class: 'switch', title: x.enabled ? 'Pause' : 'Enable' }, h('input', { type: 'checkbox', checked: x.enabled, 'aria-label': `Enable ${x.name}`, onchange: (e) => api(base + x.id, { method: 'PATCH', body: { enabled: e.target.checked } }).then(loadSched).catch(errT) })),
      h('button', { class: 'btn icon sm ghost', 'aria-label': `Actions for ${x.name}`, onclick: (e) => pop(e.currentTarget, [
        { icon: 'play', label: 'Run now', fn: () => api(base + x.id + '/run', { method: 'POST' }).then((r) => { toast(r.result === 'OK' ? 'Done' : r.result, r.result !== 'OK'); loadSched(); }).catch(errT) },
        '-', { icon: 'trash', label: 'Delete', danger: true, fn: async () => { if (await confirmBox(`Delete schedule "${x.name}"?`, 'Delete')) api(base + x.id, { method: 'DELETE' }).then(loadSched).catch(errT); } }]) }, ic('more', 'sm')))))
      : h('div', { class: 'empty' }, ic('clock'), 'No schedules. Example: join Gaming every Friday at 9 PM.'),
    S.role === 'owner' ? h('div', { class: 'sec' }, h('label', { class: 'f' }, 'Auto-leave when the bot is alone', h('select', { onchange: (e) => api(`/bots/${S.botId}/settings`, { method: 'PUT', body: { idleLeave: +e.target.value } }).then(() => toast('Saved')).catch(errT) },
      [0, 5, 10, 15, 30, 60].map((n) => h('option', { value: n, selected: (S.info.settings?.idleLeave || 0) === n }, n ? `After ${n} minutes` : 'Off'))))) : null,
  ];
}
function schedModal() {
  const st = { kind: 'weekly', days: [5], action: 'join', params: { lang: 'auto', on: true } };
  const name = h('input', { type: 'text', maxlength: 40, placeholder: 'Friday game night' });
  const at = h('input', { type: 'datetime-local', 'aria-label': 'Date and time' }), tm = h('input', { type: 'time', value: '21:00', 'aria-label': 'Time' });
  const whenBox = h('div', { class: 'col' }), pBox = h('div', { class: 'col' }), err = h('p', { class: 'bad small' });
  const drawWhen = () => whenBox.replaceChildren(st.kind === 'once' ? at : h('div', { class: 'col' }, h('div', { class: 'seg', role: 'group', 'aria-label': 'Days' }, DAYS.map((d, i) => h('button', { class: st.days.includes(i) ? 'on' : '', 'aria-pressed': String(st.days.includes(i)), onclick: () => { st.days = st.days.includes(i) ? st.days.filter((x) => x !== i) : [...st.days, i]; drawWhen(); } }, d))), tm));
  const chans = (S.room?.channels || []).filter((c) => c.can), onoff = (k, a, b) => h('div', { class: 'seg' }, [[true, a], [false, b]].map(([v, l]) => h('button', { class: st.params.on === v ? 'on' : '', onclick: () => { st.params.on = v; drawP(); } }, l)));
  const drawP = () => pBox.replaceChildren(
    st.action === 'join' ? h('label', { class: 'f' }, 'Channel', h('select', { onchange: (e) => { st.params.channel = e.target.value; } }, chans.map((c, i) => { if (!st.params.channel && !i) st.params.channel = c.id; return h('option', { value: c.id, selected: c.id === st.params.channel }, c.name); }))) : null,
    st.action === 'tts' ? h('div', { class: 'col' }, h('textarea', { maxlength: 500, placeholder: 'Text to say', value: st.params.text || '', oninput: (e) => { st.params.text = e.target.value; } }), h('div', { class: 'seg' }, [['auto', 'Auto'], ['en', 'English'], ['tl', 'Tagalog'], ['taglish', 'Taglish']].map(([k, l]) => h('button', { class: st.params.lang === k ? 'on' : '', onclick: () => { st.params.lang = k; drawP(); } }, l)))) : null,
    st.action === 'sound' ? (S.sounds.length ? h('label', { class: 'f' }, 'Sound', h('select', { onchange: (e) => { st.params.id = +e.target.value; } }, S.sounds.map((z, i) => { if (!st.params.id && !i) st.params.id = z.id; return h('option', { value: z.id, selected: z.id === st.params.id }, z.name); }))) : h('p', { class: 'small mut' }, 'Upload a sound first.')) : null,
    st.action === 'mute' ? onoff('on', 'Mute', 'Unmute') : st.action === 'deafen' ? onoff('on', 'Deafen', 'Undeafen') : null,
    st.action === 'music' ? h('div', { class: 'col' }, h('label', { class: 'f' }, 'Do', h('select', { onchange: (e) => { st.params.do = e.target.value; st.params.value = st.params.do === 'volume' ? '100' : ''; drawP(); } }, Object.entries(MUSIC_L).map(([k, l]) => { st.params.do = st.params.do || 'play'; return h('option', { value: k, selected: k === st.params.do }, l); }))),
      st.params.do === 'play' ? h('input', { type: 'text', maxlength: 200, placeholder: 'Song, artist, YouTube or Spotify link', value: st.params.value || '', oninput: (e) => { st.params.value = e.target.value; } })
      : st.params.do === 'volume' ? h('label', { class: 'f' }, 'Volume %', h('input', { type: 'number', min: 0, max: 150, value: st.params.value || '100', oninput: (e) => { st.params.value = e.target.value; } })) : null) : null);
  drawWhen(); drawP(); if (!S.sounds.length) loadSounds();
  const close = modal('New schedule', h('div', { class: 'col' }, h('label', { class: 'f' }, 'Name', name),
    h('div', { class: 'seg' }, [['weekly', 'Repeat weekly'], ['once', 'Once']].map(([k, l]) => h('button', { class: st.kind === k ? 'on' : '', onclick: (e) => { st.kind = k; e.currentTarget.parentNode.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.currentTarget)); drawWhen(); } }, l))),
    whenBox, h('p', { class: 'small mut' }, `Time zone: ${TZ}`),
    h('label', { class: 'f' }, 'Action', h('select', { onchange: (e) => { st.action = e.target.value; drawP(); } }, [['join', 'Join channel'], ['leave', 'Leave voice'], ['tts', 'Say text (TTS)'], ['sound', 'Play sound'], ['mute', 'Mute / unmute bot'], ['deafen', 'Deafen / undeafen bot'], ['music', 'Music'], ['stop', 'Stop all audio']].map(([v, l]) => h('option', { value: v }, l)))),
    pBox, err),
    [h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn pri', onclick: async (e) => {
      err.textContent = ''; e.currentTarget.disabled = true; const btn = e.currentTarget;
      try { await api(`/bots/${S.botId}/schedules`, { method: 'POST', body: { guild: S.guildId, name: name.value, kind: st.kind, at: at.value ? new Date(at.value).getTime() : null, days: st.days, time: tm.value, tz: TZ, action: st.action, params: st.params } }); close(); toast('Schedule saved'); loadSched(); }
      catch (x) { err.textContent = x.message; btn.disabled = false; }
    } }, 'Save')]);
}
S.integ = null;
const SCOPE_L = { chat: 'Room chat', tts: 'TTS', sound: 'Soundboard', move: 'Join / leave', self: 'Mute / deafen bot', music: 'Music' };
const MUSIC_L = { play: 'Play a song', pause: 'Pause', resume: 'Resume', next: 'Next song', stop: 'Stop music', shuffle: 'Shuffle queue', volume: 'Set volume' };
async function loadInteg() { if (S.role !== 'owner') return; try { S.integ = await api(`/bots/${S.botId}/integrations`); if (S.tab === 'integ') renderSide(); } catch (e) { errT(e); } }
const copyBtn = (text) => h('button', { class: 'btn icon sm', 'aria-label': 'Copy', title: 'Copy', onclick: () => navigator.clipboard.writeText(text).then(() => toast('Copied')).catch(() => toast('Copy failed', true)) }, ic('copy', 'sm'));
function secretModal(title, label, value, extra) {
  modal(title, h('div', { class: 'col' }, h('p', { class: 'small warnt' }, 'Copy it now. It will not be shown again.'), h('label', { class: 'f' }, label, h('div', { class: 'row' }, h('input', { type: 'text', readonly: true, value, onfocus: (e) => e.target.select() }), copyBtn(value))), extra));
}
function integPanel() {
  if (S.role !== 'owner') return h('div', { class: 'empty' }, ic('lock'), 'Only the bot owner can manage API keys and webhooks.');
  const I = S.integ; if (!I) return h('div', { class: 'empty' }, 'Loading…');
  const B = `/bots/${S.botId}`, ago = (t) => t ? fmtWhen(t) : 'never';
  const ex = `curl -X POST ${location.origin}/api/v1/bots/${S.botId}/actions \\\n  -H "Authorization: Bearer YOUR_KEY" -H "Content-Type: application/json" \\\n  -d '{"action":"tts","guild":"${S.guildId || 'SERVER_ID'}","text":"Hello mga kaibigan!"}'`;
  return [
    h('div', { class: 'row' }, h('b', { class: 'grow' }, 'API keys'), h('button', { class: 'btn sm pri', onclick: keyModal }, ic('plus', 'sm'), 'New key')),
    h('p', { class: 'small mut' }, 'Trigger the bot from scripts, automations or phone shortcuts.'),
    I.keys.length ? h('div', { class: 'list' }, I.keys.map((k) => h('div', { class: 'li' }, ic('key', 'sm'), h('div', { class: 'grow' }, h('div', { class: 'row' }, h('b', { class: 'ell' }, k.name), h('code', { class: 'small mut' }, k.prefix + '…')),
      h('div', { class: 'small mut ell' }, k.scopes.map((x) => SCOPE_L[x]).join(', ')), h('div', { class: 'small mut' }, `Last used: ${ago(k.last_used)}`)),
      h('button', { class: 'btn icon sm ghost', 'aria-label': `Revoke ${k.name}`, onclick: async () => { if (await confirmBox(`Revoke "${k.name}"? Apps using it stop working.`, 'Revoke')) api(`${B}/keys/${k.id}`, { method: 'DELETE' }).then(loadInteg).catch(errT); } }, ic('trash', 'sm'))))) : h('p', { class: 'small mut' }, 'No keys yet.'),
    h('div', { class: 'col' }, h('div', { class: 'row' }, h('span', { class: 'small mut grow' }, 'Example'), copyBtn(ex)), h('pre', { class: 'code' }, ex), h('p', { class: 'small mut' }, 'Actions: tts, sound (id or name), join, leave, mute, deafen, stop, chat, music. Music: "do" = play (with "query"), pause, resume, next, prev, stop, shuffle, repeat, volume, seek, remove, clear, now, queue; extra input goes in "value". The key needs the matching permission. Status: GET /api/v1/bots/' + S.botId + '/status.')),
    h('div', { class: 'sec' }, h('div', { class: 'row' }, h('b', { class: 'grow' }, 'Webhooks'), h('button', { class: 'btn sm', onclick: hookModal }, ic('plus', 'sm'), 'Add')),
      h('p', { class: 'small mut' }, 'VoiceLink POSTs JSON when events happen. Verify the X-VoiceLink-Signature header (HMAC-SHA256 of the body using your secret).'),
      I.hooks.length ? h('div', { class: 'list' }, I.hooks.map((w) => h('div', { class: 'li' + (w.enabled ? '' : ' mut') }, ic('link', 'sm'), h('div', { class: 'grow' }, h('div', { class: 'ell small' }, w.url), h('div', { class: 'small mut ell' }, w.events.join(', ')),
        h('div', { class: 'small ' + (/^2/.test(w.last_status || '') ? 'ok' : w.last_status ? 'bad' : 'mut') }, w.last_status ? `Last: ${w.last_status} · ${ago(w.last_at)}` : 'Not sent yet')),
        h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: w.enabled, 'aria-label': 'Enabled', onchange: (e) => api(`${B}/hooks/${w.id}`, { method: 'PATCH', body: { enabled: e.target.checked } }).then(loadInteg).catch(errT) })),
        h('button', { class: 'btn icon sm ghost', 'aria-label': 'Webhook actions', onclick: (e) => pop(e.currentTarget, [
          { icon: 'send', label: 'Send test', fn: () => api(`${B}/hooks/${w.id}/test`, { method: 'POST' }).then((r) => { toast(`Test: ${r.status}`, !/^2/.test(r.status)); loadInteg(); }).catch(errT) },
          '-', { icon: 'trash', label: 'Delete', danger: true, fn: async () => { if (await confirmBox('Delete this webhook?', 'Delete')) api(`${B}/hooks/${w.id}`, { method: 'DELETE' }).then(loadInteg).catch(errT); } }]) }, ic('more', 'sm'))))) : h('p', { class: 'small mut' }, 'No webhooks yet.')),
  ];
}
const checks = (all, labels, sel) => h('div', { class: 'col' }, all.map((x) => h('label', { class: 'switch' }, labels[x] || x, h('input', { type: 'checkbox', checked: sel.has(x), onchange: (e) => { e.target.checked ? sel.add(x) : sel.delete(x); } }))));
function keyModal() {
  const name = h('input', { type: 'text', maxlength: 40, placeholder: 'Home Assistant' }), sel = new Set(['tts', 'sound']);
  const close = modal('New API key', h('div', { class: 'col' }, h('label', { class: 'f' }, 'Name', name), h('b', {}, 'Permissions'), checks(S.integ.scopes, SCOPE_L, sel)),
    [h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn pri', onclick: () => api(`/bots/${S.botId}/keys`, { method: 'POST', body: { name: name.value, scopes: [...sel] } }).then((r) => { close(); loadInteg(); secretModal('API key created', 'Key', r.key); }).catch(errT) }, 'Create')]);
}
function hookModal() {
  const url = h('input', { type: 'text', inputmode: 'url', placeholder: 'https://example.com/hook' }), sel = new Set(['member.join', 'member.leave', 'bot.leave']);
  const close = modal('Add webhook', h('div', { class: 'col' }, h('label', { class: 'f' }, 'URL', url), h('b', {}, 'Events'), checks(S.integ.events, {}, sel)),
    [h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn pri', onclick: () => api(`/bots/${S.botId}/hooks`, { method: 'POST', body: { url: url.value.trim(), events: [...sel] } }).then((r) => { close(); loadInteg(); secretModal('Webhook added', 'Signing secret', r.secret); }).catch(errT) }, 'Add')]);
}
const RIGHT_L = { listen: 'Listen', chat: 'Room chat', talk: 'Talk (mic)', tts: 'TTS', sound: 'Soundboard', move: 'Join / move / leave', self: 'Mute, deafen, nickname', moderate: 'Moderate members', follow: 'Follow users', schedule: 'Schedules', record: 'Record & clips' };
const RIGHT_D = { listen: 'Hear the voice room', chat: 'Read and send room chat', talk: 'Speak through the bot', tts: 'Send text-to-speech', sound: 'Play, upload and trim sounds, control music', move: 'Control where the bot is', self: 'Bot mute, deafen and nickname', moderate: 'Server mute, move, disconnect people', follow: 'Make the bot follow someone', schedule: 'Create and run schedules', record: 'Record everyone, edit, download and delete clips' };
const ACC = { // permission -> icon, name, what it allows
  commands: ['list', 'Commands', 'All /vl commands: join, leave, TTS, stop and more (not music).'],
  music: ['music', 'Music player', 'Only music: /music, the player buttons, /vl music, skip and pause.'],
  sounds: ['music', 'Custom sounds', 'Play your custom soundboards from the private panel in Discord.'],
  discord: ['lock', 'Discord sounds', 'Play Discord soundboard sounds, locked ones too.'],
  upload: ['plus', 'Add sounds', 'Add custom sounds from the VoiceLink desktop app.'],
};
const VL_CMDS = [
  ['Voice', [['join [channel]', 'Join a voice channel'], ['move <channel>', 'Move the bot'], ['leave', 'Disconnect'], ['mute', 'Mute or unmute the bot'], ['deafen', 'Deafen or undeafen the bot'], ['follow [user]', 'Follow someone; empty = stop'], ['nick [name]', 'Bot nickname here; empty = reset'], ['status', 'Where the bot is and what is playing'], ['help', 'Commands you can use (everyone)']]],
  ['Audio', [['tts <text> [lang]', 'Speak text'], ['music <query>', 'Pick a song from results (Music player)'], ['skip', 'Next song (Music player)'], ['pause', 'Pause or resume (Music player)'], ['replay [n]', 'Play a recent sound again'], ['stop', 'Stop everything'], ['volume <kind> <percent>', 'Master, TTS or sounds volume']]],
  ['Music (Music player access)', [['/music play [query]', 'Play a song, link or playlist; empty = resume'], ['/music pause | resume', 'Pause or resume'], ['/music next | previous', 'Skip or go back'], ['/music nowplaying', 'Current song with control buttons'], ['/music queue | shuffle | clear', 'See, shuffle or clear the queue'], ['/music remove <position>', 'Remove one song'], ['/music repeat [mode]', 'Off, queue or this song'], ['/music volume <0-150>', 'Music volume'], ['/music seek <m:ss>', 'Jump in the song'], ['/music stop', 'Stop music and clear the queue']]],
  ['Soundboard', [['sound <name>', 'Play one custom sound (type to search)'], ['sounds', 'Open your private soundboard'], ['soundpanel', 'Post a button that opens it (managers)']]],
  ['Recording', [['clip [seconds]', 'Save and post the last moments'], ['recordme <allow>', 'Choose if you may be recorded (everyone)']]],
  ['Access (managers)', [['allow <user> [access]', 'Give access'], ['deny <user> [access]', 'Take access away'], ['perms', 'Show who has access']]],
];
async function loadPerms() { try { S.perms = await act('perms'); if (S.tab === 'access') renderSide(); } catch {} }
const whoRow = (u, end, tag = 'div', p = {}) => h(tag, { class: 'who', ...p }, u.avatar ? h('img', { class: 'av', src: u.avatar, alt: '' }) : h('div', { class: 'av row' }, ic('user', 'sm')),
  h('div', { class: 'grow' }, h('div', { class: 'ell' }, u.name || u.username || 'Unknown user'), h('div', { class: 'small mut ell' }, u.username ? '@' + u.username : u.id)), end);
// Give one or more permissions to one or more people at once.
function grantModal(pre) {
  let t, seq = 0, close; const who = new Map(); // id -> person
  const on = new Set(pre ? [pre] : []), res = h('div', { class: 'acclist' }), picked = h('div', { class: 'pchips' }), err = h('p', { class: 'small bad hide', role: 'alert' });
  const show = (...x) => res.replaceChildren(...x), note = (x) => show(h('p', { class: 'small mut' }, x));
  const save = h('button', { class: 'btn pri', disabled: true, onclick: () => { save.disabled = true; err.classList.add('hide');
    act('permAdd', { targets: [...who.keys()], access: [...on] }).then((r) => { S.perms = r.list; close(); renderSide(); toast(r.failed ? `Access given. ${r.failed} could not be added: ${r.error}` : `Access given to ${who.size} ${who.size === 1 ? 'person' : 'people'}`, !!r.failed); })
      .catch((e) => { err.textContent = e.message; err.classList.remove('hide'); check(); }); } }, ic('check', 'sm'), 'Give access');
  const check = () => { save.disabled = !who.size || !on.size; save.lastChild.textContent = who.size > 1 ? `Give access to ${who.size}` : 'Give access'; };
  const drawPicked = () => { picked.replaceChildren(...[...who.values()].map((u) => h('span', { class: 'chip' }, h('span', { class: 'ell' }, u.name || u.username || u.id), h('button', { class: 'btn icon sm ghost', 'aria-label': `Remove ${u.name || u.id}`, onclick: () => { who.delete(u.id); drawPicked(); find(true); } }, ic('x', 'sm'))))); check(); };
  let last = [];
  const list = () => last.length ? show(...last.map((u) => whoRow(u, h('input', { type: 'checkbox', checked: who.has(u.id), tabindex: -1, 'aria-hidden': 'true' }), 'button', { 'aria-pressed': String(who.has(u.id)), onclick: () => { who.has(u.id) ? who.delete(u.id) : who.set(u.id, u); drawPicked(); list(); } }))) : note('No one found in this server.');
  const find = (redraw) => { if (redraw === true) return last.length && list(); const v = inp.value.trim(), n = ++seq; clearTimeout(t); if (!v) { last = []; return show(); }
    t = setTimeout(() => act('memberSearch', { q: v }).then((l) => { if (n !== seq) return; last = l; list(); }).catch((e) => { if (n === seq) note(e.message); }), 300); };
  const inp = h('input', { type: 'search', placeholder: 'Name, username or user ID', 'aria-label': 'Find people', oninput: find });
  close = modal('Give access', h('div', { class: 'col' }, h('b', {}, 'Who'), h('p', { class: 'small mut' }, 'Search and tick as many people as you like.'), inp, res, picked, h('b', {}, 'What they can use'),
    Object.entries(ACC).map(([k, [, l, d]]) => h('label', { class: 'switch' }, h('span', {}, l, h('div', { class: 'small mut' }, d)), h('input', { type: 'checkbox', checked: on.has(k), onchange: (e) => { e.target.checked ? on.add(k) : on.delete(k); check(); } }))), err), [save]);
  setTimeout(() => inp.focus(), 40);
}
let ASEL = null; // Access tab select mode: Set of "perm:userId"
function accessPanel() {
  if (!S.guildId) return h('div', { class: 'empty' }, 'Select a server.');
  const own = S.role === 'owner', L = Array.isArray(S.perms) ? S.perms : [], all = L.flatMap(({ key, users }) => users.map((u) => key + ':' + u.id));
  if (ASEL) for (const x of [...ASEL]) if (!all.includes(x)) ASEL.delete(x);
  const run = async (pairs, text) => { // pairs: [perm, userId]; grouped per permission so each is one request
    if (!(await confirmBox(text, 'Remove'))) return; const by = new Map(); for (const [k, id] of pairs) (by.get(k) || by.set(k, []).get(k)).push(id);
    try { let r; for (const [k, ids] of by) r = await act('permDel', { targets: ids, access: [k] }); S.perms = r.list; ASEL = null; renderSide(); toast(pairs.length > 1 ? `${pairs.length} removed` : 'Access removed'); } catch (e) { errT(e); }
  };
  const drop = (u, k) => run([[k, u.id]], `Remove "${ACC[k][1]}" from ${u.name || u.id}?`);
  const tog = (x) => { ASEL.has(x) ? ASEL.delete(x) : ASEL.add(x); renderSide(); };
  return [
    h('div', { class: 'col' }, h('b', {}, `Access in ${S.room?.guild.name || 'this server'}`), h('p', { class: 'small mut' }, 'Choose who can use this bot from Discord. The bot owner and members with Manage Server always have full access.')),
    h('div', { class: 'row accbtns' }, own ? h('button', { class: 'btn pri', onclick: () => grantModal() }, ic('plus', 'sm'), 'Give access') : null,
      own && all.length ? h('button', { class: 'btn' + (ASEL ? ' pri' : ''), 'aria-pressed': String(!!ASEL), onclick: () => { ASEL = ASEL ? null : new Set(); renderSide(); } }, ic('check', 'sm'), ASEL ? 'Cancel' : 'Select') : null,
      h('button', { class: 'btn', onclick: () => modal('Discord commands', h('div', { class: 'col' }, VL_CMDS.map(([t, l]) => h('div', { class: 'sec' }, h('b', {}, t), l.map(([c, d]) => h('div', { class: 'cmdrow' }, h('code', {}, (c[0] === '/' ? '' : '/vl ') + c), h('span', { class: 'small mut' }, d))))))) }, ic('list', 'sm'), 'Commands')),
    ASEL ? h('div', { class: 'row selbar' }, h('button', { class: 'btn sm', onclick: () => { const every = all.every((x) => ASEL.has(x)); ASEL = new Set(every ? [] : all); renderSide(); } }, all.every((x) => ASEL.has(x)) ? 'Select none' : 'Select all'),
      h('span', { class: 'grow small mut' }, `${ASEL.size} selected`),
      h('button', { class: 'btn sm danger fill', disabled: !ASEL.size, onclick: () => run([...ASEL].map((x) => x.split(':')), `Remove ${ASEL.size} access ${ASEL.size === 1 ? 'entry' : 'entries'}?`) }, ic('trash', 'sm'), 'Remove')) : null,
    L.map(({ key: k, users }) => h('section', { class: 'accbox', 'aria-label': ACC[k][1] },
      h('div', { class: 'row' }, h('span', { class: 'accic' }, ic(ACC[k][0], 'sm')), h('b', { class: 'grow' }, ACC[k][1]), h('span', { class: 'badge' }, users.length === 1 ? '1 person' : `${users.length} people`),
        ASEL && users.length ? h('button', { class: 'btn sm ghost', onclick: () => { const ks = users.map((u) => k + ':' + u.id), every = ks.every((x) => ASEL.has(x)); ks.forEach((x) => (every ? ASEL.delete(x) : ASEL.add(x))); renderSide(); } }, 'All') : null,
        own && !ASEL ? h('button', { class: 'btn icon sm ghost', title: `Give someone ${ACC[k][1]}`, 'aria-label': `Give someone ${ACC[k][1]}`, onclick: () => grantModal(k) }, ic('plus', 'sm')) : null),
      h('p', { class: 'small mut' }, ACC[k][2]),
      users.length ? h('div', { class: 'acclist' }, users.map((u) => { const x = k + ':' + u.id;
        return ASEL ? whoRow(u, h('input', { type: 'checkbox', checked: ASEL.has(x), tabindex: -1, 'aria-hidden': 'true' }), 'button', { 'aria-pressed': String(ASEL.has(x)), onclick: () => tog(x) })
          : whoRow(u, own ? h('button', { class: 'btn icon sm ghost', title: 'Remove', 'aria-label': `Remove ${ACC[k][1]} from ${u.name || u.id}`, onclick: () => drop(u, k) }, ic('trash', 'sm')) : null); })) : h('p', { class: 'small mut accnone' }, 'Nobody added yet.'))),
  ];
}

// ---------- dock ----------
function renderDock() {
  const d = $('#dock'); if (!d) return;
  const r = S.room, inCh = !!r?.channelId, ctl = !lockedByOther(), mic = !!audio.stream;
  const recOn = !!rec.mr;
  const tb = ({ cls = '', ...p }, icn, label) => h('button', { class: 'tbtn ' + cls, ...p, 'aria-label': p.title || label }, ic(icn), h('span', {}, label));
  put(d, [
    h('div', { class: 'grp' }, tb({ cls: S.listening ? 'on' : '', title: S.listening ? 'Stop listening' : 'Listen to the room', 'aria-pressed': String(S.listening), disabled: !can('listen'), onclick: () => setListen(!S.listening) }, S.listening ? 'head' : 'head-off', 'Listen'),
      h('div', { class: 'col lbl', style: null }, h('input', { class: 'vol', type: 'range', min: 0, max: 2, step: 0.05, value: A.outVol, 'aria-label': 'Output volume', oninput: (e) => { A.outVol = +e.target.value; saveA(); if (audio.out) audio.out.gain.value = A.outVol; } }), h('div', { class: 'meter' }, h('i', { id: 'outm' })))),
    h('div', { class: 'grp' }, tb({ id: 'micbtn', cls: 'mic ' + (mic ? (audio.tx ? 'on live' : 'on') : ''), title: mic ? 'Turn mic off' : 'Turn mic on', 'aria-pressed': String(mic), disabled: !can('talk') || (!mic && lockedByOther()), onclick: toggleMic }, mic ? 'mic' : 'mic-off', mic ? (A.mode === 'ptt' ? `PTT (${A.pttKey.replace('Key', '')})` : 'Mic on') : 'Mic'),
      mic && A.mode === 'ptt' ? tb({ cls: '', title: 'Hold to talk', onpointerdown: (e) => { e.currentTarget.setPointerCapture(e.pointerId); audio.ptt = true; }, onpointerup: () => { audio.ptt = false; }, onpointercancel: () => { audio.ptt = false; } }, 'mic', 'Hold') : null,
      h('div', { class: 'meter lbl' }, h('i', { id: 'micm' }))),
    h('span', { class: 'grow lbl' }),
    h('div', { class: 'grp' },
      tb({ cls: r?.selfMute ? 'red' : '', title: r?.selfMute ? 'Unmute bot' : 'Mute bot', 'aria-pressed': String(!!r?.selfMute), disabled: !inCh || !ctl || !can('self'), onclick: () => act('self', { mute: !r.selfMute }).catch(errT) }, r?.selfMute ? 'mic-off' : 'mic', 'Bot mute'),
      tb({ cls: r?.selfDeaf ? 'red' : '', title: r?.selfDeaf ? 'Undeafen bot' : 'Deafen bot', 'aria-pressed': String(!!r?.selfDeaf), disabled: !inCh || !ctl || !can('self'), onclick: () => act('self', { deaf: !r.selfDeaf }).catch(errT) }, r?.selfDeaf ? 'head-off' : 'head', 'Deafen'),
      tb({ cls: recOn ? 'red' : '', title: recOn ? 'Stop recording' : 'Record what you hear', onclick: () => toggleRec().catch(errT) }, recOn ? 'stop' : 'rec', recOn ? 'Stop' : 'Record'),
      tb({ title: 'Audio settings', onclick: audioModal }, 'tune', 'Audio'),
      tb({ cls: 'red', title: 'Disconnect bot', disabled: !inCh || !ctl || !can('move'), onclick: disconnect }, 'hangup', 'Leave'))]);
  if (mic || S.listening) meterLoop();
}

// ---------- modals ----------
function addBotModal() {
  const n = h('input', { type: 'text', maxlength: 40, placeholder: 'My voice bot' }), t = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Bot token' }), err = h('p', { class: 'bad small' });
  const close = modal('Add a bot', h('div', { class: 'col' }, h('label', { class: 'f' }, 'Name', n), h('label', { class: 'f' }, 'Bot token', t), err,
    h('div', { class: 'small mut col' }, h('span', {}, '1. discord.com/developers → New Application → Bot → Reset Token, copy it.'), h('span', {}, '2. Turn on Message Content Intent (for room chat).'), h('span', {}, '3. After adding, open Bot settings for the invite link.'), h('span', {}, 'Tokens are stored encrypted and never shown again.'))),
    [h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn pri', onclick: async (e) => {
      e.currentTarget.disabled = true; err.textContent = '';
      try { const r = await api('/bots', { method: 'POST', body: { name: n.value, token: t.value } }); close(); S.botId = r.id; S.guildId = null; S.page = 'bot'; renderMain(); toast('Bot added'); }
      catch (x) { err.textContent = x.message; e.target.disabled = false; }
    } }, 'Add bot')]);
}
async function takeOver() {
  try {
    const r = await api(`/bots/${S.botId}/takeover`, { method: 'POST' });
    toast(r.stopped.length ? `Stopped on ${r.stopped.join(', ')}. Running here now.` : 'Running here now.');
    if (r.failed.length) toast(`Could not stop it on: ${r.failed.join('; ')}`, true);
  } catch (e) { errT(e); }
}
async function power(on) { try { await api(`/bots/${S.botId}/power`, { method: 'POST', body: { on } }); } catch (e) { errT(e); } }
async function botSettings() {
  const id = S.botId, i = S.info;
  const name = h('input', { type: 'text', value: i.name, maxlength: 40 }), tok = h('input', { type: 'password', placeholder: 'Paste a new token to replace', autocomplete: 'off' });
  // Share with many accounts at once: type several usernames (chips), pick permissions once. Tick shared accounts to edit or remove many.
  const shares = h('div', { class: 'list' }), names = new Set(), chips = h('div', { class: 'pchips' }), sel = new Set();
  const su = h('input', { type: 'text', placeholder: 'Usernames: press Enter or comma after each', 'aria-label': 'Usernames', onkeydown: (e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addName(); } else if (e.key === 'Backspace' && !su.value && names.size) { names.delete([...names].pop()); drawChips(); } }, onblur: () => addName() });
  const addName = () => { for (const n of su.value.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean)) names.add(n.slice(0, 32)); su.value = ''; drawChips(); };
  const drawChips = () => chips.replaceChildren(...[...names].map((n) => h('span', { class: 'chip' }, h('span', { class: 'ell' }, n), h('button', { class: 'btn icon sm ghost', 'aria-label': `Remove ${n}`, onclick: () => { names.delete(n); drawChips(); } }, ic('x', 'sm')))));
  let SH = { rights: [], presets: {}, list: [] };
  const selBar = h('div', { class: 'row selbar hide' });
  const drawSel = () => { const n = sel.size; selBar.classList.toggle('hide', !n);
    selBar.replaceChildren(h('span', { class: 'grow small mut' }, `${n} selected`), h('button', { class: 'btn sm', onclick: () => { const L = SH.list.filter((x) => sel.has(x.id)); shareModal(L.map((x) => x.username), L.length === 1 ? L[0].perms : null); } }, ic('tune', 'sm'), 'Edit permissions'),
      h('button', { class: 'btn sm danger fill', onclick: async () => { const L = SH.list.filter((x) => sel.has(x.id)); if (!(await confirmBox(`Stop sharing with ${L.map((x) => x.username).join(', ')}?`, 'Remove'))) return;
        const r = await Promise.allSettled(L.map((x) => api(`/bots/${id}/shares/${x.id}`, { method: 'DELETE' }))), bad = r.filter((x) => x.status === 'rejected'); sel.clear(); loadShares(); bad.length ? errT(bad[0].reason) : toast(`Removed ${L.length}`); } }, ic('trash', 'sm'), 'Remove')); };
  const loadShares = () => api(`/bots/${id}/shares`).then((d) => { SH = d; for (const x of [...sel]) if (!d.list.some((y) => y.id === x)) sel.delete(x); drawSel();
    shares.replaceChildren(...(d.list.length ? [d.list.length > 1 ? h('label', { class: 'row small mut' }, h('input', { type: 'checkbox', checked: d.list.every((x) => sel.has(x.id)), onchange: (e) => { d.list.forEach((x) => (e.target.checked ? sel.add(x.id) : sel.delete(x.id))); loadShares(); } }), 'Select all') : null,
      ...d.list.map((x) => h('div', { class: 'li' + (sel.has(x.id) ? ' on' : '') }, h('input', { type: 'checkbox', checked: sel.has(x.id), 'aria-label': `Select ${x.username}`, onchange: (e) => { e.target.checked ? sel.add(x.id) : sel.delete(x.id); e.target.closest('.li').classList.toggle('on', e.target.checked); drawSel(); } }),
        h('div', { class: 'grow' }, h('div', {}, x.username), h('div', { class: 'small mut ell' }, x.perms.map((p) => RIGHT_L[p]).filter(Boolean).join(', '))), h('span', { class: 'badge' }, x.role),
        h('button', { class: 'btn icon sm ghost', 'aria-label': `Edit ${x.username}`, onclick: () => shareModal([x.username], x.perms) }, ic('tune', 'sm')),
        h('button', { class: 'btn icon sm ghost', 'aria-label': `Remove ${x.username}`, onclick: () => api(`/bots/${id}/shares/${x.id}`, { method: 'DELETE' }).then(loadShares).catch(errT) }, ic('trash', 'sm'))))] : [h('p', { class: 'mut small' }, 'Not shared.')])); }).catch(errT);
  const shareModal = (users, cur) => {
    const pick = new Set(cur || SH.presets.controller), box = h('div', { class: 'col' });
    const draw = () => box.replaceChildren(h('p', { class: 'small mut' }, users.length > 1 ? `Same permissions for ${users.length} accounts: ${users.join(', ')}` : ''), h('div', { class: 'seg' }, [['controller', 'Controller'], ['listener', 'Listener']].map(([k, l]) => h('button', { class: SH.presets[k].length === pick.size && SH.presets[k].every((x) => pick.has(x)) ? 'on' : '', onclick: () => { pick.clear(); SH.presets[k].forEach((x) => pick.add(x)); draw(); } }, l))),
      h('div', { class: 'col' }, SH.rights.map((r) => h('label', { class: 'switch' }, h('span', {}, RIGHT_L[r], h('div', { class: 'small mut' }, RIGHT_D[r])), h('input', { type: 'checkbox', checked: pick.has(r), onchange: (e) => { e.target.checked ? pick.add(r) : pick.delete(r); draw(); } })))));
    draw();
    const save = h('button', { class: 'btn pri', onclick: async () => { save.disabled = true;
      const r = await Promise.allSettled(users.map((username) => api(`/bots/${id}/shares`, { method: 'POST', body: { username, perms: [...pick] } }))), bad = users.filter((_, i) => r[i].status === 'rejected');
      for (const u of users) if (!bad.includes(u)) names.delete(u); drawChips(); sel.clear(); loadShares();
      if (bad.length) { save.disabled = false; errT(new Error(`${bad.join(', ')}: ${r.find((x) => x.status === 'rejected').reason.message}`)); if (bad.length < users.length) toast(`Saved ${users.length - bad.length}`); users = bad; draw(); return; }
      close(); toast(users.length > 1 ? `Saved for ${users.length} accounts` : 'Saved'); } }, 'Save');
    const close = modal(users.length > 1 ? `Permissions for ${users.length} accounts` : `Permissions for ${users[0]}`, box, [h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), save]);
  };
  const PERMS = 1024 + 2048 + 65536 + 1048576 + 32768 + 2097152 + 4194304 + 8388608 + 16777216 + 33554432 + 67108864;
  const invite = i.appId ? `https://discord.com/oauth2/authorize?client_id=${i.appId}&scope=bot%20applications.commands&permissions=${PERMS}` : null;
  // Desktop soundboard app (desktop/): people sign in with Discord; needs this Discord app's client secret.
  const appSec = h('div', { class: 'sec' }), appSecret = h('input', { type: 'password', placeholder: 'Client secret (Developer Portal > OAuth2)', autocomplete: 'off', 'aria-label': 'Client secret' });
  const drawApp = (d) => appSec.replaceChildren(h('div', { class: 'row' }, h('b', { class: 'grow' }, 'Desktop soundboard app'), h('span', { class: 'badge ' + (d.on ? 'ok' : '') }, d.on ? 'On' : 'Off')),
    h('p', { class: 'small mut' }, 'Lets people use the VoiceLink Soundboard Windows app: they sign in with Discord, and what they may do comes from the Access tab (Custom sounds, Discord sounds, Add sounds). In the Developer Portal > OAuth2, add this redirect: ', h('code', {}, d.redirect)),
    h('div', { class: 'row' }, h('div', { class: 'grow' }, appSecret), h('button', { class: 'btn pri', onclick: () => api(`/bots/${id}/app`, { method: 'PUT', body: { secret: appSecret.value } }).then((r) => { appSecret.value = ''; drawApp({ ...d, ...r }); toast('Saved'); }).catch(errT) }, d.on ? 'Replace' : 'Turn on'),
      d.on ? h('button', { class: 'btn danger', onclick: async () => { if (await confirmBox('Turn off app sign-in? Everyone signed in to the app is signed out.', 'Turn off')) api(`/bots/${id}/app`, { method: 'PUT', body: { secret: '' } }).then((r) => drawApp({ ...d, ...r })).catch(errT); } }, 'Turn off') : null));
  api(`/bots/${id}/app`).then(drawApp).catch(() => appSec.remove());
  const close = modal('Bot settings', h('div', { class: 'col' },
    h('label', { class: 'f' }, 'Name', name), h('label', { class: 'f' }, 'Token', tok),
    h('div', { class: 'row' }, h('button', { class: 'btn pri', onclick: () => api(`/bots/${id}`, { method: 'PATCH', body: { name: name.value, token: tok.value || undefined } }).then(() => { toast('Saved'); tok.value = ''; loadBots(); }).catch(errT) }, 'Save'),
      h('span', { class: 'grow' }), i.status === 'offline' || i.status === 'error' ? h('button', { class: 'btn', onclick: () => power(true) }, ic('power', 'sm'), 'Start') : h('button', { class: 'btn', onclick: () => power(false) }, ic('power', 'sm'), 'Stop')),
    h('label', { class: 'switch' }, h('span', {}, 'Rejoin voice after restart', h('div', { class: 'small mut' }, 'Also reconnects automatically if the connection drops.')), h('input', { type: 'checkbox', checked: i.settings?.autoRejoin !== false, onchange: (e) => api(`/bots/${id}/settings`, { method: 'PUT', body: { autoRejoin: e.target.checked } }).then(() => toast('Saved')).catch(errT) })),
    h('div', { class: 'sec' }, h('b', {}, 'Saved history and queue'), h('p', { class: 'small mut' }, 'Kept across restarts, per server.'),
      ...[['histLimit', 'Recently played items', [15, 30, 50, 100], 15], ['queueLimit', 'Music queue size (songs)', [50, 100, 200, 500], 100], ['soundLimit', 'Sounds playing at the same time', [2, 4, 8, 12, 16, 24], 8]].map(([k, l, opts, d]) => h('label', { class: 'f' }, l,
        h('select', { onchange: (e) => api(`/bots/${id}/settings`, { method: 'PUT', body: { [k]: +e.target.value } }).then(() => toast('Saved')).catch(errT) }, opts.map((o) => h('option', { value: o, selected: (i.settings?.[k] || d) === o }, String(o)))))),
      h('label', { class: 'switch' }, h('span', {}, 'Resume music after restart', h('div', { class: 'small mut' }, 'The song that was playing goes back to the top of the queue, at the same time.')),
        h('input', { type: 'checkbox', checked: i.settings?.resumeMusic !== false, onchange: (e) => api(`/bots/${id}/settings`, { method: 'PUT', body: { resumeMusic: e.target.checked } }).then(() => toast('Saved')).catch(errT) }))),
    h('div', { class: 'sec' }, h('b', {}, 'Voice detection'), h('p', { class: 'small mut' }, 'How the bot reacts when people in the voice channel talk.'),
      h('label', { class: 'switch' }, h('span', {}, 'Lower music when people talk', h('div', { class: 'small mut' }, 'Music turns down while someone in the voice channel speaks.')),
        h('input', { type: 'checkbox', checked: i.settings?.duckTalk !== false, onchange: (e) => api(`/bots/${id}/settings`, { method: 'PUT', body: { duckTalk: e.target.checked } }).then(() => toast('Saved')).catch(errT) })),
      h('label', { class: 'switch' }, h('span', {}, 'AI voice detection', h('div', { class: 'small mut' }, 'An AI speech detector decides when someone is really talking, so noise, typing and beeps are ignored. Light on CPU.')),
        h('input', { type: 'checkbox', checked: i.settings?.voiceFilter !== false, onchange: (e) => api(`/bots/${id}/settings`, { method: 'PUT', body: { voiceFilter: e.target.checked } }).then(() => toast('Saved')).catch(errT) }))),
    invite ? h('div', { class: 'sec' }, h('b', {}, 'Invite to a server'), h('div', { class: 'row' }, h('a', { class: 'btn', href: invite, target: '_blank', rel: 'noopener noreferrer' }, ic('link', 'sm'), 'Open invite link'), h('button', { class: 'btn', onclick: () => navigator.clipboard.writeText(invite).then(() => toast('Copied')) }, 'Copy'))) : null,
    appSec,
    h('div', { class: 'sec' }, h('b', {}, 'Share with accounts'), h('p', { class: 'small mut' }, 'Pick a preset or choose exact permissions per account.'), selBar, shares, h('div', { class: 'row' }, h('div', { class: 'grow' }, su), h('button', { class: 'btn', onclick: () => { addName(); if (!names.size) return toast('Type at least one username', true); shareModal([...names]); } }, 'Share…')), chips),
    h('div', { class: 'sec' }, h('b', { class: 'bad' }, 'Danger zone'), h('button', { class: 'btn danger', onclick: async () => { if (await confirmBox(`Delete "${i.name}"? This removes its sounds and permissions.`, 'Delete bot')) { await api(`/bots/${id}`, { method: 'DELETE' }).catch(errT); close(); S.botId = null; renderMain(); } } }, ic('trash', 'sm'), 'Delete bot'))));
  loadShares();
}
function accountModal() {
  const cur = h('input', { type: 'password', autocomplete: 'current-password' }), np = h('input', { type: 'password', autocomplete: 'new-password', minlength: 8 });
  const sess = h('div', { class: 'list' }), tfaBox = h('div', { class: 'col' });
  const loadSess = () => api('/sessions').then((l) => sess.replaceChildren(...l.map((x) => h('div', { class: 'li' }, ic(/Android|iOS/.test(x.device) ? 'screen' : 'screen', 'sm'), h('div', { class: 'grow' }, h('div', { class: 'row' }, h('span', { class: 'ell' }, x.device), x.current ? h('span', { class: 'badge ok' }, 'This device') : null), h('div', { class: 'small mut ell' }, `${x.ip || ''} · active ${fmtWhen(x.last_seen || x.created || Date.now())}`)),
    x.current ? null : h('button', { class: 'btn sm', onclick: () => api(`/sessions/${x.sid}`, { method: 'DELETE' }).then(loadSess).catch(errT) }, 'Sign out'))))).catch(errT);
  const drawTfa = () => tfaBox.replaceChildren(h('div', { class: 'row' }, h('b', { class: 'grow' }, 'Two-factor login'), h('span', { class: 'badge ' + (S.me.tfa ? 'ok' : '') }, S.me.tfa ? 'On' : 'Off')),
    h('p', { class: 'small mut' }, 'Ask for a code from an authenticator app (Google Authenticator, Authy, 2FAS) when signing in.'),
    S.me.tfa ? h('button', { class: 'btn danger', onclick: tfaOff }, 'Turn off') : h('button', { class: 'btn pri', onclick: tfaOn }, ic('shield', 'sm'), 'Turn on'));
  const tfaOn = async () => {
    try {
      const r = await api('/2fa/setup', { method: 'POST' }), c = h('input', { type: 'text', inputmode: 'numeric', maxlength: 6, autocomplete: 'one-time-code', placeholder: '123456', 'aria-label': 'Code' });
      const close = modal('Turn on two-factor', h('div', { class: 'col' }, h('p', { class: 'small mut' }, '1. Scan this QR code with your authenticator app.'), h('img', { src: r.qr, alt: 'QR code', class: 'qr' }),
        h('div', { class: 'row small' }, h('span', { class: 'mut' }, 'Or enter key:'), h('code', { class: 'ell grow' }, r.secret), copyBtn(r.secret)), h('label', { class: 'f' }, '2. Type the 6-digit code', c)),
        [h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn pri', onclick: () => api('/2fa/enable', { method: 'POST', body: { code: c.value.trim() } }).then((x) => { close(); S.me.tfa = true; drawTfa(); recoveryModal(x.recovery); }).catch(errT) }, 'Turn on')]);
    } catch (e) { errT(e); }
  };
  const tfaOff = () => {
    const pw = h('input', { type: 'password', autocomplete: 'current-password' }), c = h('input', { type: 'text', inputmode: 'numeric', maxlength: 9, autocomplete: 'one-time-code' });
    const close = modal('Turn off two-factor', h('div', { class: 'col' }, h('label', { class: 'f' }, 'Password', pw), h('label', { class: 'f' }, 'Code or recovery code', c)),
      [h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn danger fill', onclick: () => api('/2fa/disable', { method: 'POST', body: { password: pw.value, code: c.value.trim() } }).then(() => { close(); S.me.tfa = false; drawTfa(); toast('Two-factor turned off'); }).catch(errT) }, 'Turn off')]);
  };
  drawTfa(); loadSess();
  modal('Account', h('div', { class: 'col' }, h('div', { class: 'li' }, ic('user'), h('div', { class: 'grow' }, h('b', {}, S.me.username), h('div', { class: 'small mut' }, `${S.me.role === 'admin' ? 'Admin' : 'Member'} · ${S.me.device}`))),
    h('div', { class: 'sec' }, tfaBox),
    h('div', { class: 'sec' }, h('div', { class: 'row' }, h('b', { class: 'grow' }, 'Signed-in devices'), h('button', { class: 'btn sm', onclick: () => api('/sessions', { method: 'DELETE' }).then((r) => { toast(`Signed out ${r.count} device(s)`); loadSess(); }).catch(errT) }, 'Sign out others')), sess),
    h('div', { class: 'sec' }, h('b', {}, 'Change password'), h('label', { class: 'f' }, 'Current password', cur), h('label', { class: 'f' }, 'New password (8+ characters)', np),
      h('button', { class: 'btn pri', onclick: () => api('/password', { method: 'POST', body: { current: cur.value, password: np.value } }).then(() => { cur.value = np.value = ''; toast('Password changed. Other devices were signed out.'); loadSess(); }).catch(errT) }, 'Update password')),
    h('div', { class: 'sec' }, h('button', { class: 'btn danger', onclick: logout }, ic('logout', 'sm'), 'Sign out'), legal())));
}
function recoveryModal(codes) {
  const txt = codes.join('\n');
  modal('Save your recovery codes', h('div', { class: 'col' }, h('p', { class: 'small warnt' }, 'Each code works once if you lose your phone. They will not be shown again.'), h('pre', { class: 'code' }, txt),
    h('div', { class: 'row' }, copyBtn(txt), h('a', { class: 'btn sm', download: 'voicelink-recovery-codes.txt', href: URL.createObjectURL(new Blob([txt], { type: 'text/plain' })) }, ic('download', 'sm'), 'Download'))));
}
async function audioModal() {
  let devs = []; try { devs = await navigator.mediaDevices.enumerateDevices(); } catch {}
  const ins = devs.filter((d) => d.kind === 'audioinput'), outs = devs.filter((d) => d.kind === 'audiooutput');
  const restart = async () => { if (audio.stream) { audio.micStop(); await audio.micStart().catch(errT); renderDock(); } };
  const sw = (k, label, f) => h('label', { class: 'switch' }, label, h('input', { type: 'checkbox', checked: A[k], onchange: (e) => { A[k] = e.target.checked; saveA(); f?.(); } }));
  const gate = h('i', { class: 'gate' }); gate.style.left = Math.min(100, A.gate * 400) + '%';
  const keyBtn = h('button', { class: 'btn sm', onclick: () => { keyBtn.textContent = 'Press a key…'; const k = (e) => { e.preventDefault(); A.pttKey = e.code; saveA(); keyBtn.textContent = e.code; document.removeEventListener('keydown', k, true); renderDock(); }; document.addEventListener('keydown', k, true); } }, A.pttKey);
  modal('Audio settings', h('div', { class: 'col' },
    h('label', { class: 'f' }, 'Input device', h('select', { onchange: (e) => { A.inId = e.target.value; saveA(); restart(); } }, h('option', { value: '' }, 'System default'), ins.map((d, n) => h('option', { value: d.deviceId, selected: d.deviceId === A.inId }, d.label || `Microphone ${n + 1}`)))),
    !ins.some((d) => d.label) ? h('p', { class: 'small mut' }, 'Turn the mic on once to see device names.') : null,
    'setSinkId' in HTMLMediaElement.prototype ? h('label', { class: 'f' }, 'Output device', h('select', { onchange: (e) => { A.outId = e.target.value; saveA(); $('#out').setSinkId(A.outId).catch(errT); } }, h('option', { value: '' }, 'System default'), outs.map((d, n) => h('option', { value: d.deviceId, selected: d.deviceId === A.outId }, d.label || `Speaker ${n + 1}`)))) : null,
    h('label', { class: 'f' }, 'Mode', h('div', { class: 'seg' }, [['open', 'Open mic'], ['ptt', 'Push to talk']].map(([k, l]) => h('button', { class: A.mode === k ? 'on' : '', onclick: (e) => { A.mode = k; saveA(); e.currentTarget.parentNode.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.currentTarget)); renderDock(); } }, l)))),
    h('div', { class: 'row' }, h('span', { class: 'grow small mut' }, 'Push-to-talk key'), keyBtn),
    h('label', { class: 'f' }, 'Mic volume', h('input', { type: 'range', min: 0, max: 3, step: 0.05, value: A.gain, oninput: (e) => { A.gain = +e.target.value; saveA(); if (audio.micGain) audio.micGain.gain.value = A.gain; } })),
    h('label', { class: 'f' }, 'Voice gate (open mic sends only above the line)', h('input', { type: 'range', min: 0, max: 0.2, step: 0.005, value: A.gate, oninput: (e) => { A.gate = +e.target.value; saveA(); gate.style.left = Math.min(100, A.gate * 400) + '%'; } }), h('div', { class: 'meter big' }, h('i', { id: 'am' }), gate)),
    !audio.stream ? h('p', { class: 'small mut' }, 'Turn the mic on to see your level.') : null,
    h('div', { class: 'sec' }, sw('ns', 'Noise suppression', restart), sw('ec', 'Echo cancellation', restart), sw('agc', 'Auto gain', restart), sw('wake', 'Keep screen awake while listening', wake))));
}

// ---------- admin ----------
// Admin: this device (name, id), its data profiles, and linked devices (server/device.js, server/peers.js).
function devicesBox() {
  const box = h('div', { class: 'box col' }, h('b', {}, 'This device, profiles and linked devices'), h('p', { class: 'small mut' }, 'Loading…'));
  const restarting = (what) => { modal('Restarting', h('p', {}, `${what} VoiceLink is restarting. This page reloads in a few seconds. If it does not come back, start VoiceLink again.`)); setTimeout(() => location.reload(), 8000); };
  const run = (p, opt) => api(p, opt).then(draw).catch(errT);
  let linkForm = false;
  function draw(v) {
    const act = v.profiles.list.find((x) => x.id === v.activeProfile);
    const name = h('input', { value: v.device.name, maxlength: 40, 'aria-label': 'Device name' });
    const pname = h('input', { placeholder: 'New profile name', maxlength: 40, 'aria-label': 'New profile name' });
    const url = h('input', { placeholder: 'Other device address, like https://100.101.102.103:3051', 'aria-label': 'Other device address' });
    const code = h('input', { placeholder: 'Code shown on it', inputmode: 'numeric', maxlength: 9, 'aria-label': 'Pairing code' });
    const botLine = (b) => h('div', { class: 'small' }, h('span', { class: 'dot ' + (b.standby || b.paused ? '' : b.status) }), ' ', h('b', {}, b.name), ': ',
      b.paused ? 'moved away (not running)' : b.standby ? 'paused (in use elsewhere)' : b.status === 'online' ? (b.voice.length ? `running · ${b.voice.join(', ')}` : 'running') : b.status);
    box.replaceChildren(h('div', { class: 'row' }, h('b', { class: 'grow' }, 'This device, profiles and linked devices'), h('button', { class: 'btn sm', onclick: (e) => { e.currentTarget.disabled = true; run('/admin/peers/refresh', { method: 'POST' }); } }, ic('refresh', 'sm'), 'Refresh')),
      h('div', { class: 'col' }, h('b', {}, 'This device'),
        h('div', { class: 'row' }, name, h('button', { class: 'btn', onclick: () => run('/admin/device', { method: 'PUT', body: { name: name.value } }).then(() => toast('Saved')) }, 'Save')),
        h('p', { class: 'small mut' }, `ID ${v.device.id} · profile ${act?.name || 'Default'}. The name shows on your other devices and in their warnings.`)),
      h('div', { class: 'sec' }, h('b', {}, 'Profiles'),
        h('p', { class: 'small mut' }, 'Each profile has its own bots, sounds, soundboards, schedules and settings. Switching restarts VoiceLink and shows only that profile\'s data; the others stay saved. A new profile starts empty, with the same accounts.'),
        h('div', { class: 'list' }, v.profiles.list.map((p) => h('div', { class: 'li' }, ic('user', 'sm'), h('div', { class: 'grow' }, h('b', {}, p.name), p.id === v.activeProfile ? h('span', { class: 'badge ok' }, 'In use') : null),
          p.id === v.activeProfile ? null : h('button', { class: 'btn sm', onclick: async () => { if (await confirmBox(`Switch to the profile "${p.name}"? VoiceLink restarts and then shows only that profile's bots and data. If your account is not in that profile, sign in with one that is.`, 'Switch', false)) api(`/admin/profiles/${p.id}/use`, { method: 'POST' }).then(() => restarting(`Switching to ${p.name}.`)).catch(errT); } }, 'Use'),
          h('button', { class: 'btn sm icon ghost', 'aria-label': `Actions for ${p.name}`, onclick: (e) => pop(e.currentTarget, [
            { icon: 'tune', label: 'Rename', fn: async () => { const n = prompt('New name', p.name); if (n) run(`/admin/profiles/${p.id}`, { method: 'PATCH', body: { name: n } }); } },
            p.id === 'default' || p.id === v.activeProfile ? null : { icon: 'trash', label: 'Delete', danger: true, fn: async () => { if (await confirmBox(`Delete the profile "${p.name}" and all its bots, sounds and data? This cannot be undone.`, 'Delete')) run(`/admin/profiles/${p.id}`, { method: 'DELETE' }); } }]) }, ic('more', 'sm'))))),
        h('div', { class: 'row' }, pname, h('button', { class: 'btn', onclick: () => run('/admin/profiles', { method: 'POST', body: { name: pname.value } }).then(() => toast('Profile created')) }, 'Create'))),
      h('div', { class: 'sec' }, h('b', {}, 'Linked devices'),
        h('p', { class: 'small mut' }, 'Link your other VoiceLink servers, for example the Raspberry Pi and this PC. Then each bot runs on one device at a time: the other shows where it runs and can take it over, and you can copy all data across. They must reach each other: same network, Tailscale (works from anywhere), or an online address. Even unlinked, a device that sees its bot in use elsewhere steps back instead of fighting.'),
        v.peers.length ? h('div', { class: 'list' }, v.peers.map((p) => h('div', { class: 'li', style: 'align-items:flex-start' }, h('span', { class: 'dot ' + (p.ok ? 'online' : '') }),
          h('div', { class: 'grow col', style: 'gap:4px' }, h('div', { class: 'row' }, h('b', {}, p.name), h('span', { class: 'small mut' }, p.ok ? `profile ${p.profile} · v${p.version}` : `unreachable${p.error ? ': ' + p.error : ''}`)),
            h('div', { class: 'small mut ell' }, p.url || ''), p.ok ? (p.bots.length ? p.bots.map(botLine) : h('div', { class: 'small mut' }, 'No bots.')) : null),
          h('button', { class: 'btn sm icon ghost', 'aria-label': `Actions for ${p.name}`, onclick: (e) => pop(e.currentTarget, [
            { icon: 'download', label: `Get all data from ${p.name}`, fn: async () => { if (await confirmBox(`Replace ALL data in this device's profile "${act?.name}" (accounts, bots, sounds, settings) with the data from ${p.name}? This device's current data is kept in a pre-restore folder. VoiceLink restarts.`, 'Replace data here')) api(`/admin/peers/${p.id}/pull`, { method: 'POST' }).then(() => restarting(`Data copied from ${p.name}.`)).catch(errT); } },
            { icon: 'upload', label: `Send my data to ${p.name}`, fn: async () => { if (await confirmBox(`Replace ALL data on ${p.name} (its profile "${p.profile || '?'}") with this device's data? Its current data is kept in a pre-restore folder there, and it restarts.`, `Replace data on ${p.name}`)) api(`/admin/peers/${p.id}/push`, { method: 'POST' }).then(() => toast(`Sent. ${p.name} restarts.`)).catch(errT); } },
            '-', { icon: 'trash', label: 'Unlink', danger: true, fn: async () => { if (await confirmBox(`Unlink ${p.name}? Both devices forget each other.`, 'Unlink')) run(`/admin/peers/${p.id}`, { method: 'DELETE' }); } }]) }, ic('more', 'sm'))))) : h('p', { class: 'small' }, 'No linked devices yet.'),
        v.code ? h('div', { class: 'box col' }, h('b', {}, `Pairing code: ${v.code.code.replace(/(\d{4})(\d{4})/, '$1 $2')}`), h('p', { class: 'small mut' }, `On the other device: Admin → Linked devices → Link to a device. Enter this code and one of these addresses (valid for 10 minutes):`), v.code.urls.map((u) => h('code', {}, u)), h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => run('/admin/link/code', { method: 'DELETE' }).then(() => api('/admin/devices').then(draw)) }, 'Close')))
          : null,
        linkForm ? h('div', { class: 'col' }, url, h('div', { class: 'row' }, code, h('button', { class: 'btn pri', onclick: (e) => { e.currentTarget.disabled = true; api('/admin/link', { method: 'POST', body: { url: url.value, code: code.value } }).then((x) => { linkForm = false; draw(x); toast('Linked'); }).catch((x) => { e.target.disabled = false; errT(x); }); } }, 'Link'), h('button', { class: 'btn', onclick: () => { linkForm = false; draw(v); } }, 'Cancel')))
          : h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => api('/admin/link/code', { method: 'POST' }).then(() => api('/admin/devices').then(draw)).catch(errT) }, 'Show pairing code'), h('button', { class: 'btn', onclick: () => { linkForm = true; draw(v); } }, 'Link to a device…'))));
  }
  api('/admin/devices').then(draw).catch(errT);
  return box;
}

// Admin: how friends reach this server. Best online (a link that works anywhere); otherwise Tailscale on every computer.
const GUIDE = 'https://github.com/jpmb0816/voicelink/blob/main/docs/SETUP.md#5b-let-friends-connect-from-anywhere';
function friendsBox(n) {
  if (!n) return null;
  const ext = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
  const links = (l) => h('div', { class: 'col' }, l.map((x) => h('div', { class: 'row' }, h('code', { class: 'grow ell' }, x.url),
    x.cert ? null : h('span', { class: 'badge warn', title: 'The certificate does not cover this address yet: run npm run cert -- --force on the server, then restart it.' }, 'certificate'),
    h('button', { class: 'btn sm', onclick: () => navigator.clipboard.writeText(x.url).then(() => toast('Copied')) }, 'Copy'))));
  return h('div', { class: 'box col' }, h('b', {}, 'Let friends connect'),
    h('p', { class: 'small mut' }, 'Friends open VoiceLink in their browser, or in the Windows soundboard app, with a link to this server. Links below only work at home unless you do one of these:'),
    h('div', { class: 'sec' }, h('b', {}, '1. Best: put VoiceLink online'),
      h('p', { class: 'small mut' }, 'Then friends just open one link from anywhere. Run VoiceLink on a small cloud server (VPS), or publish it from this computer with Tailscale Funnel or Cloudflare Tunnel (no router changes). Before you do: keep sign-ups off or with approval (above), and turn on two-factor for admins.')),
    h('div', { class: 'sec' }, h('b', {}, '2. Otherwise: Tailscale on every computer'),
      h('p', { class: 'small mut' }, 'Install Tailscale on this server, on your computer and on each friend\'s computer or phone. In the Tailscale admin console, share this machine with your friends. They then open:'),
      n.tailscale.length ? links(n.tailscale) : h('p', { class: 'small' }, 'Tailscale is not on this server yet. ', ext('https://tailscale.com/download', 'Download Tailscale'), ', then reload this page.')),
    n.lan.length ? h('div', { class: 'sec' }, h('b', {}, 'Same home network'), links(n.lan)) : null,
    h('p', { class: 'small' }, ext(GUIDE, 'Step-by-step guide'), ' · The certificate warning is normal for these links: accept it once per device.'));
}

function remoteQwenBox() {
  const route = '/admin/remote-qwen';
  const label = h('span', { class: 'small mut', role: 'status' }, 'Checking settings…');
  const code = h('input', { type: 'password', autocomplete: 'off', spellcheck: false, maxlength: 160, placeholder: 'VLQ1|…', 'aria-label': 'Remote Qwen pairing code' });
  const save = h('button', { class: 'btn pri', onclick: () => change('PUT') }, 'Test and save');
  const forget = h('button', { class: 'btn danger', disabled: true, onclick: async () => {
    if (await confirmBox('Disconnect the remote Qwen PC for everyone?', 'Disconnect')) change('DELETE');
  } }, 'Disconnect');
  let address = '';
  async function change(method) {
    save.disabled = forget.disabled = true;
    if (method === 'PUT') label.textContent = 'Checking PC…';
    try {
      const data = await api(route, { method, body: method === 'PUT' ? { code: code.value.trim() } : undefined });
      address = data.address;
      if (method !== 'GET') { VOICES = null; code.value = ''; }
      label.textContent = address ? (method === 'PUT' ? 'Connected to ' : 'Paired with ') + address : 'No PC paired';
      code.placeholder = address ? 'Leave blank to test the paired PC' : 'VLQ1|…';
    } catch (err) { label.textContent = err.message; }
    finally { save.disabled = false; forget.disabled = !address; }
  }
  change('GET');
  return h('div', { class: 'box col' }, h('b', {}, 'Remote Qwen'),
    h('p', { class: 'small mut' }, 'Run Start.cmd on your PC and paste its private pairing code. Anyone using Remote PC in TTS sends their text to this computer.'),
    h('label', { class: 'f' }, 'PC pairing code', code),
    h('div', { class: 'row' }, save, forget), label);
}

async function renderAdmin(main) {
  let d; try { d = await api('/admin'); } catch (e) { errT(e); S.page = 'bot'; return renderMain(); }
  const upd = (id, body) => api(`/admin/accounts/${id}`, { method: 'PATCH', body }).then(() => renderAdmin(main)).catch(errT);
  const setS = (body) => api('/admin/settings', { method: 'PUT', body }).then(() => toast('Saved')).catch(errT);
  const st = { active: 'ok', pending: 'warn', disabled: 'bad' };
  main.replaceChildren(h('header', { class: 'hdr' }, h('button', { class: 'btn icon ghost menubtn', 'aria-label': 'Menu', onclick: () => drawer(true) }, ic('menu')), ic('shield'), h('b', { class: 'grow' }, 'Admin'), h('button', { class: 'btn', onclick: () => { S.page = 'bot'; renderMain(); } }, 'Back to bots')),
    h('div', { class: 'admin' },
      h('div', { class: 'box col' }, h('b', {}, 'Sign-ups'),
        h('label', { class: 'switch' }, h('span', {}, 'Allow new accounts', h('div', { class: 'small mut' }, 'Show "Create account" on the sign-in page.')), h('input', { type: 'checkbox', checked: d.settings.registration, onchange: (e) => setS({ registration: e.target.checked }) })),
        h('label', { class: 'switch' }, h('span', {}, 'Require admin approval', h('div', { class: 'small mut' }, 'New accounts wait as Pending until approved.')), h('input', { type: 'checkbox', checked: d.settings.approval, onchange: (e) => setS({ approval: e.target.checked }) }))),
      remoteQwenBox(),
      devicesBox(),
      friendsBox(d.network),
      h('div', { class: 'box' }, h('b', {}, `Accounts (${d.accounts.length})`), h('div', { style: null, class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, ['User', 'Role', 'Status', 'Bots', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, d.accounts.map((a) => h('tr', {},
          h('td', {}, h('div', { class: 'row' }, h('span', { class: 'dot ' + (a.online ? 'online' : ''), title: a.online ? 'Online' : 'Offline' }), h('b', {}, a.username), a.id === S.me.id ? h('span', { class: 'badge' }, 'You') : null)),
          h('td', {}, h('span', { class: 'badge ' + (a.role === 'admin' ? 'acc' : '') }, a.role), a.tfa ? h('span', { class: 'badge ok', title: 'Two-factor on' }, '2FA') : null), h('td', {}, h('span', { class: 'badge ' + st[a.status] }, a.status)), h('td', {}, a.bots),
          h('td', {}, h('div', { class: 'row', style: null }, a.status === 'pending' ? h('button', { class: 'btn sm pri', onclick: () => upd(a.id, { status: 'active' }) }, ic('check', 'sm'), 'Approve') : null,
            a.id !== S.me.id ? h('button', { class: 'btn sm icon ghost', 'aria-label': `Actions for ${a.username}`, onclick: (e) => pop(e.currentTarget, [
              { icon: 'shield', label: a.role === 'admin' ? 'Remove admin' : 'Make admin', fn: () => upd(a.id, { role: a.role === 'admin' ? 'user' : 'admin' }) },
              a.tfa ? { icon: 'key', label: 'Reset two-factor', fn: async () => { if (await confirmBox(`Turn off two-factor for ${a.username}? Use this if they lost their phone.`, 'Reset')) upd(a.id, { reset2fa: true }); } } : null,
              a.status === 'disabled' ? { icon: 'check', label: 'Enable', fn: () => upd(a.id, { status: 'active' }) } : { icon: 'lock', label: 'Disable', fn: () => upd(a.id, { status: 'disabled' }) },
              '-', { icon: 'trash', label: 'Delete account', danger: true, fn: async () => { if (await confirmBox(`Delete ${a.username} and their bots?`, 'Delete')) api(`/admin/accounts/${a.id}`, { method: 'DELETE' }).then(() => renderAdmin(main)).catch(errT); } }]) }, ic('more', 'sm')) : null))))))))));
  $('.tw').style.overflowX = 'auto';
  const AA = { bot: '', source: '', q: '', rows: [] }, list = h('div', { class: 'list' }), fbox = h('div', {}), more = h('button', { class: 'btn sm hide' }, 'Load older');
  const bots = await api('/bots').catch(() => []);
  const loadA = async (older) => { try { const qs = new URLSearchParams({ bot: AA.bot, source: AA.source, q: AA.q, ...(older ? { before: AA.rows.at(-1).id } : {}) }); const l = await api('/admin/audit?' + qs); AA.rows = older ? AA.rows.concat(l) : l; list.replaceChildren(...(AA.rows.length ? AA.rows.map((r) => auditRow(r, true)) : [h('p', { class: 'mut small' }, 'No entries.')])); more.classList.toggle('hide', l.length < 100); } catch (e) { errT(e); } };
  const drawF = () => fbox.replaceChildren(h('div', { class: 'col' }, h('select', { 'aria-label': 'Bot', onchange: (e) => { AA.bot = e.target.value; drawF(); loadA(); } }, h('option', { value: '' }, 'All bots and account events'), bots.map((b) => h('option', { value: b.id, selected: String(b.id) === AA.bot }, b.name))),
    auditFilters((o) => { Object.assign(AA, o); keepFocus(drawF); loadA(); }, { ...AA, url: `/api/admin/audit?bot=${AA.bot}` })));
  more.onclick = () => loadA(true);
  // health
  const hb = h('div', { class: 'col' }), GB = (n) => n == null ? '–' : (n / 1e9).toFixed(1) + ' GB', dur = (s) => s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m` : `${Math.floor(s / 86400)}d ${Math.floor(s % 86400 / 3600)}h`;
  const bar = (pct, warn = 70, bad = 90) => h('div', { class: 'meter big' }, Object.assign(h('i'), { className: pct >= bad ? 'm-bad' : pct >= warn ? 'm-warn' : '' })), stat = (label, value, pct) => { const m = pct == null ? null : bar(pct); if (m) m.firstChild.style.width = Math.min(100, pct) + '%'; return h('div', { class: 'stat' }, h('div', { class: 'small mut' }, label), h('b', {}, value), m); };
  const loadH = async () => {
    if (!document.body.contains(hb)) return clearInterval(S.hT);
    try {
      const d = await api('/admin/health'), mu = 100 * (1 - d.mem.free / d.mem.total), du = d.disk ? 100 * (1 - d.disk.free / d.disk.total) : null;
      hb.replaceChildren(h('div', { class: 'stats' }, stat('CPU', `${d.cpu}% · ${d.cores} cores`, d.cpu), stat('Temperature', d.temp == null ? 'n/a' : `${d.temp.toFixed(1)} °C`, d.temp == null ? null : d.temp / 0.85), stat('Memory', `${GB(d.mem.total - d.mem.free)} / ${GB(d.mem.total)}`, mu), stat('Disk (data)', d.disk ? `${GB(d.disk.free)} free` : 'n/a', du),
        stat('VoiceLink', `up ${dur(d.uptime)} · ${Math.round(d.mem.rss / 1e6)} MB`), stat('Load', d.load.join(' / ')), stat('Live connections', d.clients), stat('Speech-to-text', d.stt.status)),
        h('div', { class: 'list' }, d.bots.map((b) => h('div', { class: 'li' }, h('span', { class: 'dot ' + b.status }), h('div', { class: 'grow' }, h('div', { class: 'row' }, h('b', { class: 'ell' }, b.name), h('span', { class: 'small mut' }, b.gateway != null && b.gateway >= 0 ? `gateway ${b.gateway} ms` : b.status)),
          b.sessions.map((x) => h('div', { class: 'small mut ell' }, `${x.where} · voice ${x.ping ?? '–'} ms · ${x.listeners} listening · up ${x.since ? dur(Math.round((Date.now() - x.since) / 1000)) : '–'}${x.reconnects ? ` · ${x.reconnects} reconnects` : ''}${x.rejoining ? ' · reconnecting' : ''}`)))))));
    } catch {}
  };
  // backup
  const pass = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'Backup passphrase (8+ characters)', 'aria-label': 'Backup passphrase' });
  const rfile = h('input', { type: 'file', accept: '.vlbk', 'aria-label': 'Backup file' }), rpass = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Passphrase used for that backup', 'aria-label': 'Restore passphrase' });
  const dl = async (e) => { const b = e.currentTarget; b.disabled = true; try { const r = await api('/admin/backup', { method: 'POST', body: { passphrase: pass.value } }); const a = h('a', { href: URL.createObjectURL(await r.blob()), download: `voicelink-${new Date().toISOString().slice(0, 10)}.vlbk` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); toast('Backup downloaded'); pass.value = ''; } catch (x) { errT(x); } b.disabled = false; };
  const restore = async (e) => {
    if (!rfile.files[0]) return toast('Pick a backup file', true);
    if (!await confirmBox('Restore replaces ALL accounts, bots, sounds and settings with the backup, then restarts the server. Current data is kept in a pre-restore folder.', 'Restore')) return;
    const fd = new FormData(); fd.append('file', rfile.files[0]); fd.append('passphrase', rpass.value);
    const b = e.currentTarget; b.disabled = true;
    try { const r = await api('/admin/restore', { method: 'POST', form: fd }); modal('Restoring', h('p', {}, `Backup checked (${r.accounts} accounts, ${r.sounds} sounds). The server is restarting. This page reloads in a few seconds. If it does not come back, start VoiceLink again.`)); setTimeout(() => location.reload(), 6000); }
    catch (x) { errT(x); b.disabled = false; }
  };
  $('.admin').append(h('div', { class: 'box col' }, h('div', { class: 'row' }, h('b', { class: 'grow' }, 'System health'), h('span', { class: 'small mut' }, 'Updates every 5 s')), hb),
    h('div', { class: 'box col' }, h('b', {}, 'Backup'), h('p', { class: 'small mut' }, 'Downloads an encrypted file with all accounts, bots (tokens), schedules, sounds and settings. Keep the passphrase safe: without it the file cannot be opened.'), h('div', { class: 'row' }, pass, h('button', { class: 'btn pri', onclick: dl }, ic('download', 'sm'), 'Download')),
      h('div', { class: 'sec' }, h('b', {}, 'Restore'), rfile, h('div', { class: 'row' }, rpass, h('button', { class: 'btn danger', onclick: restore }, ic('upload', 'sm'), 'Restore')))));
  clearInterval(S.hT); S.hT = setInterval(loadH, 5000); loadH();
  drawF(); $('.admin').append(h('div', { class: 'box col' }, h('b', {}, 'Audit log'), h('p', { class: 'small mut' }, 'Sign-ins, admin changes and bot actions from every source.'), fbox, list, more)); loadA();
}

boot().catch((e) => { $('#app').replaceChildren(h('div', { class: 'empty' }, 'Could not load. ', e.message)); });
