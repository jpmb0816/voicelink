'use strict';
const { WebSocket } = require('ws');
const { isIPv4 } = require('node:net');
const { createHash } = require('node:crypto');
const { Readable } = require('node:stream');
const local = require('./qwen');
const voices = [...local.voices, 'noesis-fil'];
const setting = 'remote_qwen_v1';
function parse(code) {
  const [version, ip, port, pin, token, ...extra] = String(code || '').trim().split('|');
  const [a,b] = (ip || '').split('.').map(Number);
  if (version !== 'VLQ1' || extra.length || !isIPv4(ip) || !(a === 10 || a === 127 ||
      (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127)) ||
      !/^\d{4,5}$/.test(port) || +port < 1024 || +port > 65535 ||
      !/^[\w-]{43}$/.test(pin || '') || !/^[\w-]{32}$/.test(token || '')) throw new Error('Paste the complete VLQ1 pairing code from the PC.');
  return { ip, port, pin, token };
}
function configured() {
  const db = require('./db');
  const value = db.getSetting(setting, '');
  if (!value) return null;
  try { return parse(db.dec(value)); } catch { return null; }
}
function validate(text,voice) {
  const cfg = configured();
  if (!cfg) throw new Error('Pair the PC in Admin → Remote Qwen first.');
  if (voice && !voices.includes(voice)) throw new Error('Unknown remote voice.');
  const max = voice === 'noesis-fil' ? local.filLimit : local.limit;
  if (text.length > max) throw new Error(`This voice accepts up to ${max} characters.`);
  return cfg;
}
function request(cfg, payload, job) {
  return new Promise((resolve,reject) => {
    const check = payload.type === 'check';
    const socket = new WebSocket(`wss://${cfg.ip}:${cfg.port}/v1/tts`, {
      // Per-pair certificate pin checked on open, before sending credentials or text.
      rejectUnauthorized: false, followRedirects: false, perMessageDeflate: false,
      handshakeTimeout: 6000, maxPayload: 960044
    });
    const timer = setTimeout(() => finish(new Error('Remote Qwen timed out.')), check ? 9000 : 160000);
    let ended = false;
    const abort = () => finish(job.signal.reason);
    function finish(err, result) {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      job?.signal.removeEventListener('abort',abort);
      socket.terminate();
      if (err) reject(err); else resolve(result);
    }
    const offline = () => finish(new Error('Remote Qwen disconnected. Check the PC, address and firewall.'));
    socket.on('error',offline);
    socket.on('close',offline);
    let verified = false;
    socket.on('open',() => {
      const cert = socket._socket.getPeerCertificate().raw;
      if (!cert || createHash('sha256').update(cert).digest('base64url') !== cfg.pin)
        return finish(new Error('Remote certificate changed. Pair the PC again.'));
      verified = true;
      socket.send(JSON.stringify({ ...payload, token: cfg.token }));
    });
    socket.on('message',(data,binary) => {
      if (!verified || ended) return;
      const invalid = () => finish(new Error('Unexpected response from remote Qwen.'));
      if (binary) {
        if (check || data.length <= 44 || data.toString('ascii',0,4) !== 'RIFF' ||
            data.toString('ascii',8,12) !== 'WAVE' || data.readUInt32LE(40) !== data.length-44) return invalid();
        return finish(null,data);
      }
      let m; try { m = JSON.parse(data.toString()); } catch { return invalid(); }
      if (typeof m?.error === 'string') return finish(new Error(m.error.slice(0,160)));
      if (check && m?.ready && Array.isArray(m.voices) && voices.every(v => m.voices.includes(v))) return finish(null,true);
      if (check || typeof m?.stage !== 'string' || !Number.isFinite(m.value) || m.value < 0 || m.value > 4) return invalid();
      job.report('PC · ' + m.stage.slice(0,48),m.value,4,Number.isInteger(m.frames) ? m.frames : undefined);
    });
    if (job?.signal.aborted) abort();
    else job?.signal.addEventListener('abort',abort,{once:true});
  });
}
async function synth(text,voice,job) {
  const cfg = validate(text,voice);
  job.report('Connecting to PC',0,4);
  const wav = await request(cfg,{ type:'synth',text,voice },job);
  job.signal.throwIfAborted();
  return { stream:Readable.from(wav), type:'audio/wav', lang:voice === 'noesis-fil' ? 'fil' : 'en', voice };
}
function routes(app,need,admin,wrap) {
  const db = require('./db');
  const route = '/api/admin/remote-qwen';
  const info = () => ({ address: configured()?.ip || '' });
  app.get(route,need,admin,wrap((req,res) => res.json(info())));
  app.put(route,need,admin,wrap(async (req,res) => {
    const code = String(req.body?.code || '').trim();
    const cfg = code ? parse(code) : configured();
    if (!cfg) throw new Error('Enter a pairing code.');
    await request(cfg,{ type:'check' });
    if (code) db.setSetting(setting,db.enc(code));
    res.json(info());
  }));
  app.delete(route,need,admin,wrap((req,res) => { db.setSetting(setting,''); res.json(info()); }));
}
module.exports = { routes, synth, validate, voices, configured, parse, request };
