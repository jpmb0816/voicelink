'use strict';
// Mixes mic + clip sources into 20ms Opus frames for @discordjs/voice.
// Keep music lowered this long after the last detected voice frame (no pumping between words)
const TALK_HOLD = 1500;
const { Readable } = require('stream');
const { spawn } = require('child_process');
const fs = require('fs');
const OpusScript = require('opusscript');
const FRAME = 960; // samples per 20ms @48k mono
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
// Decoded soundboard files, so a replay starts at once instead of waiting for ffmpeg. Temporary: kept in memory only,
// dropped after 30 min unused or when over 64 MB (oldest first). The key holds size + mtime, so a changed file is decoded again.
const SND = new Map(), SND_MAX = 64 * 1024 * 1024, SND_TTL = 30 * 60e3; let sndBytes = 0;
function sndKey(file, meta) { if (meta.ss || meta.music || meta.tts) return null; try { const st = fs.statSync(file); return `${file}|${st.size}|${st.mtimeMs}|${meta.max || 120}`; } catch { return null; } }
function sndPut(k, frames) {
  const n = frames.length * FRAME * 2; if (n > SND_MAX / 4) return;
  if (SND.has(k)) return; SND.set(k, { frames, n, t: Date.now() }); sndBytes += n;
  for (const [key, e] of SND) { if (sndBytes <= SND_MAX && Date.now() - e.t < SND_TTL) break; SND.delete(key); sndBytes -= e.n; }
}
setInterval(() => { for (const [k, e] of SND) if (Date.now() - e.t > SND_TTL) { SND.delete(k); sndBytes -= e.n; } }, 5 * 60e3).unref();

