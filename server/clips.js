'use strict';
// Multitrack clips: every speaker is kept as their own Ogg Opus file, time-aligned, so edits (mute, volume, noise) never touch the originals.
const v8 = require('v8'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { spawn } = require('child_process');
const { db, q, DATA, getSetting, setSetting } = require('./db');
const { FFMPEG } = require('./mixer');
const stt = require('./stt');
const boards = require('./boards');
const DIR = path.join(DATA, 'clips');
const KEEP_MS = 5 * 6e4, MAX_REC = 60 * 6e4, EXPIRE = 7 * 864e5, MAX_SOUND = 120;
const NS = 'highpass=f=80,afftdn=nr=24:nf=-38:tn=1';
const FMT = { mp3: ['-c:a', 'libmp3lame', '-b:a', '160k'], wav: ['-c:a', 'pcm_s16le'], ogg: ['-c:a', 'libopus', '-b:a', '96k'], flac: ['-c:a', 'flac', '-sample_fmt', 's16'], m4a: ['-c:a', 'aac', '-b:a', '160k'] };

fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
db.exec(`CREATE TABLE IF NOT EXISTS clips(id INTEGER PRIMARY KEY, bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE, guild_id TEXT, name TEXT, by TEXT, dir TEXT, ts INTEGER, len INTEGER DEFAULT 0, tracks TEXT, edit TEXT, transcript TEXT, keep INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS clip_mode(bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE, guild_id TEXT, PRIMARY KEY(bot_id, guild_id));
CREATE TABLE IF NOT EXISTS clip_off(bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE, guild_id TEXT, PRIMARY KEY(bot_id, guild_id));
CREATE TABLE IF NOT EXISTS rec_out(bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE, guild_id TEXT, user_id TEXT, self INTEGER DEFAULT 0, PRIMARY KEY(bot_id, guild_id, user_id));`);
if (!q('PRAGMA table_info(clips)').all().some((x) => x.name === 'chan')) db.exec('ALTER TABLE clips ADD COLUMN chan TEXT');
if (!q('PRAGMA table_info(clips)').all().some((x) => x.name === 'tjob')) db.exec('ALTER TABLE clips ADD COLUMN tjob TEXT');

// ---- Ogg Opus writer: stores Discord's packets as they are, silence fills the gaps ----
const CRC = new Uint32Array(256).map((_, i) => { let r = i << 24; for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; return r >>> 0; });
const crc = (b) => { let c = 0; for (let i = 0; i < b.length; i++) c = ((c << 8) ^ CRC[(c >>> 24) ^ b[i]]) >>> 0; return c; };
const SIL = Buffer.from([0xf8, 0xff, 0xfe]);
function samples(p) {
  const c = p[0] >> 3, f = c < 12 ? [480, 960, 1920, 2880][c & 3] : c < 16 ? [480, 960][c & 1] : [120, 240, 480, 960][c & 3], k = p[0] & 3;
  return f * (k === 0 ? 1 : k < 3 ? 2 : (p[1] || 0) & 63);
}
class Ogg {
  constructor(file, resume) {
    if (resume) return this.reopen(file);
    this.fd = fs.openSync(file, 'w', 0o600); this.serial = crypto.randomBytes(4); this.seq = 0; this.pos = 0; this.pk = []; this.segs = 0;
    const head = Buffer.alloc(19); head.write('OpusHead'); head[8] = 1; head[9] = 2; head.writeUInt32LE(48000, 12);
    const tags = Buffer.alloc(25); tags.write('OpusTags'); tags.writeUInt32LE(9, 8); tags.write('VoiceLink', 12);
    this.add(head, 0); this.page(2); this.add(tags, 0); this.page();
  }
  reopen(file) { // continue after the last complete page
    const fd = fs.openSync(file, 'r+'), size = fs.fstatSync(fd).size, off = Math.max(0, size - 2e5), b = Buffer.alloc(size - off); fs.readSync(fd, b, 0, b.length, off);
    for (let i = b.lastIndexOf('OggS'); i >= 0; i = i ? b.lastIndexOf('OggS', i - 1) : -1) {
      if (i + 27 > b.length) continue; let n = 27 + b[i + 26]; if (i + n > b.length) continue; for (let k = i + 27, e = i + n; k < e; k++) n += b[k]; if (i + n > b.length) continue;
      const pg = Buffer.from(b.subarray(i, i + n)), sum = pg.readUInt32LE(22); pg.writeUInt32LE(0, 22); if (crc(pg) !== sum) continue;
      fs.closeSync(fd); fs.truncateSync(file, off + i + n); this.fd = fs.openSync(file, 'a');
      this.serial = pg.subarray(14, 18); this.seq = pg.readUInt32LE(18) + 1; this.pos = Number(pg.readBigInt64LE(6)); this.pk = []; this.segs = 0; return;
    }
    fs.closeSync(fd); throw new Error('Recording file is damaged.');
  }
  pause() { this.page(); fs.closeSync(this.fd); }
  add(p, n) { const s = Math.floor(p.length / 255) + 1; if (this.segs + s > 255 || this.pk.length >= 50) this.page(); this.pk.push(p); this.segs += s; this.pos += n; }
  page(flag = 0) {
    if (!this.pk.length && !flag) return;
    const lace = []; for (const p of this.pk) { let l = p.length; while (l >= 255) { lace.push(255); l -= 255; } lace.push(l); }
    const hd = Buffer.alloc(27); hd.write('OggS'); hd[5] = flag; hd.writeBigInt64LE(BigInt(this.pos), 6); this.serial.copy(hd, 14); hd.writeUInt32LE(this.seq++, 18); hd[26] = lace.length;
    const b = Buffer.concat([hd, Buffer.from(lace), ...this.pk]); b.writeUInt32LE(crc(b), 22); fs.writeSync(this.fd, b); this.pk = []; this.segs = 0;
  }
  fill(ms) { while (this.pos + 960 <= ms * 48) this.add(SIL, 960); }
  push(ms, p) { if (ms * 48 - this.pos > 4800) this.fill(ms); this.add(p, samples(p)); } // under 100 ms late = network jitter
  end(ms) { this.fill(ms); this.page(4); fs.closeSync(this.fd); }
}

// ---- capture (one per voice session) ----
let hub = null;
const changed = (botId) => hub?.toBot(botId, { t: 'clips' });
const off = (s) => (s.recOff ??= !!q('SELECT 1 FROM clip_off WHERE bot_id=? AND guild_id=?').get(s.bot.id, s.guildId));
const outs = (s) => (s.recOut ??= new Set(q('SELECT user_id u FROM rec_out WHERE bot_id=? AND guild_id=?').all(s.bot.id, s.guildId).map((x) => x.u)));
const allow = (s) => { if (off(s)) throw new Error('Recording is turned off for this server.'); };
function setOff(s, v, by) { // master switch
  q(v ? 'INSERT OR IGNORE INTO clip_off VALUES(?,?)' : 'DELETE FROM clip_off WHERE bot_id=? AND guild_id=?').run(s.bot.id, s.guildId); s.recOff = !!v;
  if (v) { stopRec(s); s.clipBuf = null; waiting(s).forEach(finish); } s.bot.log(`${by} turned recording ${v ? 'off' : 'on'} for this server`); changed(s.bot.id);
}
// One person is never recorded. If they chose it themselves, only they can undo it.
function optOut(s, uid, v, self, by) {
  const r = q('SELECT self FROM rec_out WHERE bot_id=? AND guild_id=? AND user_id=?').get(s.bot.id, s.guildId, uid);
  if (r?.self && !self) throw new Error('They opted out themselves. Only they can change it, with /vl recordme.');
  if (v) { q('INSERT OR REPLACE INTO rec_out VALUES(?,?,?,?)').run(s.bot.id, s.guildId, uid, self ? 1 : 0); s.clipBuf?.delete(uid); } else q('DELETE FROM rec_out WHERE bot_id=? AND guild_id=? AND user_id=?').run(s.bot.id, s.guildId, uid);
  s.recOut = null; s.bot.log(`${by} turned recording ${v ? 'off' : 'on'} for ${s.bot.memberName(s.guildId, uid)}`); changed(s.bot.id);
}
const isOn = (s) => !off(s) && (s.clipOn ??= !!q('SELECT 1 FROM clip_mode WHERE bot_id=? AND guild_id=?').get(s.bot.id, s.guildId));
const notice = (s, t) => s.channelId && s.bot.sendChat(s.guildId, t).catch(() => {});
const NOTE = 'Clip mode is on in this voice room. The last 5 minutes of speech are held in memory and can be saved.';
const create = (s, by, name, ts) => {
  const dir = crypto.randomBytes(12).toString('hex'); fs.mkdirSync(path.join(DIR, dir), { mode: 0o700 });
  return { dir, ts, id: Number(q("INSERT INTO clips(bot_id,guild_id,name,by,dir,ts,tracks,edit) VALUES(?,?,?,?,?,?,'[]','{}')").run(s.bot.id, s.guildId, name, by, dir, ts).lastInsertRowid) };
};
const track = (s, uid) => ({ uid, name: s.bot.memberName(s.guildId, uid) || uid });

function push(s, uid, packet) {
  const on = isOn(s), r = s.rec; if ((!on && !r) || outs(s).has(uid)) return;
  const now = Date.now();
  if (on) {
    const m = (s.clipBuf ||= new Map()); let a = m.get(uid); if (!a) m.set(uid, a = []);
    a.push({ t: now, p: Buffer.from(packet) });
    if ((s.clipN = (s.clipN || 0) + 1) % 500 === 0) for (const [u, l] of m) { const i = l.findIndex((x) => x.t > now - KEEP_MS); if (i < 0) m.delete(u); else l.splice(0, i); }
  }
  if (r) try {
    let w = r.w.get(uid);
    if (!w) { w = new Ogg(path.join(DIR, r.dir, uid + '.ogg')); r.w.set(uid, w); r.tracks.push(track(s, uid)); q('UPDATE clips SET tracks=? WHERE id=?').run(JSON.stringify(r.tracks), r.id); }
    w.push(now - r.ts, Buffer.from(packet));
  } catch (e) { s.bot.log(`Recording stopped: ${e.message}`); stopRec(s); }
}
function setMode(s, on, by) {
  if (on) allow(s);
  s.clipOn = !!on; s.clipBuf = null;
  q(on ? 'INSERT OR IGNORE INTO clip_mode VALUES(?,?)' : 'DELETE FROM clip_mode WHERE bot_id=? AND guild_id=?').run(s.bot.id, s.guildId);
  if (on) notice(s, NOTE);
  s.bot.log(`${by} turned clip mode ${on ? 'on' : 'off'}`); changed(s.bot.id);
}
const label = (k) => `${k} ${new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
function save(s, secs, by) {
  allow(s);
  if (!isOn(s)) throw new Error('Turn on clip mode first.');
  const end = Date.now(), from = end - Math.min(KEEP_MS, Math.max(5, Number(secs) || 30) * 1000);
  const L = [...(s.clipBuf || [])].map(([uid, a]) => [uid, a.filter((x) => x.t >= from)]).filter(([, a]) => a.length);
  if (!L.length) throw new Error('Nobody has spoken in that time.');
  const t0 = Math.min(...L.map(([, a]) => a[0].t)), c = create(s, by, label('Clip'), t0);
  try { for (const [uid, a] of L) { const w = new Ogg(path.join(DIR, c.dir, uid + '.ogg')); for (const x of a) w.push(x.t - t0, x.p); w.end(end - t0); } }
  catch (e) { q('DELETE FROM clips WHERE id=?').run(c.id); wipe(c.dir); throw e; }
  q('UPDATE clips SET len=?,tracks=? WHERE id=?').run(end - t0, JSON.stringify(L.map(([u]) => track(s, u))), c.id);
  s.bot.log(`${by} saved a ${Math.round((end - t0) / 1000)} s clip`); limit(s.bot.id); changed(s.bot.id); return c.id;
}
function startRec(s, by) {
  allow(s);
  if (!s.channelId) throw new Error('Join a voice channel first.');
  if (s.rec) throw new Error('Already recording.');
  for (const c of waiting(s)) finish(c);
  s.rec = { ...create(s, by, label('Recording'), Date.now()), w: new Map(), tracks: [] };
  q('UPDATE clips SET chan=? WHERE id=?').run(s.channelId, s.rec.id);
  s.rec.timer = setTimeout(() => stopRec(s), MAX_REC);
  notice(s, 'Recording started in this voice room.'); s.bot.log(`${by} started recording`); changed(s.bot.id);
}
function stopRec(s) {
  const r = s.rec; if (!r) return; s.rec = null; clearTimeout(r.timer);
  const len = Math.max(1, Date.now() - r.ts);
  for (const w of r.w.values()) try { w.end(len); } catch {}
  if (r.w.size) q('UPDATE clips SET len=? WHERE id=?').run(len, r.id); else { q('DELETE FROM clips WHERE id=?').run(r.id); wipe(r.dir); }
  limit(s.bot.id); if (s.channelId) notice(s, 'Recording stopped.');
  s.bot.log(r.w.size ? 'Recording saved' : 'Recording was empty, nothing saved'); changed(s.bot.id);
}
// ---- restart: an unfinished recording has len=0 and continues when the bot is back in the same channel ----
const WAIT = 10 * 6e4, bufFile = (s) => path.join(DIR, `buf-${s.bot.id}-${s.guildId}.bin`);
const waiting = (s) => q('SELECT * FROM clips WHERE bot_id=? AND guild_id=? AND len=0').all(s.bot.id, s.guildId).filter((c) => c.id !== s.rec?.id);
function finish(c) { // close a recording that will not continue
  let last = 0; const T = JSON.parse(c.tracks), F = T.map((t) => path.join(DIR, c.dir, t.uid + '.ogg'));
  for (const f of F) try { last = Math.max(last, fs.statSync(f).mtimeMs); } catch {}
  if (!last) { q('DELETE FROM clips WHERE id=?').run(c.id); wipe(c.dir); return changed(c.bot_id); }
  const len = Math.max(1, Math.min(MAX_REC, Math.round(last - c.ts))); for (const f of F) try { new Ogg(f, true).end(len); } catch {}
  q('UPDATE clips SET len=? WHERE id=?').run(len, c.id); changed(c.bot_id);
}
function resume(s) {
  for (const c of waiting(s)) {
    const left = c.ts + MAX_REC - Date.now();
    if (s.rec || off(s) || c.chan !== s.channelId || left <= 0) { finish(c); continue; }
    const r = { id: c.id, dir: c.dir, ts: c.ts, tracks: JSON.parse(c.tracks), w: new Map() };
    for (const t of r.tracks) try { r.w.set(t.uid, new Ogg(path.join(DIR, c.dir, t.uid + '.ogg'), true)); } catch (e) { s.bot.log(`Could not continue the track of ${t.name}: ${e.message}`); }
    r.tracks = r.tracks.filter((t) => r.w.has(t.uid)); s.rec = r; r.timer = setTimeout(() => stopRec(s), left);
    notice(s, 'Recording continues in this voice room after a restart.'); s.bot.log('Recording continued after restart'); changed(s.bot.id);
  }
}
function loadBuf(s) { // clip mode: the last 5 minutes, saved on a clean shutdown
  const f = bufFile(s); if (!fs.existsSync(f)) return;
  try { if (isOn(s) && !s.clipBuf) { const from = Date.now() - KEEP_MS; s.clipBuf = new Map(v8.deserialize(fs.readFileSync(f)).map(([u, a]) => [u, a.filter((x) => x.t > from).map((x) => ({ t: x.t, p: Buffer.from(x.p) }))]).filter(([, a]) => a.length)); } } catch {}
  fs.rmSync(f, { force: true });
}
function suspend(s) {
  if (s.clipBuf?.size && isOn(s)) try { const from = Date.now() - KEEP_MS; fs.writeFileSync(bufFile(s), v8.serialize([...s.clipBuf].map(([u, a]) => [u, a.filter((x) => x.t > from)])), { mode: 0o600 }); } catch {}
  s.clipBuf = null; const r = s.rec; if (!r) return; s.rec = null; clearTimeout(r.timer);
  for (const w of r.w.values()) try { w.pause(); } catch {}
}
const onJoin = (s) => { loadBuf(s); resume(s); if (isOn(s)) notice(s, NOTE); };
const end = (s) => { stopRec(s); s.clipBuf = null; };

// ---- files ----
const wipe = (dir) => dir && fs.rmSync(path.join(DIR, dir), { recursive: true, force: true });
const removeBot = (id) => { for (const c of q('SELECT dir FROM clips WHERE bot_id=?').all(id)) wipe(c.dir); };
const sizeOf = (dir) => { let n = 0; try { for (const f of fs.readdirSync(path.join(DIR, dir))) n += fs.statSync(path.join(DIR, dir, f)).size; } catch {} return n; };
const maxGB = (botId) => Number(getSetting('clipmax_' + botId, '0')) || 0;
function limit(botId) { // over the size limit: oldest clips go first, kept ones stay
  const max = maxGB(botId) * 1e9; if (!max) return;
  const L = q('SELECT id,dir,keep,len FROM clips WHERE bot_id=? ORDER BY ts').all(botId).map((c) => ({ ...c, n: sizeOf(c.dir) })); let tot = L.reduce((n, c) => n + c.n, 0);
  for (const c of L) { if (tot <= max) break; if (c.keep || !c.len || busy.has(c.id)) continue; q('DELETE FROM clips WHERE id=?').run(c.id); wipe(c.dir); tot -= c.n; }
}
function sweep() {
  for (const c of q('SELECT id,bot_id,dir FROM clips WHERE keep=0 AND len>0 AND ts+len<?').all(Date.now() - EXPIRE)) { q('DELETE FROM clips WHERE id=?').run(c.id); wipe(c.dir); changed(c.bot_id); }
}
for (const c of q('SELECT id,dir FROM clips').all()) if (!fs.existsSync(path.join(DIR, c.dir))) q('DELETE FROM clips WHERE id=?').run(c.id); // audio is gone
setTimeout(() => { // the bot did not come back: save what was recorded, drop old buffers
  const live = new Set(); for (const b of hub?.bots.values() || []) for (const s of b.sessions.values()) if (s.rec) live.add(s.rec.id);
  for (const c of q('SELECT * FROM clips WHERE len=0').all()) if (!live.has(c.id)) finish(c);
  for (const f of fs.readdirSync(DIR)) if (f.startsWith('buf-')) fs.rmSync(path.join(DIR, f), { force: true });
}, WAIT).unref();
sweep(); setInterval(() => { sweep(); for (const b of q('SELECT DISTINCT bot_id b FROM clips').all()) limit(b.b); }, 36e5).unref();

function ff(args, out) { // out = 'pipe' returns the process for streaming
  const p = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], { stdio: ['ignore', out ? 'pipe' : 'ignore', 'pipe'] });
  try { os.setPriority(p.pid, 10); } catch {} // live audio goes first
  let err = ''; p.stderr.on('data', (d) => { err = (err + d).slice(-300); });
  p.ok = new Promise((res, rej) => { p.on('error', rej); p.on('close', (c) => (c === 0 ? res() : rej(new Error('Audio processing failed. ' + err.split('\n')[0])))); }); p.ok.catch(() => {});
  return p;
}
const jobs = new Map();
const once = (k, fn) => { if (!jobs.has(k)) jobs.set(k, fn().finally(() => jobs.delete(k))); return jobs.get(k); };
async function source(c, uid, ns) {
  const raw = path.join(DIR, c.dir, uid + '.ogg'); if (!ns) return raw;
  const out = path.join(DIR, c.dir, uid + '.ns.ogg'); if (fs.existsSync(out)) return out;
  await once(out, async () => { const tmp = out + '.tmp'; await ff(['-i', raw, '-af', NS, '-ac', '1', '-c:a', 'libopus', '-b:a', '64k', '-f', 'ogg', tmp]).ok; fs.renameSync(tmp, out); });
  return out;
}
const PN = 600;
async function peaks(c, uid) {
  const f = path.join(DIR, c.dir, uid + '.json'); if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f));
  return once(f, async () => {
    const p = ff(['-i', await source(c, uid), '-f', 's16le', '-ar', '8000', '-ac', '1', 'pipe:1'], 'pipe'), o = new Array(PN).fill(0), per = c.len * 8 / PN;
    let n = 0, rest = Buffer.alloc(0);
    for await (const d of p.stdout) { const b = rest.length ? Buffer.concat([rest, d]) : d, e = b.length & ~1; for (let i = 0; i < e; i += 2, n++) { const k = Math.min(PN - 1, Math.floor(n / per)), v = Math.abs(b.readInt16LE(i)); if (v > o[k]) o[k] = v; } rest = b.subarray(e); }
    await p.ok; const r = o.map((v) => Math.round(v / 327.68)); fs.writeFileSync(f, JSON.stringify(r)); return r;
  });
}

// ---- edit settings, mixdown ----
const num = (v, lo, hi, d) => (Number.isFinite(+v) && v != null ? Math.min(hi, Math.max(lo, +v)) : d);
function edit(c, e = c.edit) {
  const len = c.len / 1000, start = num(e.start, 0, len, 0), stop = num(e.end, 0, len, len), t = {};
  for (const { uid } of c.tracks) { const x = e.t?.[uid] || {}; t[uid] = { mute: !!x.mute, ns: !!x.ns, vol: num(x.vol, 0, 3, 1) }; }
  return { start, end: stop > start ? stop : len, skip: !!e.skip, t };
}
const row = (id) => { const c = q('SELECT * FROM clips WHERE id=?').get(id); c.tracks = JSON.parse(c.tracks); c.edit = JSON.parse(c.edit); return c; };
const fname = (c, f) => `${c.name.replace(/[^\p{L}\p{N} _-]+/gu, '-')}.${f}`;
async function forDiscord(c) { // MP3 under Discord's 10 MB limit
  const e = edit(c), br = [160, 128, 96, 64, 48, 40, 32].find((b) => b * (e.end - e.start) < 76000); if (!br) throw new Error('Too long for Discord. Trim it to 39 minutes or less.');
  return { file: await mix(c, 'mp3', br), name: fname(c, 'mp3') };
}
async function command(s, secs, by) { const c = row(save(s, secs, by)); return forDiscord(c); } // /vl clip
async function mix(c, fmt, br) {
  const e = edit(c), on = c.tracks.filter((x) => !e.t[x.uid].mute && e.t[x.uid].vol > 0); if (!on.length) throw new Error('Everyone is muted. Unmute at least one person.');
  const args = []; for (const x of on) args.push('-ss', String(e.start), '-t', String(e.end - e.start), '-i', await source(c, x.uid, e.t[x.uid].ns));
  const fl = on.map((x, i) => `[${i}:a]aresample=48000,aformat=channel_layouts=mono,volume=${e.t[x.uid].vol}[a${i}]`).join(';') + ';' + on.map((_, i) => `[a${i}]`).join('') + `amix=inputs=${on.length}:normalize=0,${e.skip ? 'silenceremove=stop_periods=-1:stop_duration=0.8:stop_silence=0.3:stop_threshold=-45dB,' : ''}alimiter=limit=0.95:level=0[o]`;
  const out = path.join(DIR, c.dir, `x${crypto.randomBytes(6).toString('hex')}.${fmt}`);
  try { await ff([...args, '-filter_complex', fl, '-map', '[o]', '-ar', '48000', ...FMT[fmt], ...(br ? ['-b:a', br + 'k'] : []), out]).ok; } catch (x) { fs.rmSync(out, { force: true }); throw x; }
  return out;
}

// ---- transcription: each track separately, so every line has the right speaker ----
// The job is saved after every spoken part (clips.tjob), so it can pause and continue later, also after a restart.
const busy = new Map(); // clip id -> running job
const saveJob = (id, j) => q('UPDATE clips SET tjob=? WHERE id=?').run(j && JSON.stringify({ lang: j.lang, e: j.e, i: j.i, at: j.at, lines: j.lines, missed: j.missed, p: j.p }), id);
const saveLines = (id, j, partial) => q('UPDATE clips SET transcript=? WHERE id=?').run(JSON.stringify({ lines: [...j.lines].sort((a, b) => a.t - b.t), missed: j.missed, lang: j.lang, partial }), id);
function halt(id) { const j = busy.get(id); if (!j) return; busy.delete(id); j.off = true; j.proc?.kill(); j.cut(); } // instant: the part in progress is redone on resume
function runJob(c, j) {
  const gone = new Promise((r) => { j.cut = () => r(null); }); j.p ||= 0; busy.set(c.id, j); saveJob(c.id, j); changed(c.bot_id);
  work(c, j, gone).then(() => { if (j.off) return; saveLines(c.id, j); saveJob(c.id, null); })
    .catch((e) => { if (j.off) return; hub.bots.get(c.bot_id)?.log(`Transcription paused: ${e.message}`); hub.toBot(c.bot_id, { t: 'clipErr', id: c.id, error: `Transcription paused: ${e.message}` }); })
    .finally(() => { if (busy.get(c.id) === j) busy.delete(c.id); changed(c.bot_id); });
}
async function work(c, j, gone) {
  const e = j.e, on = c.tracks.filter((x) => !e.t[x.uid].mute);
  const say = (pcm) => Promise.race([gone, new Promise((r) => stt.transcribe(pcm, { lang: j.lang === 'auto' ? null : j.lang, prompt: stt.PROMPT[j.lang] }, r))]);
  for (; j.i < on.length; j.i++, j.at = e.start) {
    const x = on[j.i], base = j.at, src = await source(c, x.uid, e.t[x.uid].ns); if (j.off) return; if (e.end - base < 0.1) continue;
    const p = j.proc = ff(['-ss', String(base), '-t', String(e.end - base), '-i', src, '-f', 's16le', '-ar', '16000', '-ac', '1', 'pipe:1'], 'pipe');
    let rest = Buffer.alloc(0), n = 0, seg = [], quiet = 0, t0 = 0;
    const flush = async () => {
      const b = Buffer.concat(seg), at = t0, end = base + (n + 1) * 0.02; seg = []; quiet = 0;
      if (b.length >= 32000 * 0.5) {
        let r = await say(b); if (j.off) return; if (!r) { r = await say(b); if (j.off) return; }
        if (!r) { if (['error', 'disabled'].includes(stt.status().status)) throw new Error('Speech-to-text is unavailable.'); j.missed++; }
        else if (r.text?.trim()) j.lines.push({ uid: x.uid, name: x.name, t: at, d: b.length / 32000, text: r.text.trim() });
      }
      j.at = Math.min(end, e.end); j.p = (j.i + (j.at - e.start) / (e.end - e.start)) / on.length; saveJob(c.id, j); changed(c.bot_id);
    };
    try {
      for await (const d of p.stdout) {
        rest = Buffer.concat([rest, d]); let o = 0;
        for (; o + 640 <= rest.length; o += 640, n++) { // 20 ms
          let s = 0; for (let k = 0; k < 640; k += 2) { const v = rest.readInt16LE(o + k); s += v * v; }
          const loud = Math.sqrt(s / 320) > 150; if (!seg.length && !loud) continue;
          if (!seg.length) t0 = base + n * 0.02;
          seg.push(Buffer.from(rest.subarray(o, o + 640))); quiet = loud ? 0 : quiet + 1;
          if (quiet > 35 || seg.length >= 1000) { await flush(); if (j.off) return; } // 0.7 s pause or 20 s
        }
        rest = rest.subarray(o);
      }
      if (j.off) return; if (seg.length) await flush(); if (j.off) return; await p.ok;
    } catch (x2) { if (j.off) return; throw x2; } finally { p.kill(); }
  }
}

const routes = (app, { need, botAccess, wrap, hub: H, limited }) => {
  hub = H; const B = '/api/bots/:id/clips', R = [need, botAccess('record')];
  const slow = (req) => { if (limited('clip:' + req.acct.id, 30, 6e4)) throw Object.assign(new Error('Slow down a little.'), { status: 429 }); };
  const get = (req) => {
    const c = q('SELECT * FROM clips WHERE id=? AND bot_id=?').get(Number(req.params.cid), req.bot.id); if (!c) throw Object.assign(new Error('Clip not found.'), { status: 404 });
    c.tracks = JSON.parse(c.tracks); c.edit = JSON.parse(c.edit); return c;
  };
  const done = (req) => { const c = get(req); if (!c.len) throw new Error('Still recording.'); return c; };
  const sess = (req) => { const g = String(req.body?.g), s = req.bot.sessions.get(g) || (req.bot.hasGuild(g) && req.bot.sess(g)); if (!s) throw new Error('Join a voice channel first.'); return s; };
  const out = (c) => ({ id: c.id, name: c.name, by: c.by, ts: c.ts, len: c.len, keep: !!c.keep, tracks: c.tracks, edit: edit(c), transcript: c.transcript ? JSON.parse(c.transcript) : null, busy: busy.get(c.id)?.p ?? null, job: c.tjob ? { paused: !busy.has(c.id), p: JSON.parse(c.tjob).p, n: JSON.parse(c.tjob).lines.length } : null });
  app.get(B + '/search', ...R, wrap((req, res) => {
    const t = String(req.query.q || '').trim().toLowerCase(), hit = []; if (t.length < 2) return res.json(hit);
    for (const c of q('SELECT id,name,edit,transcript FROM clips WHERE bot_id=? AND guild_id=? AND transcript IS NOT NULL ORDER BY ts DESC').all(req.bot.id, String(req.query.g)))
      for (const l of JSON.parse(c.transcript).lines) if (hit.length < 100 && (l.text.toLowerCase().includes(t) || l.name.toLowerCase() === t)) hit.push({ id: c.id, clip: c.name, t: l.t, name: l.name, text: l.text });
    res.json(hit);
  }));
  app.post(B + '/allow', ...R, wrap((req, res) => { const s = sess(req); if (req.body.user) { if (!/^\d{5,25}$/.test(req.body.user)) throw new Error('Unknown person.'); optOut(s, req.body.user, !req.body.on, false, req.acct.username); } else setOff(s, !req.body.on, req.acct.username); res.json({ ok: true }); }));
  app.put(B + '/limit', need, botAccess('owner'), wrap((req, res) => { const n = Number(req.body?.gb); if (![0, 1, 2, 5, 10, 20].includes(n)) throw new Error('Bad limit.'); setSetting('clipmax_' + req.bot.id, n); limit(req.bot.id); changed(req.bot.id); res.json({ ok: true }); }));
  app.post(B + '/:cid/post', ...R, botAccess('chat'), wrap(async (req, res) => {
    slow(req); const c = done(req), ch = /^\d{5,25}$/.test(req.body?.ch) ? req.body.ch : null, f = await forDiscord(c);
    try { await req.bot.sendFile(c.guild_id, ch, f.file, f.name, c.name); } finally { fs.rmSync(f.file, { force: true }); }
    req.bot.log(`${req.acct.username} posted clip "${c.name}" to Discord`); res.json({ ok: true });
  }));
  app.get(B, ...R, (req, res) => {
    const g = String(req.query.g), s = req.bot.sessions.get(g), all = q('SELECT id,dir,guild_id FROM clips WHERE bot_id=?').all(req.bot.id).map((c) => [c.id, sizeOf(c.dir)]), size = new Map(all);
    let free = null; try { const d = fs.statfsSync(DIR); free = d.bavail * d.bsize; } catch {}
    res.json({ allowed: !q('SELECT 1 FROM clip_off WHERE bot_id=? AND guild_id=?').get(req.bot.id, g), outs: q('SELECT user_id id,self FROM rec_out WHERE bot_id=? AND guild_id=?').all(req.bot.id, g).map((x) => ({ ...x, name: req.bot.memberName(g, x.id) })),
      storage: { used: all.reduce((n, x) => n + x[1], 0), count: all.length, free, max: maxGB(req.bot.id) }, stt: { ...stt.status(), model: stt.model(), models: stt.MODELS }, on: !!q('SELECT 1 FROM clip_mode WHERE bot_id=? AND guild_id=?').get(req.bot.id, g), rec: s?.rec?.ts || q('SELECT ts FROM clips WHERE bot_id=? AND guild_id=? AND len=0').get(req.bot.id, g)?.ts || null,
      list: q('SELECT * FROM clips WHERE bot_id=? AND guild_id=? AND len>0 ORDER BY ts DESC LIMIT 200').all(req.bot.id, g).map((c) => { const o = out({ ...c, tracks: JSON.parse(c.tracks), edit: JSON.parse(c.edit) }); o.transcript = !!o.transcript; o.size = size.get(c.id); return o; }) });
  });
  app.post(B + '/mode', ...R, wrap((req, res) => { setMode(sess(req), !!req.body.on, req.acct.username); res.json({ ok: true }); }));
  app.post(B + '/save', ...R, wrap((req, res) => { slow(req); res.json({ id: save(sess(req), req.body.secs, req.acct.username) }); }));
  app.post(B + '/rec', ...R, wrap((req, res) => { const s = sess(req); if (req.body.on) startRec(s, req.acct.username); else if (s.rec) stopRec(s); else waiting(s).forEach(finish); res.json({ ok: true }); }));
  app.get(B + '/:cid', ...R, wrap((req, res) => { const c = get(req), o = out(c); if (c.tjob) { const j = JSON.parse(c.tjob); o.live = { lines: j.lines.sort((a, b) => a.t - b.t), missed: j.missed }; } res.json(o); }));
  stt.onStatus(() => { for (const id of hub.bots.keys()) if (busy.size) changed(id); });
  app.patch(B + '/:cid', ...R, wrap((req, res) => {
    const c = done(req), b = req.body || {}, name = String(b.name ?? c.name).replace(/\s+/g, ' ').trim().slice(0, 60) || c.name;
    q('UPDATE clips SET name=?,keep=?,edit=? WHERE id=?').run(name, (b.keep ?? c.keep) ? 1 : 0, JSON.stringify(b.edit ? edit(c, b.edit) : c.edit), c.id);
    if (!b.edit || name !== c.name) changed(req.bot.id); res.json({ ok: true });
  }));
  app.delete(B + '/:cid', ...R, wrap((req, res) => { const c = done(req); halt(c.id); q('DELETE FROM clips WHERE id=?').run(c.id); wipe(c.dir); req.bot.log(`${req.acct.username} deleted clip "${c.name}"`); changed(req.bot.id); res.json({ ok: true }); }));
  const one = (c, uid) => { if (!c.tracks.some((t) => t.uid === uid)) throw Object.assign(new Error('Track not found.'), { status: 404 }); return uid; };
  app.get(B + '/:cid/t/:uid', ...R, wrap(async (req, res) => { const c = done(req); res.type('audio/ogg').sendFile(await source(c, one(c, req.params.uid), req.query.ns === '1')); }));
  app.get(B + '/:cid/peaks/:uid', ...R, wrap(async (req, res) => { const c = done(req); res.json(await peaks(c, one(c, req.params.uid))); }));
  app.get(B + '/:cid/export', ...R, wrap(async (req, res) => {
    slow(req); const f = String(req.query.fmt || 'mp3'); if (!Object.hasOwn(FMT, f)) throw new Error('Unknown format.');
    const c = done(req), file = await mix(c, f); res.download(file, fname(c, f), () => fs.rm(file, { force: true }, () => {}));
  }));
  app.post(B + '/:cid/sound', ...R, botAccess('sound'), wrap(async (req, res) => {
    slow(req); const c = done(req), e = edit(c); if (!e.skip && e.end - e.start > MAX_SOUND) throw new Error('Sounds can be up to 2 minutes. Trim the clip first.');
    const file = await mix(c, 'mp3'); try { if (fs.statSync(file).size > (MAX_SOUND + 1) * 2e4) throw new Error('Sounds can be up to 2 minutes. Trim the clip first.'); boards.addSound(req.bot.id, req.body?.name || c.name, fs.readFileSync(file), req.body?.board); } finally { fs.rmSync(file, { force: true }); }
    req.bot.log(`${req.acct.username} added clip "${c.name}" to the soundboard`); H.toBot(req.bot.id, { t: 'sounds' }); res.json({ ok: true });
  }));
  const free = () => {
    if (busy.size) throw new Error('Another clip is being transcribed. Pause it first or wait.');
    stt.retry(); if (stt.status().status === 'disabled') throw new Error('Speech-to-text is disabled on the server (STT=0).');
  };
  app.post(B + '/:cid/transcribe/:op', ...R, wrap((req, res) => {
    const c = done(req), op = req.params.op, j = c.tjob && JSON.parse(c.tjob); if (!j) throw new Error('Nothing is being transcribed.');
    if (op === 'pause') halt(c.id);
    else if (op === 'resume') { if (!busy.has(c.id)) { free(); runJob(c, j); } }
    else if (op === 'stop') { halt(c.id); if (j.lines.length) saveLines(c.id, j, true); saveJob(c.id, null); }
    else throw new Error('Unknown action.');
    changed(req.bot.id); res.json({ ok: true });
  }));
  app.post(B + '/:cid/transcribe', ...R, wrap((req, res) => {
    slow(req); const c = done(req), lang = ['en', 'tl'].includes(req.body?.lang) ? req.body.lang : 'auto';
    if (busy.has(c.id)) throw new Error('Already transcribing.'); free();
    const e = edit(c); runJob(c, { lang, e, i: 0, at: e.start, lines: [], missed: 0 }); res.json({ ok: true });
  }));
};
module.exports = { command, optOut, push, onJoin, end, suspend, removeBot, routes };
