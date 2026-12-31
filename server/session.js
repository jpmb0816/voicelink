'use strict';
// One voice session = one bot in one guild.
const OpusScript = require('opusscript');
const { Mixer, FRAME } = require('./mixer');
const { Vad } = require('./vad');
const tts = require('./tts');
const { q } = require('./db');
const clips = require('./clips');

// Speech-band filter (250 Hz–3.5 kHz) for voice detection only: 2 cheap biquads, audio itself is untouched
function bqc(type, f, q = 0.707) { const w = 2 * Math.PI * f / 48000, a = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + a;
  const b = type === 'hp' ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [(1 - c) / 2, 1 - c, (1 - c) / 2];
  return [b[0] / a0, b[1] / a0, b[2] / a0, -2 * c / a0, (1 - a) / a0]; }
const BQ_HP = bqc('hp', 250), BQ_LP = bqc('lp', 3500);
function biq(k, z, x) { const y = k[0] * x + k[1] * z[0] + k[2] * z[1] - k[3] * z[2] - k[4] * z[3]; z[1] = z[0]; z[0] = x; z[3] = z[2]; z[2] = y; return y; }

// Normalized autocorrelation peak over voice pitch lags (8 kHz signal, 80-400 Hz): ~1 = periodic voice, ~0 = noise/clicks
function pitch(x) { let best = 0, lag = 0;
  for (let l = 20; l <= 100; l++) { let c = 0, e1 = 0, e2 = 0; for (let i = 0; i + l < x.length; i++) { c += x[i] * x[i + l]; e1 += x[i] * x[i]; e2 += x[i + l] * x[i + l]; }
    const r = e1 && e2 ? c / Math.sqrt(e1 * e2) : 0; if (r > best) { best = r; lag = l; } }
  return { p: best, lag }; }

class Session {
  constructor(bot, guildId) {
    this.bot = bot; this.guildId = guildId;
    this.channelId = null; this.selfMute = false; this.selfDeaf = false;
    this.follow = null; this.lock = null; this.talker = null;
    this.speaking = new Set(); this.uidx = new Map(); this.decoders = new Map();
    this.queue = []; this.history = []; this.playing = null; this.ttsBusy = false;
    this._autosave = setInterval(() => { if (this.music) this.saveState(); }, 10000); this._autosave.unref?.();
    try { const r = q('SELECT data FROM sess_state WHERE bot_id=? AND guild_id=?').get(bot.id, guildId); if (r) { const d = JSON.parse(r.data);
      const ok = (x) => x && typeof x.label === 'string' && (x.yt || x.text || (x.file && require('fs').existsSync(x.file)));
      this.history = (d.history || []).filter(ok); this.musicQ = (d.musicQ || []).filter(ok); if (d.cur?.item && ok(d.cur.item)) this.musicQ.unshift({ ...d.cur.item, ss: d.cur.pos || 0 }); // resume where it stopped
      this.repeat = d.repeat || 'off';
      queueMicrotask(() => { if (!this.mixer) return; if (d.vol != null) this.mixer.musicVol = d.vol; if (d.ttsVol != null) this.mixer.ttsVol = d.ttsVol; if (d.sfxVol != null) this.mixer.sfxVol = d.sfxVol; if (d.masterVol != null) this.mixer.masterVol = d.masterVol; }); } } catch {}
    this.reconnects = 0; this.rejoining = false; this.since = null;
    this.mixer = new Mixer((stream) => this.bot.voicePlay(this, stream));
    this.mixer.onDuck = (g, why) => this.bot.hub.toGuild(this.bot.id, this.guildId, { t: 'duck', g: Math.round(g * 100) / 100, why });
  }
  idx(uid) { if (!this.uidx.has(uid)) this.uidx.set(uid, this.uidx.size + 1); return this.uidx.get(uid); }

