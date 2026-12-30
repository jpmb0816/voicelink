'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { FFMPEG } = require('./mixer');

// Decode through the same restricted pipe as playback. Seek after input for non-seekable streams.
let running = 0;
async function trimSound(bytes, start, end) {
  const seconds = (v) => typeof v === 'number' || (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v)) ? Number(v) : NaN;
  start = seconds(start); end = seconds(end);
  if (!(start >= 0 && Number.isFinite(end) && end > start && end <= start + 120))
    throw new Error('Choose a start and end up to 120 seconds apart.');
  if (running >= 2) throw new Error('Audio editor busy. Try again shortly.');
  running++;
  let dir;
  try {
    // A seekable output lets FFmpeg record encoder padding for accurate repeat edits.
    dir = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'vl-trim-'));
    const file = path.join(dir, 'cut.mp3');
    await new Promise((resolve, reject) => {
      const p = spawn(FFMPEG, ['-v', 'error', '-protocol_whitelist', 'pipe', '-i', 'pipe:0',
        '-ss', String(start), '-t', String(end - start), '-map', '0:a:0', '-map_metadata', '-1',
        '-ar', '48000', '-ac', '2', '-b:a', '160k', '-abort_on', 'empty_output', file],
        { stdio: ['pipe', 'ignore', 'ignore'], timeout: 20000, killSignal: 'SIGKILL' });
      p.stdin.on('error', () => {}); // Decoder may finish before consuming the entire source.
      p.on('error', () => reject(new Error('Could not start FFmpeg.')));
      p.on('close', code => {
        if (code !== 0) return reject(new Error('Could not trim this audio. Check the selected times.'));
        resolve();
      });
      p.stdin.end(bytes);
    });
    return await fs.readFile(file);
  } finally {
    running--;
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
}
module.exports = trimSound;
