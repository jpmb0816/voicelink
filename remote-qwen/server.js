'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const https = require('node:https');
const { spawn, spawnSync } = require('node:child_process');
const { WebSocketServer, WebSocket } = require('ws');
const selfsigned = require('selfsigned');
const { isIPv4 } = require('node:net');

const voices = ['aiden','ryan','serena','vivian','uncle_fu','ono_anna','sohee','eric','dylan','noesis-fil'];
function privateIP(ip) {
  if (!isIPv4(ip)) return false;
  const [a,b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127);
}
async function identity(dir) {
  const file = path.join(dir, 'pairing-private.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const until = new Date(); until.setFullYear(until.getFullYear() + 5);
  const pair = await selfsigned.generate([{ name: 'commonName', value: 'VoiceLink Qwen' }],
    { keySize: 2048, algorithm: 'sha256', notAfterDate: until });
  const creds = { cert: pair.cert, key: pair.private, token: crypto.randomBytes(24).toString('base64url') };
  fs.writeFileSync(file, JSON.stringify(creds), { flag: 'wx', mode: 0o600 });
  return creds;
}
function wave(pcm) {
  const h = Buffer.alloc(44);
  h.write('RIFF'); h.writeUInt32LE(pcm.length+36,4); h.write('WAVEfmt ',8);
  h.writeUInt32LE(16,16); h.writeUInt16LE(1,20); h.writeUInt16LE(1,22);
  h.writeUInt32LE(24000,24); h.writeUInt32LE(48000,28); h.writeUInt16LE(2,32);
  h.writeUInt16LE(16,34); h.write('data',36); h.writeUInt32LE(pcm.length,40);
  return Buffer.concat([h,pcm]);
}

function engine(dir, exe) {
  let worker, current, idle;
  const cache = new Map();
  const stop = () => {
    clearTimeout(idle);
    const child = worker;
    worker = null;
    if (child) child.kill();
  };
  function load(mode) {
    stop();
    const child = worker = spawn(exe,[mode], { cwd: dir, windowsHide: true, stdio: ['pipe','pipe','pipe'] });
    child.mode = mode;
    let groups = 0;
    const failed = () => {
      if (worker !== child) return;
      stop();
      current?.finish('CPU worker exited. Check the model files and available memory.');
    };
    child.once('error', failed); child.once('close', failed); child.stdin.on('error', failed);
    require('node:readline').createInterface({ input: child.stderr }).on('line', line => {
      if (worker !== child || !current) return;
      const frames = line.match(/\[Pipeline\] Generated (\d+) frames/);
      const done = line.match(/\[Pipeline\] Generation done : (\d+) frames/);
      if (line.startsWith('[WeightCtx] Loaded')) current.progress('Loading model', Math.min(++groups / 7,1));
      else if (line.includes('[Pipeline] Ready')) current.progress('Preparing text', 1);
      else if (line.includes('[Prompt] Built')) current.progress('Generating speech', 2);
      else if (frames) current.progress('Generating speech', 2 + Number(frames[1])/current.max, Number(frames[1]));
      else if (done) current.progress('Decoding audio', 3, Number(done[1]));
    });
    let buf = Buffer.alloc(0);
    child.stdout.on('data', data => {
      if (worker !== child || !current) return;
      buf = Buffer.concat([buf,data]);
      if (buf.length < 4) return;
      const size = buf.readUInt32LE(0);
      if (!size || size % 2 || size > 960000 || buf.length > size+4) return failed();
      if (buf.length < size+4) return;
      const result = buf.subarray(4); buf = Buffer.alloc(0);
      if (size >= current.max * 3840) return current.finish('Clip too long. Please shorten the phrase.');
      current.finish(null, wave(result));
    });
  }
  function run(ws, text, voice) {
    const fil = voice === 'noesis-fil', mode = fil ? 'fil' : 'en';
    const key = JSON.stringify([voice, text]);
    if (cache.has(key)) return ws.endAudio(cache.get(key));
    if (current) return ws.fail('Remote PC is busy. Try again shortly.');
    clearTimeout(idle);
    const job = current = {
      max: fil ? 75 : 250,
      progress(stage,value,frames) { ws.json({ stage,value,frames }); },
      finish(err,audio) {
        if (current !== job) return;
        current = null; clearTimeout(timer);
        if (worker) idle = setTimeout(stop, 600000).unref();
        if (err) return ws.fail(err);
        if (!audio) return;
        cache.set(key,audio);
        if (cache.size > 24) cache.delete(cache.keys().next().value);
        job.progress('Audio ready',4);
        ws.endAudio(audio);
      }
    };
    const timer = setTimeout(() => { stop(); job.finish('Remote generation timed out.'); },150000);
    ws.once('close', () => { if (current === job) { stop(); job.finish(); } });
    if (worker?.mode !== mode) { job.progress('Loading model',0); load(mode); }
    else job.progress('Preparing text',1);
    worker.stdin.write(voice + '\t' + text + '\n');
  }
  return { run, stop };
}

async function start(dir, exe, host='0.0.0.0', port=8765) {
  const credentials = await identity(dir);
  const pin = crypto.createHash('sha256').update(new crypto.X509Certificate(credentials.cert).raw).digest('base64url');
  const cpu = engine(dir,exe);
  const server = https.createServer({ key: credentials.key, cert: credentials.cert, minVersion: 'TLSv1.2' },
    (_,res) => res.writeHead(404).end());
  const wss = new WebSocketServer({ server, path: '/v1/tts', maxPayload: 4096, perMessageDeflate: false,
    verifyClient: ({req}) => !req.headers.origin && privateIP(req.socket.remoteAddress) });
  wss.on('connection', ws => {
    const timer = setTimeout(() => ws.terminate(), 5000);
    ws.on('error', () => ws.terminate());
    ws.once('close', () => clearTimeout(timer));
    ws.json = obj => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj)); };
    ws.fail = error => { ws.json({error}); ws.close(); };
    ws.endAudio = audio => { if (ws.readyState === WebSocket.OPEN) ws.send(audio); ws.close(); };
    ws.once('message', raw => {
      clearTimeout(timer);
      let m; try { m = JSON.parse(raw.toString()); } catch { return ws.close(1008); }
      const token = Buffer.from(typeof m?.token === 'string' ? m.token : '');
      if (token.length !== credentials.token.length || !crypto.timingSafeEqual(token,Buffer.from(credentials.token))) return ws.fail('Invalid pairing code.');
      if (m.type === 'check') { ws.json({ ready:true, voices }); return ws.close(); }
      const text = typeof m.text === 'string' ? m.text.trim().replace(/[\x00-\x1f]+/g,' ') : '';
      if (m.type !== 'synth' || !voices.includes(m.voice) || !text || text.length > (m.voice === 'noesis-fil' ? 50 : 100)) return ws.fail('Invalid voice or text length.');
      cpu.run(ws,text,m.voice);
    });
  });
  await new Promise((resolve,reject) => { server.once('error',reject); server.listen(port,host,resolve); });
  const code = ip => ['VLQ1',ip,server.address().port,pin,credentials.token].join('|');
  return { code, close() { for (const ws of wss.clients) ws.terminate(); cpu.stop(); wss.close(); server.close(); } };
}
if (require.main === module) (async () => {
  for (const model of ['qwen-talker-0.6b-customvoice-Q4_K_M.gguf','qwen-tokenizer-12hz-Q8_0.gguf','noesis-fil-Q4_0.gguf'])
    if (!fs.existsSync(path.join(__dirname,model))) throw new Error('Extract the entire ZIP first. Missing ' + model);
  const fast = path.join(__dirname,'qwen-fast.exe');
  const test = spawnSync(fast,['check'],{ windowsHide:true });
  if (![0,3].includes(test.status)) throw new Error('Windows could not start the x64 speech worker. Check the extracted folder.');
  const exe = test.status === 0 ? fast : path.join(__dirname,'qwen-basic.exe');
  if (!fs.existsSync(exe)) throw new Error('Missing CPU worker. Extract the entire ZIP.');
  const app = await start(__dirname,exe);
  console.log('\nVoiceLink Qwen server  |  Windows x64  |  ' + (test.status === 0 ? 'AVX2' : 'Basic CPU'));
  console.log('Keep this window open. In VoiceLink, go to Admin > Remote Qwen and paste one complete code.\n');
  const ips = Object.values(os.networkInterfaces()).flat().filter(i => !i.internal && privateIP(i.address));
  if (!ips.length) console.log('No private IPv4 found. Connect to your home network or Tailscale and restart.');
  for (const i of ips) console.log('PC address ' + i.address + '\n' + app.code(i.address) + '\n');
  console.log('Keep the codes private. Press Ctrl+C to stop.');
  process.once('SIGINT', () => { app.close(); process.exit(0); });
})().catch(err => { console.error(err.message); process.exitCode = 1; });
module.exports = { start };