  // Control lock: one account controls at a time. Returns error string or null.
  claim(c, force = false) {
    if (c.rights && ![...c.rights].some((r) => r !== 'listen' && r !== 'chat')) return 'You only have listen access to this bot.';
    if (c.discord) return null;
    const l = this.lock;
    if (!l || l.accountId === c.acct.id || !this.bot.hub.accountOnline(l.accountId)) {
      this.lock = { accountId: c.acct.id, username: c.acct.username, device: c.device, since: l?.accountId === c.acct.id ? l.since : Date.now() };
      if (!l || l.accountId !== c.acct.id) this.bot.emitRoom(this.guildId);
      return null;
    }
    if (force && c.role === 'owner') { this.bot.log(`${c.acct.username} took control from ${l.username}`); this.bot.emitEvent?.('control.takeover', { guildId: this.guildId, by: c.acct.username, from: l.username }); this.lock = null; return this.claim(c); }
    return `In use by ${l.username} (${l.device}) in ${this.where()}`;
  }
  isBot(u) { // own bot, any VoiceLink bot, or any Discord bot user
    const c = this.bot.client; if (u === c?.user?.id) return true;
    for (const b of this.bot.hub.bots.values()) if (b.client?.user?.id === u) return true;
    return !!(c?.users.cache.get(u)?.bot || c?.guilds.cache.get(this.guildId)?.voiceStates.cache.get(u)?.member?.user?.bot);
  }
  release(accountId) { if (this.lock && (!accountId || this.lock.accountId === accountId)) { this.lock = null; this.talker = null; this.bot.emitRoom(this.guildId); } }
  where() { return this.bot.where(this.guildId, this.channelId); }

  async join(channelId, by) {
    await this.bot.voiceJoin(this, channelId);
    const moved = this.channelId && this.channelId !== channelId;
    if (!moved && !this.since) this.since = Date.now();
    this.channelId = channelId; this.bot.saveVoice?.(this.guildId, channelId);
    this.bot.log(`${by} ${moved ? 'moved bot to' : 'joined'} ${this.where()}`);
    this.bot.emitRoom(this.guildId); this.bot.emitGuilds();
    clips.onJoin(this);
    this.bot.emitEvent?.('bot.join', { guildId: this.guildId, channelId, by });
  }
  leave(by) {
    this.bot.voiceLeave(this);
    if (by) this.bot.log(`${by} disconnected bot from ${this.where()}`);
    this.cleanup();
  }
  cleanup() {
    if (this.playing) { this.playing.cancel = true; tts.jobs.stop(this.playing); }
    clips.end(this);
    this.bot.saveVoice?.(this.guildId, null); this.since = null; this.rejoining = false;
    if (this.channelId) this.bot.emitEvent?.('bot.leave', { guildId: this.guildId, channelId: this.channelId });
    this.channelId = null; this.talker = null; this.lock = null; this.follow = null;
    this.queue.length = 0; this.music = null; this.mixer.stopClips(); this.mixer.mic.length = 0;
    this.speaking.clear(); for (const t of this.spkT?.values() || []) clearTimeout(t); this.spkT?.clear(); this.vad?.clear(); this.bpf?.clear(); this.ai?.clear(); for (const d of this.decoders.values()) d.delete?.(); this.decoders.clear();
    this.bot.emitRoom(this.guildId); this.bot.emitGuilds();
  }
  setSelf({ mute, deaf }, by) {
    if (typeof mute === 'boolean') this.selfMute = mute;
    if (typeof deaf === 'boolean') this.selfDeaf = deaf;
    this.bot.voiceSelf(this);
    if (this.player) this.selfMute ? this.player.pause() : this.player.unpause(); // muted = nothing is sent
    this.bot.log(`${by} set bot ${this.selfMute ? 'muted' : 'unmuted'}, ${this.selfDeaf ? 'deafened' : 'undeafened'}`);
    this.bot.emitRoom(this.guildId);
  }

