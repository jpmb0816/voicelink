// YouTube search + audio stream via yt-dlp (install: ~/.local/bin/yt-dlp, winget, or PATH)
const { spawn, execFile } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const BIN = [process.env.YTDLP, path.join(os.homedir(), '.local/bin/yt-dlp'), path.join(os.homedir(), 'AppData/Local/Microsoft/WinGet/Links/yt-dlp.exe'), '/usr/local/bin/yt-dlp', '/usr/bin/yt-dlp'].find((p) => p && fs.existsSync(p)) || 'yt-dlp';
const ID = /^[\w-]{11}$/;
// Temporary audio cache: songs are saved while they play so seeking/switching is instant. Wiped on every start; capped at 1 GB.
const CACHE = path.join(process.env.VL_DATA || path.join(__dirname, '..', 'data'), 'cache');
fs.rmSync(CACHE, { recursive: true, force: true }); fs.mkdirSync(CACHE, { recursive: true, mode: 0o700 });
const file = (id) => path.join(CACHE, id + '.m4a'), busy = new Map();
const cached = (id) => ID.test(id) && fs.existsSync(file(id));
function prune() { try { const L = fs.readdirSync(CACHE).filter((f) => f.endsWith('.m4a')).map((f) => { const p = path.join(CACHE, f), st = fs.statSync(p); return { p, s: st.size, t: st.atimeMs }; }).sort((a, b) => a.t - b.t);
  let tot = L.reduce((n, x) => n + x.s, 0); while (tot > 1e9 && L.length > 1) { const x = L.shift(); fs.rmSync(x.p, { force: true }); tot -= x.s; } } catch {} }
function ensure(id) {
  if (!ID.test(id) || cached(id)) return Promise.resolve(); if (busy.has(id)) return busy.get(id);
  const tmp = path.join(CACHE, id + '.dl');
  const pr = new Promise((res) => { const p = spawn(BIN, ['-f', 'bestaudio[ext=m4a]/bestaudio', '-o', tmp, '--no-part', '--no-playlist', '--no-warnings', '-q', '--max-filesize', '200M', '--', 'https://www.youtube.com/watch?v=' + id], { stdio: 'ignore' });
    p.on('error', () => res()); p.on('close', (code) => { try { if (code === 0 && fs.existsSync(tmp)) { fs.renameSync(tmp, file(id)); prune(); } else fs.rmSync(tmp, { force: true }); } catch {} busy.delete(id); res(); }); });
  busy.set(id, pr); return pr;
}

function search(q) {
  q = String(q || '').replace(/[\r\n]/g, ' ').trim().slice(0, 100);
  if (!q) return Promise.resolve([]);
  return new Promise((res, rej) => execFile(BIN, ['--flat-playlist', '-j', '--no-warnings', '--', 'ytsearch10:' + q], { timeout: 20000, maxBuffer: 4e6 }, (e, out) => {
    if (e) return rej(new Error(e.code === 'ENOENT' ? 'yt-dlp is not installed.' : 'Search failed.'));
    res(out.split('\n').filter(Boolean).map((l) => { try { const j = JSON.parse(l); return ID.test(j.id) && j.live_status !== 'is_live' ? { id: j.id, title: String(j.title || '').slice(0, 120), channel: j.channel || j.uploader || '', dur: j.duration || 0 } : null; } catch { return null; } }).filter(Boolean));
  }));
}

function stream(id, m4a) {
  if (!ID.test(id)) throw new Error('Bad video id.');
  if (cached(id)) { const f = file(id); try { fs.utimesSync(f, new Date(), fs.statSync(f).mtime); } catch {} return fs.createReadStream(f); }
  ensure(id); // download in the background for instant seeking next time
  const p = spawn(BIN, ['-f', m4a ? 'bestaudio[ext=m4a]/bestaudio' : 'bestaudio', '-o', '-', '--no-playlist', '--no-warnings', '-q', '--', 'https://www.youtube.com/watch?v=' + id], { stdio: ['ignore', 'pipe', 'ignore'] });
  p.on('error', () => {}); p.stdout.on('close', () => p.kill());
  return p.stdout;
}
const PL = /^[\w-]{12,64}$/;
const run = (args, ms = 30000) => new Promise((res, rej) => execFile(BIN, args, { timeout: ms, maxBuffer: 2e7 }, (e, out) => e ? rej(new Error(e.code === 'ENOENT' ? 'yt-dlp is not installed.' : 'YouTube request failed.')) : res(out)));
async function searchPlaylists(q) {
  q = String(q || '').replace(/[\r\n]/g, ' ').trim().slice(0, 100); if (!q) return [];
  const out = await run(['--flat-playlist', '-j', '--no-warnings', '--playlist-end', '10', '--', 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q) + '&sp=EgIQAw%3D%3D']);
  return out.split('\n').filter(Boolean).map((l) => { try { const j = JSON.parse(l); return PL.test(j.id) ? { pl: j.id, title: String(j.title || 'Playlist').slice(0, 120), channel: j.channel || j.uploader || '', thumb: (j.thumbnails || []).find((t) => /^https:\/\/i\.ytimg\.com\//.test(t.url))?.url || null } : null; } catch { return null; } }).filter(Boolean);
}
async function playlist(id) {
  if (!PL.test(id)) throw new Error('Bad playlist link.');
  const j = JSON.parse(await run(['--flat-playlist', '-J', '--no-warnings', '--playlist-end', '100', '--', 'https://www.youtube.com/playlist?list=' + id], 45000));
  const items = (j.entries || []).filter((e) => ID.test(e.id) && !/^\[(Private|Deleted) video\]$/.test(e.title)).map((e) => ({ yt: e.id, label: String(e.title || 'Video').slice(0, 80), dur: e.duration || 0 }));
  return { name: String(j.title || 'YouTube playlist').slice(0, 120), items };
}
module.exports = { search, stream, ensure, cached, searchPlaylists, playlist };
