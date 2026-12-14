'use strict';
// Manages one Python whisper worker shared by all bots.
const { spawn } = require('child_process');
const path = require('path');

const PY = process.env.PYTHON || 'python3';
const MAX_BACKLOG = 6;
const st = { proc: null, status: process.env.STT === '0' ? 'disabled' : 'idle', error: null, queue: [], busy: null, buf: '', seq: 0, listeners: new Set() };

function setStatus(s, e = null) { st.status = s; st.error = e; for (const f of st.listeners) f(); }
function start() {
  if (st.proc || st.status === 'disabled' || st.status === 'error') return;
  setStatus('starting');
  const p = st.proc = spawn(PY, [path.join(__dirname, 'stt_worker.py')], { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, PYTHONUNBUFFERED: '1' } });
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
module.exports = { transcribe, status, retry, onStatus: (f) => st.listeners.add(f) };