  // Incoming Discord opus packet from a user -> mono PCM to listeners
  onOpus(uid, packet) {
    if (!this.botIds) this.botIds = new Map();
    let isB = this.botIds.get(uid); if (isB === undefined) this.botIds.set(uid, isB = this.isBot(uid));
    if (!isB) clips.push(this, uid, packet); // clips keep the raw opus packets
    this.ring(uid);
    // Decoding + speech detection are only needed for live listeners, or to duck music under real voice: skip them otherwise (most of the CPU).
    if (!this.bot.hub.listening(this.bot.id, this.guildId) && !(this.music && !isB && this.bot.settings?.duckTalk !== false)) return;
    let d = this.decoders.get(uid);
    if (!d) { d = new OpusScript(48000, 2); this.decoders.set(uid, d); }
    let pcm;
    try { pcm = d.decode(packet); } catch { return; }
    const n = Math.min(FRAME, pcm.length / 4), out = Buffer.alloc(3 + n * 2);
    out[0] = 1; out.writeUInt16LE(this.idx(uid), 1);
    for (let i = 0; i < n; i++) out.writeInt16LE((pcm.readInt16LE(i * 4) + pcm.readInt16LE(i * 4 + 2)) >> 1, 3 + i * 2);
    // Lite VAD: voice = loud vs. this user's adaptive noise floor for 3+ frames (60 ms); ignores steady hum/fans
    // Voice detector: speech-band energy vs. this user's noise floor + speech-band share + pitch (periodicity 80-400 Hz)
    const flt = this.bot.settings?.voiceFilter !== false, bp = (this.bpf ||= new Map()).get(uid) || this.bpf.set(uid, [new Float64Array(4), new Float64Array(4)]).get(uid);
    let e = 0, eAll = 0; const ds = new Float32Array(Math.floor(n / 6));
    for (let i = 0; i < n; i++) { const r = out.readInt16LE(3 + i * 2), x = biq(BQ_HP, bp[0], biq(BQ_LP, bp[1], r)); eAll += r * r; e += x * x; if (i % 6 === 0 && i / 6 < ds.length) ds[i / 6] = x; }
    const rms = Math.sqrt((flt ? e : eAll) / (n || 1)), v = (this.vad ||= new Map()).get(uid) || { floor: rms || 100, hist: 0 };
    v.floor = rms < v.floor ? v.floor * 0.9 + rms * 0.1 : v.floor * 0.995 + rms * 0.005; // falls fast, rises slowly
    let voiced = rms > Math.max(250, v.floor * 2.5);
    if (flt && Vad.ready()) { // AI speech detector decides (loudness gate above keeps it idle on silence)
      const ai = (this.ai ||= new Map()).get(uid) || this.ai.set(uid, new Vad()).get(uid);
      if (rms > Math.max(120, v.floor * 1.5)) { const mono = new Int16Array(n); for (let i = 0; i < n; i++) mono[i] = out.readInt16LE(3 + i * 2); ai.push(mono, n); } else ai.prob *= 0.5;
      voiced = voiced && ai.prob > 0.6;
    } else if (voiced && flt) { // most energy in voice band + periodic (pitch) + pitch moves smoothly + loudness fluctuates like syllables
      const pk = pitch(ds), stable = v.lag && Math.abs(pk.lag - v.lag) <= 8;
      v.env = (v.env || []).concat(rms).slice(-40); const mean = v.env.reduce((p, q) => p + q, 0) / v.env.length;
      const mod = Math.sqrt(v.env.reduce((p, q) => p + (q - mean) ** 2, 0) / v.env.length) / (mean || 1); // ~0 for steady tones/beeps
      voiced = e / (eAll || 1) > 0.4 && pk.p > 0.5 && (stable || pk.p > 0.75) && (v.env.length < 10 || mod > 0.18);
      v.lag = pk.p > 0.5 ? pk.lag : 0;
    } else if (flt) { v.env = (v.env || []).concat(rms).slice(-40); v.lag = 0; }
    v.hist = ((v.hist << 1) | (voiced ? 1 : 0)) & 31; this.vad.set(uid, v); // last 5 frames (100 ms)
    v.hits = (v.hist & 1) + (v.hist >> 1 & 1) + (v.hist >> 2 & 1) + (v.hist >> 3 & 1) + (v.hist >> 4 & 1);
    if (v.hits >= 3 && !isB && this.bot.settings?.duckTalk !== false) this.mixer.lastTalk = Date.now(); // real voice -> duck music
    this.bot.hub.audio(this.bot.id, this.guildId, out);
  }
  ring(uid) { // green ring: any audio from Discord, off after 500 ms of no packets
    if (!this.speaking.has(uid)) this.setSpeaking(uid, true);
    clearTimeout(this.spkT?.get(uid)); (this.spkT ||= new Map()).set(uid, setTimeout(() => { this.spkT.delete(uid); this.setSpeaking(uid, false); }, 500));
  }
  setSpeaking(uid, on) {
    if (on === this.speaking.has(uid)) return;
    on ? this.speaking.add(uid) : this.speaking.delete(uid);
    this.bot.hub.toGuild(this.bot.id, this.guildId, { t: 'speaking', id: uid, on });
  }

