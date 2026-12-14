// Spotify links -> track names (Spotify audio is DRM-protected; songs are played from YouTube matches).
// Uses Spotify's public embed page, no API key. Works for track, album and playlist links.
const RE = /^https:\/\/open\.spotify\.com\/(?:intl-[a-z]{2}\/)?(track|album|playlist)\/([A-Za-z0-9]{10,40})/;
const isLink = (u) => RE.test(String(u || '').trim());
async function resolve(url) {
  const m = String(url || '').trim().match(RE); if (!m) throw new Error('Not a Spotify track, album or playlist link.');
  const r = await fetch(`https://open.spotify.com/embed/${m[1]}/${m[2]}`, { signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'Mozilla/5.0 (VoiceLink)' } });
  if (!r.ok) throw new Error('Spotify link not found (is it private?).');
  const j = (await r.text()).match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/); if (!j) throw new Error('Could not read that Spotify page.');
  const e = JSON.parse(j[1])?.props?.pageProps?.state?.data?.entity; if (!e) throw new Error('Could not read that Spotify page.');
  const mk = (title, artist, ms) => ({ title: String(title || '').slice(0, 100), artist: String(artist || '').slice(0, 100), dur: Math.round((ms || 0) / 1000) });
  const list = e.trackList ? e.trackList.map((t) => mk(t.title, t.subtitle, t.duration)) : [mk(e.name || e.title, (e.artists || []).map((a) => a.name).join(', '), e.duration)];
  return { name: e.name || e.title || 'Spotify', type: m[1], tracks: list.filter((t) => t.title).slice(0, 100) };
}
module.exports = { isLink, resolve };