class Mixer {
  constructor(onNeedPlay) {
    this.enc = new OpusScript(48000, 2, OpusScript.Application.AUDIO);
    try { this.enc.encoderCTL(4002, 96000); } catch {} // OPUS_SET_BITRATE
    this.mic = []; // Int16Array frames
    this.musicVol = 0.7; this.masterVol = 1; this.ttsVol = 1; this.sfxVol = 1; this.clips = []; // {frames:[], vol, id, label, proc}
    this.clipVol = 1;
    this.micVol = 1;
    this.stream = null;
    this.onNeedPlay = onNeedPlay;
    this.stereo = Buffer.alloc(FRAME * 4);
  }
  has() { return this.mic.length > 0 || this.clips.some((c) => !c.paused && c.frames.length); }
  pushMic(int16) {
    if (int16.length !== FRAME) return;
    this.mic.push(int16);
    if (this.mic.length > 8) this.mic.splice(0, this.mic.length - 3); // keep latency low
    this.kick();
  }
  kick() {
    if (!this.stream || this.stream.destroyed) { this.stream = this.makeStream(); this.onNeedPlay(this.stream); }
    else if (this.stream.waiting && this.has()) { this.stream.waiting = false; this.stream.push(this.frame()); }
  }
  makeStream() {
    const s = new Readable({ objectMode: true, highWaterMark: 1, read: () => {
      if (this.has()) s.push(this.frame()); else s.waiting = true;
    } });
    return s;
  }
  endStream() { if (this.stream) { this.stream.destroy(); this.stream = null; } }
  frame() {
    const m = this.mic.shift(), out = this.stereo, duck = !!m || Date.now() - (this.lastTalk || 0) < TALK_HOLD || this.clips.some((c) => !c.music && !c.paused && (!c.done || c.frames.length)); const g = this.g = (this.g ?? 1) + ((duck ? 0.25 : 1) - (this.g ?? 1)) * (duck ? 0.3 : 0.08); const nw = Date.now();
    if (this.onDuck && this.musicClip?.() && (Math.abs(g - (this.gSent ?? 1)) > 0.03 || (g !== this.gSent && Math.abs(g - (duck ? 0.25 : 1)) < 0.01)) && nw - (this.gT || 0) > 100) {
      this.gSent = g; this.gT = nw; this.onDuck(g, !duck ? '' : m ? 'mic' : nw - (this.lastTalk || 0) < TALK_HOLD ? 'voice' : 'sound');
    }
    for (let i = 0; i < FRAME; i++) {
      let v = m ? m[i] * this.micVol : 0;
      for (const c of this.clips) { if (c.paused) continue; const f = c.frames[0]; if (f) v += f[i] * this.clipVol * (c.music ? this.musicVol * g : c.tts ? this.ttsVol : this.sfxVol); }
      v *= this.masterVol; v = v > 32767 ? 32767 : v < -32768 ? -32768 : v;
      out.writeInt16LE(v | 0, i * 4); out.writeInt16LE(v | 0, i * 4 + 2);
    }
    for (const c of this.clips) { if (c.paused) continue; if (c.frames.length) c.played = (c.played || 0) + 1; c.frames.shift(); if (c.frames.length < 250 && c.out?.isPaused()) c.out.resume(); }
    this.clips = this.clips.filter((c) => c.frames.length || !c.done);
    return this.enc.encode(out, FRAME);
  }
  // Decode any audio (stream or file path) via ffmpeg into frames; resolves when finished.
  playClip(input, meta = {}) {
    const key = typeof input === 'string' ? sndKey(input, meta) : null, hit = key && SND.get(key);
    if (hit) { SND.delete(key); hit.t = Date.now(); SND.set(key, hit); // most recently used goes last
      const clip = { frames: hit.frames.slice(), done: true, played: 0, ...meta }; this.clips.push(clip); this.kick(); return Promise.resolve(clip); }
    return new Promise((resolve, reject) => {
      if (typeof input === 'string') input = fs.createReadStream(input); // always pipe: no file/network protocols for ffmpeg
      const args = ['-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'pipe', ...(meta.ss ? ['-ss', String(meta.ss)] : []), '-i', 'pipe:0', '-t', String(meta.max || 120), '-f', 's16le', '-ar', '48000', '-ac', '1', 'pipe:1'];
      const p = spawn(FFMPEG, args, { stdio: ['pipe', 'pipe', 'ignore'] });
      const clip = { frames: [], done: false, proc: p, out: p.stdout, played: (meta.ss || 0) * 50, ...meta }, all = key ? [] : null;
      let rest = Buffer.alloc(0);
      this.clips.push(clip);
      p.stdout.on('data', (d) => {
        rest = Buffer.concat([rest, d]);
        while (rest.length >= FRAME * 2) {
          const b = rest.subarray(0, FRAME * 2);
          const f = new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); clip.frames.push(f); all?.push(f);
          rest = rest.subarray(FRAME * 2);
        }
        if (clip.music && clip.frames.length > 500) p.stdout.pause(); // music: keep ~10 s buffered; short clips load fully so their length is known at once
        this.kick();
      });
      p.on('error', reject);
      p.on('close', (code) => { clip.done = true; if (code === 0 && all && !clip.killed) sndPut(key, all); code === 0 || code === null ? resolve(clip) : reject(new Error('Audio decode failed')); });
      input.on('error', () => p.kill()); p.stdin.on('error', () => {}); input.pipe(p.stdin);
    });
  }
  stopClips(keepMusic) { for (const c of this.clips) if (!(keepMusic && c.music)) { c.killed = true; c.proc?.kill(); c.frames.length = 0; c.done = true; } this.clips = this.clips.filter(c => keepMusic && c.music); }
  stopClip(c) { c.killed = true; c.proc?.kill(); c.frames.length = 0; c.done = true; this.clips = this.clips.filter((x) => x !== c); }
  musicClip() { return this.clips.find((c) => c.music); }
  stopMusic() { for (const c of this.clips) if (c.music) { c.killed = true; c.proc?.kill(); c.frames.length = 0; c.done = true; } this.clips = this.clips.filter(c => !c.music); }
  destroy() { this.stopClips(); this.endStream(); this.enc.delete?.(); }
}
module.exports = { Mixer, FRAME, FFMPEG };