  pushMic(c, int16) {
    if (!this.channelId || this.selfMute) return;
    if (this.talker !== c.id) {
      if (this.claim(c)) return;
      this.talker = c.id; this.bot.emitRoom(this.guildId);
    }
    this.mixer.pushMic(int16);
  }

  enqueue(item) {
    if (item.text && item.engine === 'remote') tts.remote.validate(item.text, item.voice);
    else if (item.text && item.engine === 'qwen') tts.qwen.validate(item.text, item.voice);
    else if (item.text && item.engine && item.engine !== 'edge') throw new Error('Unknown speech engine.');
    if (item.sequential && this.queue.length >= 20) throw new Error('Queue is full (20).');
    item.id = Math.random().toString(36).slice(2, 9);
    if (item.yt) return item.add ? this.addMusic(item) : this.playMusic(item); // music plays in the background
    if (item.sequential) {
      delete item.sequential;
      this.queue.push(item);
      if (this.ttsBusy) this.emitQueue();
      else this.drain();
      return;
    }
    const { multi, keep, over } = item, it = this.playing, c = this.curClip; delete item.multi; delete item.keep; delete item.over;
    this.layers = this.layers || []; // sounds playing under the newest one: [{ item, clip }]
    if ((over || (multi && !it?.text)) && it && c) { // play together
      this.layers.push({ item: it, clip: c }); while (this.layers.length >= this.lim('sounds')) this.dropLayer(this.layers[0]);
    } else { // takes over at once; keep = only the newest sound is replaced (restart, seek)
      if (it) { it.cancel = true; tts.jobs.stop(it); }
      if (keep) { if (c) this.mixer.stopClip(c); } else { for (const l of this.layers) l.item.cancel = true; this.layers = []; this.mixer.stopClips(true); }
    }
    this.playing = null; this.curClip = null; this.ttsBusy = false; if (!over && !keep) this.queue.length = 0;
    this.queue.unshift(item); this.drain();
  }
  playOver(item, spam) { // Discord panel: never cuts off anything that is playing
    const own = spam && (this.layers || []).find((l) => l.item.uid === item.uid); // desktop app spam: at the limit, the person's oldest sound makes room
    if (own && (this.layers.length + (this.playing ? 1 : 0) >= this.lim('sounds'))) this.dropLayer(own);
    if ((this.layers?.length || 0) + (this.playing ? 1 : 0) >= this.lim('sounds')) throw new Error(`${this.lim('sounds')} sounds are already playing. Try again in a moment.`);
    if (this.playing && !this.curClip) throw new Error('Speech is about to start. Try again in a moment.');
    this.enqueue({ ...item, over: true });
  }
  stopMine(uid) { for (const x of [...(this.layers || []).map((l) => l.item), this.playing]) if (x?.uid === uid) this.stopOne(x.id); }
  dropLayer(l) { l.item.cancel = true; this.layers = this.layers.filter((x) => x !== l); this.mixer.stopClip(l.clip); }
  stopOne(id) { // one sound; the rest keep playing
    const l = this.layers?.find((x) => x.item.id === id);
    if (l) this.dropLayer(l); else if (this.playing?.id === id) { this.playing.cancel = true; tts.jobs.stop(this.playing); if (this.curClip) this.mixer.stopClip(this.curClip); } else return null;
    this.emitQueue(); return l ? l.item : this.playing;
  }
  async drain() {
    if (this.ttsBusy || !this.queue.length || !this.channelId) return;
    this.ttsBusy = true;
    const item = this.queue.shift(); this.playing = item; this.emitQueue();
    try {
      let input = item.file;
      if (item.text) input = (await tts.synth(item.text, item)).stream;
      if (item.cancel) { input?.destroy?.(); throw 0; }
      const ss = item.ss || 0; delete item.ss;
      const pr = this.mixer.playClip(input, { label: item.label, tts: !!item.text, ss, max: item.max }); this.curClip = this.mixer.clips[this.mixer.clips.length - 1];
      const clip = await pr; this.emitQueue(); // duration now known
      await new Promise((r) => { const t = setInterval(() => { if (item.cancel || !this.mixer.clips.includes(clip)) { clearInterval(t); r(); } }, 40); });
      this.remember(item); this.history.length = Math.min(this.history.length, this.lim('hist'));
    } catch (e) { if (e && !item.cancel) this.bot.log(`Audio error: ${e.message}`); }
    if (this.playing !== item) { // newer audio owns the player
      const n = this.layers?.length; if (n) { this.layers = this.layers.filter((l) => l.item !== item); if (this.layers.length !== n) this.emitQueue(); }
      return;
    }
    const again = this.fxLoop && !item.cancel && !item.text && !item.uid && !this.queue.length && this.channelId; this.curClip = null;
    const next = !again && (this.layers = (this.layers || []).filter((l) => this.mixer.clips.includes(l.clip))).pop();
    if (next) { this.playing = next.item; this.curClip = next.clip; return this.emitQueue(); } // a sound still playing takes the player
    this.playing = null; this.ttsBusy = false; if (again) { const { id, cancel, ...c } = item; this.queue.push(c); } this.emitQueue(); this.drain();
  }
  stopAudio(by, all) { if (this.playing) { this.playing.cancel = true; tts.jobs.stop(this.playing); } for (const l of this.layers || []) l.item.cancel = true; this.layers = []; this.queue.length = 0; if (all) { this.music = null; this.musicQ = []; } this.mixer.stopClips(!all); this.bot.log(`${by} stopped audio`); this.emitQueue(); }
  skip() { this.mixer.stopClips(true); }
  playMusic(item, ss = 0) {
    if (!item.yt && item.sq) { // Spotify track: find it on YouTube first
      this.mixer.stopMusic(); this.music = item; this.emitQueue();
      require('./music').search(item.sq).then((r) => { if (this.music !== item) return; this.music = null;
        if (!r[0]) { this.bot.log(`Not found on YouTube: ${item.label}`); const n = (this.musicQ || []).shift(); return n ? this.playMusic(n) : this.emitQueue(); }
        item.yt = r[0].id; item.dur = r[0].dur || item.dur; this.playMusic(item, ss); }).catch(() => { if (this.music === item) { this.music = null; this.bot.log(`Could not look up on YouTube: ${item.label}`); const n = (this.musicQ || []).shift(); if (n) this.playMusic(n); else this.emitQueue(); } });
      return;
    }
    ss = ss || item.ss || 0; delete item.ss; const same = this.music?.yt === item.yt;
    this.mixer.stopMusic(); this.music = item; this.musicPaused = false;
    if (!same) { this.remember(item); this.history.length = Math.min(this.history.length, this.lim('hist')); }
    const t0 = Date.now();
    const end = () => { if (this.music !== item) return; this.music = null; const Q = this.musicQ = this.musicQ || [];
      // A song that ends within 4 s failed to load (network, yt-dlp): never repeat it, and stop after 3 such songs in a row instead of looping.
      const quick = Date.now() - t0 < 4000 && !ss; this.musicFails = quick ? (this.musicFails || 0) + 1 : 0;
      if (quick) { this.bot.log(`Could not play: ${item.label}`); if (this.musicFails >= 3) { this.musicFails = 0; this.bot.log('Music stopped: 3 songs in a row failed to play. Check the network and yt-dlp.'); return this.emitQueue(); } }
      else if (this.repeat === 'one') return this.playMusic(item);
      if (this.repeat === 'all' && !quick) Q.push(item);
      const n = Q.shift(); if (n) this.playMusic(n); else this.emitQueue(); };
    this.mixer.playClip(require('./music').stream(item.yt), { label: item.label, music: true, max: 10800, ss }).then((clip) => { // wait until it has actually played out, not just finished loading
      const t = setInterval(() => { if (this.music !== item || !this.mixer.clips.includes(clip)) { clearInterval(t); end(); } }, 100); }, end); this.emitQueue();
    const nx = this.musicQ?.[0]; if (nx) { if (nx.yt) require('./music').ensure(nx.yt); else if (nx.sq) require('./music').search(nx.sq).then((r) => { if (r[0] && !nx.yt) { nx.yt = r[0].id; nx.dur = r[0].dur || nx.dur; require('./music').ensure(nx.yt); } }).catch(() => {}); }
  }
  fxCtl(m) {
    const c = this.curClip, it = this.playing;
    if (m.do === 'pause' && c) { c.paused = !c.paused; if (!c.paused) { c.out?.isPaused() && c.out.resume(); this.mixer.kick(); } } // wake the mixer on resume
    else if (m.do === 'restart' && it) { const { id, cancel, ...x } = it; this.enqueue({ ...x, keep: true }); return; }
    else if ((m.do === 'seek' || m.do === 'jump') && it) { const d = c?.done ? ((c.played || 0) + c.frames.length) * 0.02 : 120, p = (c?.played || 0) * 0.02;
      const t = Math.max(0, Math.min(d - 0.2, m.do === 'seek' ? Number(m.v) || 0 : p + (Number(m.v) || 0))); const { id, cancel, ...x } = it; x.ss = Math.round(t * 10) / 10; x.keep = true; this.enqueue(x); return; }
    else if (m.do === 'loop') this.fxLoop = !this.fxLoop;
    this.emitQueue();
  }
  fxState() {
    const c = this.curClip, it = this.playing;
    const pending = this.queue.filter(x => x.soundKey).map(({ id, soundKey }) => ({ id, soundKey }));
    if (!it || it.cancel) return { loop: !!this.fxLoop, pending };
    return { generating: ['qwen', 'remote'].includes(it.engine) && !c, pending,
      list: [...(this.layers || []).map(l => l.item), it].filter(x => !x.text && !x.cancel)
        .map(x => ({ id: x.id, label: x.label, soundKey: x.soundKey, paused: x === it && !!c?.paused })), label: it.label, kind: it.text ? 'tts' : 'sound', paused: !!c?.paused, pos: (c?.played || 0) * 0.02, dur: c?.done ? ((c.played || 0) + c.frames.length) * 0.02 : 0, loop: !!this.fxLoop }; }
  async addYTPlaylist(list, add) {
    const pl = await require('./music').playlist(list), items = pl.items; if (!items.length) throw new Error('That playlist is empty or private.'); this.musicQ = this.musicQ || [];
    const n = add && this.music ? Math.min(items.length, Math.max(0, this.lim('queue') - this.musicQ.length)) : Math.min(items.length, this.lim('queue') + 1);
    if (!n) throw new Error(`Music queue is full (${this.lim('queue')}).`);
    if (add && this.music) { this.musicQ.push(...items.slice(0, n)); this.emitQueue(); }
    else { this.musicQ = items.slice(1, n).concat(this.musicQ).slice(0, this.lim('queue')); this.music = null; this.playMusic(items[0]); }
    return { name: pl.name, count: n, total: items.length };
  }
  async addSpotify(url, add) {
    const sp = await require('./spotify').resolve(url), items = sp.tracks.map((t) => ({ sq: `${t.artist} - ${t.title}`, label: t.artist ? `${t.title} — ${t.artist}` : t.title, dur: t.dur }));
    if (!items.length) throw new Error('No songs in that link.'); this.musicQ = this.musicQ || [];
    const n = add && this.music ? Math.min(items.length, Math.max(0, this.lim('queue') - this.musicQ.length)) : Math.min(items.length, this.lim('queue') + 1);
    if (!n) throw new Error(`Music queue is full (${this.lim('queue')}).`);
    if (add && this.music) { this.musicQ.push(...items.slice(0, n)); this.emitQueue(); }
    else { this.musicQ = items.slice(1, n).concat(this.musicQ).slice(0, this.lim('queue')); this.music = null; this.playMusic(items[0]); }
    return { name: sp.name, count: n, total: items.length };
  }
  musicPos() { const c = this.mixer.musicClip(); return (c?.played || 0) * 0.02; }
  stopMusic() { this.music = null; this.musicQ = []; this.mixer.stopMusic(); this.emitQueue(); }
  addMusic(item) { if (item.yt) require('./music').ensure(item.yt); if (!this.music) return this.playMusic(item); this.musicQ = this.musicQ || []; if (this.musicQ.length >= this.lim('queue')) throw new Error(`Music queue is full (${this.lim('queue')}).`); this.musicQ.push(item); this.emitQueue(); }
  musicCtl(m) {
    const c = this.mixer.musicClip(), Q = this.musicQ = this.musicQ || [], M = this.music;
    const seek = (t) => { if (!M) return; const d = M.dur || 10800; this.playMusic(M, Math.max(0, Math.min(d - 1, t | 0))); };
    if (m.do === 'pause' && c) { c.paused = this.musicPaused = !c.paused; if (!c.paused) { c.out?.isPaused() && c.out.resume(); this.mixer.kick(); } }
    else if (m.do === 'next') { if (Q.length) { const n = Q.shift(); if (this.repeat === 'all' && M) Q.push(M); this.music = null; this.playMusic(n); return; } this.stopMusic(); return; }
    else if (m.do === 'prev') { if (!M) return; const p = this.history.find((x) => x.yt && x !== M);
      if (this.musicPos() > 4 || !p) return seek(0); Q.unshift(M); this.music = null; this.playMusic(p); return; }
    else if (m.do === 'seek') return seek(Number(m.v) || 0);
    else if (m.do === 'jump') return seek(this.musicPos() + (Number(m.v) || 0));
    else if (m.do === 'repeat') this.repeat = { off: 'all', all: 'one', one: 'off' }[this.repeat || 'off'];
    else if (m.do === 'shuffle') { for (let i = Q.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [Q[i], Q[j]] = [Q[j], Q[i]]; } }
    else if (m.do === 'vol') this.mixer.musicVol = Math.max(0, Math.min(1.5, Number(m.v) || 0));
    else if (m.do === 'remove') Q.splice(Number(m.i), 1);
    else if (m.do === 'clear') Q.length = 0;
    this.emitQueue();
  }
  musicState() { if (!this.music) return null; const c = this.mixer.musicClip(); return { label: this.music.label, yt: this.music.yt, repeat: this.repeat || 'off', duckTalk: this.bot.settings?.duckTalk !== false, dur: this.music.dur || 0, pos: (c?.played || 0) * 0.02, paused: !!c?.paused, vol: this.mixer.musicVol, queue: (this.musicQ || []).map((x) => x.label) }; }
  lim(k) { const st = this.bot.settings || {}; if (k === 'sounds') return Number(st.soundLimit) || 8; return k === 'hist' ? Number(st.histLimit) || 15 : Number(st.queueLimit) || 100; }
  saveState() { if (this.dead) return; clearTimeout(this._sv); this._sv = setTimeout(() => this.saveNow(), 1000); }
  saveNow() { clearTimeout(this._sv); if (this.dead) return; { const clean = (x) => { const { id, cancel, add, ...c } = x; return c; };
    try { q('INSERT INTO sess_state(bot_id,guild_id,data) VALUES(?,?,?) ON CONFLICT(bot_id,guild_id) DO UPDATE SET data=excluded.data').run(this.bot.id, this.guildId,
      JSON.stringify({ cur: this.music && this.bot.settings?.resumeMusic !== false ? { item: clean(this.music), pos: Math.floor(this.musicPos()) } : null, history: this.history.map(clean), musicQ: (this.musicQ || []).map(clean), repeat: this.repeat || 'off', vol: this.mixer?.musicVol, ttsVol: this.mixer?.ttsVol, sfxVol: this.mixer?.sfxVol, masterVol: this.mixer?.masterVol })); } catch (e) { console.error('save state', e.message); } } }
  emitQueue() { this.saveState(); this.bot.hub.toGuild(this.bot.id, this.guildId, { t: 'queue', playing: this.playing && this.playing.label, items: this.queue.map((q) => q.label), history: this.hist(), music: this.musicState(), vols: this.vols(), fx: this.fxState() }); }
  vols() { return { tts: this.mixer?.ttsVol ?? 1, sfx: this.mixer?.sfxVol ?? 1, master: this.mixer?.masterVol ?? 1 }; }
  remember(item) { const k = (x) => x.yt || x.file || x.text; this.history = this.history.filter((x) => k(x) !== k(item)); this.history.unshift(item); }
  hist() { return this.history.map((h) => ({ label: h.label, tts: !!h.text, text: h.text || undefined, kind: h.yt ? 'music' : h.text ? 'tts' : 'sound' })); }
  // Remove one recent item (i + label, so a list that moved meanwhile never loses the wrong one) or all of a kind.
  forget(kind, i, label) {
    const of = (h) => (h.yt ? 'music' : h.text ? 'tts' : 'sound');
    if (i == null) this.history = this.history.filter((h) => of(h) !== kind);
    else { const h = this.history[i]; if (!h || of(h) !== kind || h.label !== label) throw new Error('The list changed. Try again.'); this.history.splice(i, 1); }
    this.emitQueue();
  }
  replay(i) { const h = this.history[i]; if (!h) throw new Error('Not in history.'); const { id, cancel, add, ...c } = h; this.enqueue(c); return h; }
  state() {
    return { channelId: this.channelId, selfMute: this.selfMute, selfDeaf: this.selfDeaf, follow: this.follow,
      lock: this.lock && { username: this.lock.username, device: this.lock.device, accountId: this.lock.accountId },
      rejoining: this.rejoining, talking: !!this.talker, speaking: [...this.speaking], playing: this.playing && this.playing.label, queue: this.queue.map((q) => q.label), history: this.hist(), music: this.musicState(), vols: this.vols(), fx: this.fxState() };
  }
  // Bot stop / reconnect: save music state first (a pending save would otherwise write it as stopped), then stop this session's timers for good.
  destroy() { if (this.dead) return; try { this.saveNow(); } catch {} this.dead = true; clearInterval(this._autosave); clearTimeout(this._sv); this.leave(); this.mixer.destroy(); }
}
module.exports = { Session };
