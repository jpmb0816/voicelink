'use strict';
// Manages one Python whisper worker shared by all bots.
const { spawn } = require('child_process');
const path = require('path');

const { getSetting, setSetting } = require('./db');
// Bigger = more accurate but slower and more memory. Each one downloads once, on first use.
const MODELS = [['tiny', 'Tiny', '75 MB'], ['base', 'Base', '145 MB'], ['small', 'Small', '480 MB'], ['medium', 'Medium', '1.5 GB'], ['large-v3-turbo', 'Large v3 Turbo', '1.6 GB']].map(([id, name, size]) => ({ id, name, size }));
const model = () => getSetting('stt_model') || process.env.STT_MODEL || 'base';
// Switches between two jobs: the running part finishes on the old model, the rest continues on the new one.
function setModel(id) {
  if (!MODELS.some((m) => m.id === id)) throw new Error('Unknown model.'); if (id === model()) return;
  setSetting('stt_model', id); if (st.status === 'error') return setStatus('idle');
  if (st.proc) { st.swap = true; if (!st.busy) swap(); }
}
function swap() {
  const p = st.proc; st.swap = false; st.proc = null; st.buf = ''; st.status = 'idle';
  p.removeAllListeners('close'); p.stdout.removeAllListeners('data'); p.kill(); if (st.queue.length) start(); else setStatus('idle');
}
const PY = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const MAX_BACKLOG = 6;
const PROMPT = { auto: 'Usapan sa Taglish: Kumusta, tara na, okay lang, salamat.', tl: 'Kumusta kayo, salamat po.', en: undefined };
const st = { proc: null, status: process.env.STT === '0' ? 'disabled' : 'idle', error: null, queue: [], busy: null, buf: '', seq: 0, listeners: new Set() };

function setStatus(s, e = null) { st.status = s; st.error = e; if (s === 'error' || s === 'idle') for (const j of st.queue.splice(0)) j.cb(null); for (const f of st.listeners) f(); }
function start() {
  if (st.proc || st.status === 'disabled' || st.status === 'error') return;
  setStatus('starting');
  const p = st.proc = spawn(PY, [path.join(__dirname, 'stt_worker.py')], { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, PYTHONUNBUFFERED: '1', STT_MODEL: model() } });
  p.on('error', (e) => { st.proc = null; setStatus('error', `Cannot start Python: ${e.message}`); });
  p.on('close', () => { st.proc = null; if (st.busy) st.busy.cb(null); st.busy = null; if (st.status === 'ready' || st.status === 'starting') setStatus(st.status === 'starting' ? 'error' : 'idle', st.status === 'starting' ? 'Worker exited' : null); });
  p.stdin.on('error', () => {});
  p.stdout.on('data', (d) => {
    st.buf += d; let i;
    while ((i = st.buf.indexOf('\n')) >= 0) {
      const line = st.buf.slice(0, i); st.buf = st.buf.slice(i + 1);
      let m; try { m = JSON.parse(line); } catch { continue; }
      if ('ready' in m) { if (m.ready) { setStatus('ready'); pump(); } else setStatus('error', m.error); continue; }
      const job = st.busy; st.busy = null;
      if (job && job.id === m.id) job.cb(m.error ? null : m);
      pump();
    }
  });
}
function pump() {
  if (st.swap && !st.busy) return swap();
  if (st.status !== 'ready' || st.busy || !st.queue.length) return;
  const job = st.busy = st.queue.shift();
  const head = Buffer.from(JSON.stringify({ id: job.id, bytes: job.pcm.length, lang: job.lang, prompt: job.prompt }));
  const len = Buffer.alloc(4); len.writeUInt32LE(head.length);
  st.proc.stdin.write(Buffer.concat([len, head, job.pcm]));
}
// pcm: Int16 mono 16 kHz Buffer. cb(result|null)
function transcribe(pcm, { lang = null, prompt } = {}, cb) {
  if (st.status === 'disabled' || st.status === 'error') return cb(null);
  start();
  if (st.queue.length >= MAX_BACKLOG) st.queue.shift().cb(null); // keep it live: drop oldest
  st.queue.push({ id: ++st.seq, pcm, lang, prompt, cb }); pump();
}
const status = () => ({ status: st.status, error: st.error });
const retry = () => { if (st.status === 'error') { setStatus('idle'); start(); } };
module.exports = { MODELS, model, setModel, PROMPT, transcribe, status, retry, onStatus: (f) => st.listeners.add(f) };
