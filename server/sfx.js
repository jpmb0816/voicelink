// Sound import: Freesound.org search (needs FREESOUND_KEY) + safe download from a public https link.
const dns = require('dns').promises, net = require('net');
const KEY = () => process.env.FREESOUND_KEY || '';
const MAX = 3 * 1024 * 1024;

async function search(q) {
  if (!KEY()) throw new Error('Freesound is not set up. Add FREESOUND_KEY to the .env file (free key: freesound.org/apiv2/apply).');
  q = String(q || '').trim().slice(0, 100); if (!q) return [];
  const u = new URL('https://freesound.org/apiv2/search/text/');
  Object.entries({ query: q, page_size: 20, filter: 'duration:[0 TO 30]', fields: 'id,name,duration,previews,license,username', token: KEY() }).forEach(([k, v]) => u.searchParams.set(k, v));
  const r = await fetch(u, { signal: AbortSignal.timeout(10000) }); if (!r.ok) throw new Error(r.status === 401 ? 'Freesound key is invalid.' : 'Freesound search failed.');
  const j = await r.json();
  return (j.results || []).map((x) => ({ id: x.id, name: String(x.name).replace(/\.[a-z0-9]{2,4}$/i, '').slice(0, 60), dur: x.duration, url: x.previews?.['preview-hq-mp3'], user: x.username, license: /by-nc/.test(x.license) ? 'CC BY-NC' : /by\//.test(x.license) ? 'CC BY' : /zero|publicdomain/.test(x.license) ? 'CC0' : 'CC' })).filter((x) => x.url);
}

const bad = (ip) => { if (net.isIPv4(ip)) { const [a, b] = ip.split('.').map(Number); return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224; }
  const l = ip.toLowerCase(); return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || (l.startsWith('::ffff:') && bad(l.slice(7))); };

// Download an audio file from a public https URL (no private network addresses, max 3 MB, 3 redirects).
async function download(url) {
  for (let hop = 0; hop < 4; hop++) {
    let u; try { u = new URL(url); } catch { throw new Error('Invalid link.'); }
    if (u.protocol !== 'https:' || u.username || u.password) throw new Error('Use an https:// link.');
    const ips = await dns.lookup(u.hostname, { all: true }).catch(() => []); if (!ips.length || ips.some((x) => bad(x.address))) throw new Error('That address is not allowed.');
    const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'VoiceLink/1.0' } });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { url = new URL(r.headers.get('location'), u).href; continue; }
    if (!r.ok) throw new Error(`Download failed (${r.status}).`);
    const ct = r.headers.get('content-type') || ''; if (!/^(audio\/|application\/octet-stream|video\/(mp4|webm|ogg))/.test(ct)) throw new Error('That link is not an audio file.');
    if (Number(r.headers.get('content-length')) > MAX) throw new Error('File is over 3 MB.');
    const parts = []; let n = 0; for await (const c of r.body) { n += c.length; if (n > MAX) throw new Error('File is over 3 MB.'); parts.push(c); }
    return { buf: Buffer.concat(parts), name: decodeURIComponent(u.pathname.split('/').pop() || 'Sound').replace(/\.[^.]+$/, '') };
  }
  throw new Error('Too many redirects.');
}
// MyInstants has no API: read its public search page (cached 10 min).
const MIC = new Map();
async function myinstants(q) {
  q = String(q || '').trim().slice(0, 100); if (!q) return [];
  const hit = MIC.get(q); if (hit && Date.now() - hit.t < 6e5) return hit.r;
  const r = await fetch('https://www.myinstants.com/en/search/?name=' + encodeURIComponent(q), { signal: AbortSignal.timeout(10000), headers: { 'User-Agent': 'Mozilla/5.0 (VoiceLink)' } });
  if (!r.ok) throw new Error('MyInstants search failed.');
  const html = await r.text(), out = [], re = /play\('(\/media\/sounds\/[^'"<>]+?\.mp3)'[\s\S]*?class="instant-link[^>]*>([^<]{1,80})</g; let x;
  const un = (t) => t.replace(/&amp;/g, '&').replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
  while ((x = re.exec(html)) && out.length < 30) out.push({ id: x[1], name: un(x[2]).slice(0, 60), url: 'https://www.myinstants.com' + x[1], dur: 0, user: 'MyInstants', license: 'unknown' });
  MIC.set(q, { t: Date.now(), r: out }); if (MIC.size > 200) MIC.delete(MIC.keys().next().value);
  return out;
}
module.exports = { search, download, myinstants };
