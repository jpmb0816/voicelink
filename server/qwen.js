'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { Readable } = require('node:stream');

const dir = process.env.VL_QWEN_DIR;
const binary = dir && path.resolve(dir, 'build/qwen-tts');
const model = 'qwen-talker-0.6b-customvoice-Q4_K_M.gguf';
const codec = 'qwen-tokenizer-12hz-Q8_0.gguf';
const voices = ['aiden', 'ryan', 'serena', 'vivian', 'uncle_fu', 'ono_anna', 'sohee', 'eric', 'dylan'];
const limit = 100;
const filDir = process.env.VL_NOESIS_DIR;
const filBinary = filDir && path.resolve(filDir, 'build/qwen-tts');
const filModel = filDir && path.resolve(filDir, 'noesis-fil-Q4_0.gguf');
const filVoice = 'noesis-fil';
const filLimit = 50;
function hasFilipino() {
  if (!filDir || !available()) return false;
  try {
    fs.accessSync(filBinary, fs.constants.X_OK);
    fs.accessSync(filModel, fs.constants.R_OK);
    return true;
  } catch { return false; }
}
function list() {
  if (!available()) return [];
  return hasFilipino() ? [...voices, filVoice] : voices;
}
const cache = new Map();
let active;
// Four milestones: load the seven weight groups, build the prompt, generate
// all acoustic frames, then decode and validate the WAV.
function progress(job, stage, value, frames) {
  job.info = [stage, value, 4, frames];
  for (const listener of job.listeners) listener.report(...job.info);
}

function available() {
  if (!dir) return false;
  try {
    fs.accessSync(binary, fs.constants.X_OK);
    for (const file of [model, codec]) fs.accessSync(path.join(dir, file), fs.constants.R_OK);
    return true;
  } catch { return false; }
}

function validate(text, voice = 'aiden') {
  if (!available()) throw new Error('Local Qwen3-TTS is unavailable. Check VL_QWEN_DIR.');
  const fil = voice === filVoice;
  if (fil && !hasFilipino()) throw new Error('The Filipino model is unavailable. Check VL_NOESIS_DIR.');
  if (voice && !fil && !voices.includes(voice)) throw new Error('Unknown Qwen voice.');
  const max = fil ? filLimit : limit;
  if (text.length > max) throw new Error(`Local speech accepts up to ${max} characters. Shorten the phrase.`);
  const key = JSON.stringify([voice || 'aiden', text]);
  if (!cache.has(key) && active?.key !== key) {
    if (active) throw new Error('Qwen is busy. Try again after the current phrase finishes.');
    // The Pi used about 2 GiB for one short phrase. Leave room for Discord and the OS.
    if (process.platform === 'linux') {
      const availableKB = Number(fs.readFileSync('/proc/meminfo', 'utf8').match(/MemAvailable:\s+(\d+)/)?.[1]);
      const minGiB = fil ? 2.75 : 2.25;
      if (availableKB < minGiB * 1024 * 1024) throw new Error(`Qwen needs at least ${minGiB} GiB available RAM. Free memory or select Edge.`);
    }
  }
  return key;
}

async function generate(text, voice, job) {
  const { signal } = job.controller;
  const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vl-qwen-'));
  const file = path.join(tmp, 'speech.wav');
  try {
    signal.throwIfAborted();
    // NOESIS is a Base checkpoint with the Filipino adapter merged. It has
    // no preset speaker IDs or Filipino language token. Use its automatic mode.
    const fil = voice === filVoice;
    const maxFrames = fil ? 75 : 250; // 12.5 frames per second
    const args = [fil ? filBinary : binary, '--model', fil ? filModel : model, '--codec', codec, '--device', 'CPU',
      ...(fil ? ['--lang', 'auto'] : ['--lang', 'English', '--speaker', voice]),
      '--seed', '42', '--max-new', String(maxFrames), '--codec-chunk-dur', fil ? '6' : '3', '-o', file];
    await new Promise((resolve, reject) => {
      const child = execFile('nice', ['-n', '12', ...args], { cwd: dir, signal, timeout: 150000, killSignal: 'SIGKILL' },
        (err) => err ? reject(new Error(err.killed ? 'Qwen timed out. Try a shorter phrase.' : 'Local speech failed. Check the Qwen runtime and available memory.')) : resolve());
      child.stdin.on('error', () => {}); // an early process exit is reported above
      // Only publish stages, never the prompt, voice, or runtime log.
      const lines = require('node:readline').createInterface({ input: child.stderr });
      let groups = 0;
      lines.on('line', line => {
        const frames = line.match(/\[Pipeline\] Generated (\d+) frames/);
        const done = line.match(/\[Pipeline\] Generation done : (\d+) frames/);
        if (line.startsWith('[WeightCtx] Loaded')) progress(job, 'Loading voice', Math.min(++groups / 7, 1));
        else if (line.includes('[Pipeline] Ready')) progress(job, 'Preparing text', 1);
        else if (line.includes('[Prompt] Built')) progress(job, 'Generating speech', 2, 0);
        else if (frames) {
          // Advance within the third step by actual frames emitted against the
          // hard limit. End-of-speech completes that step, often much earlier.
          const count = Number(frames[1]);
          progress(job, 'Generating speech', 2 + count / maxFrames, count);
        }
        else if (done) progress(job, 'Decoding audio', 3, Number(done[1]));
      });
      child.stdin.end(text);
    });
    const wav = await fs.promises.readFile(file);
    if (wav.length <= 44 || wav.toString('ascii', 0, 4) !== 'RIFF') throw new Error('Qwen produced no audio.');
    if (wav.length >= maxFrames * 1920 * 2) throw new Error(`Local speech reached the ${maxFrames / 12.5}-second limit. Shorten the phrase.`);
    signal.throwIfAborted();
    progress(job, 'Audio ready', 4);
    return wav;
  } finally { await fs.promises.rm(tmp, { recursive: true, force: true }); }
}

async function synth(text, voice, listener) {
  const key = validate(text, voice);
  let wav = cache.get(key);
  if (!wav) {
    if (!active) {
      const job = { key, controller: new AbortController(), listeners: new Set(), info: ['Loading voice', 0, 4] };
      active = job;
      job.result = generate(text, voice, job).finally(() => { if (active === job) active = null; });
    }
    const job = active;
    if (job.controller.signal.aborted) throw new Error('Local speech is stopping. Try again in a moment.');
    const { signal } = listener;
    job.listeners.add(listener);
    listener.report(...job.info);
    // Identical requests share the process. Stop it only when the last listener leaves.
    const { promise, reject } = Promise.withResolvers();
    const cancel = () => {
      job.listeners.delete(listener);
      if (!job.listeners.size) job.controller.abort();
      else reject(signal.reason);
    };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      wav = await Promise.race([job.result, promise]);
    } catch (err) {
      throw signal.reason || err;
    } finally {
      signal.removeEventListener('abort', cancel);
      job.listeners.delete(listener);
    }
    signal.throwIfAborted();
  }
  cache.delete(key);
  cache.set(key, wav);
  if (cache.size > 24) cache.delete(cache.keys().next().value);
  return { stream: Readable.from(wav), lang: voice === filVoice ? 'fil' : 'en', voice, type: 'audio/wav' };
}

module.exports = { available, voices, list, limit, filLimit, validate, synth };
