'use strict';
// Scheduled actions + idle auto-leave. Ticks every 15 s.
const path = require('path');
const { q, DATA } = require('./db');
const audit = require('./audit');

const ACTIONS = ['join', 'leave', 'tts', 'sound', 'mute', 'deafen', 'music', 'stop'];
const MUSIC = ['play', 'pause', 'resume', 'next', 'stop', 'shuffle', 'volume'];
const validTz = (tz) => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } };
function parts(ts, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(ts).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), y: +p.year, m: +p.month, d: +p.day };
}
const offset = (ts, tz) => { const p = parts(ts, tz); const [hh, mm] = p.time.split(':'); return Date.UTC(p.y, p.m - 1, p.d, +hh, +mm) - Math.floor(ts / 6e4) * 6e4; };
function zoned(y, m, d, time, tz) { const [hh, mm] = time.split(':').map(Number), g = Date.UTC(y, m - 1, d, hh, mm); let t = g - offset(g, tz); const o2 = offset(t, tz); if (g - o2 !== t) t = g - o2; return t; }
function nextRun(s, now = Date.now()) {
  if (!s.enabled) return null;
  if (s.kind === 'once') return s.last_run ? null : s.at;
  const days = s.days.split(',').map(Number);
  for (let k = 0; k <= 7; k++) {
    const p = parts(now + k * 864e5, s.tz);
    if (!days.includes(p.wd)) continue;
    const t = zoned(p.y, p.m, p.d, s.time, s.tz);
    if (t > now - 6e4 && `${p.date} ${s.time}` !== s.last_slot) return t;
  }
  return null;
}
function describe(s) {
  const D = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return s.kind === 'once' ? 'Once' : s.days === '0,1,2,3,4,5,6' ? `Daily ${s.time}` : `${s.days.split(',').map((d) => D[d]).join(', ')} ${s.time}`;
}

// Validate & normalize input from API; throws on bad input.
function clean(b, bot) {
  const s = { name: String(b.name || '').trim().slice(0, 40) || 'Schedule', kind: b.kind === 'once' ? 'once' : 'weekly', tz: String(b.tz || 'UTC'), action: String(b.action || ''), params: {} };
  if (!validTz(s.tz)) throw new Error('Unknown time zone.');
  if (s.kind === 'once') { s.at = Number(b.at); if (!(s.at > Date.now() - 6e4 && s.at < Date.now() + 366 * 864e5)) throw new Error('Pick a future date and time.'); s.days = ''; s.time = ''; }
  else {
    s.time = String(b.time || ''); if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s.time)) throw new Error('Pick a time.');
    const days = [...new Set((Array.isArray(b.days) ? b.days : []).map(Number).filter((d) => d >= 0 && d <= 6))].sort();
    if (!days.length) throw new Error('Pick at least one day.'); s.days = days.join(','); s.at = null;
  }
  if (!ACTIONS.includes(s.action)) throw new Error('Pick an action.');
  const p = b.params || {};
  if (s.action === 'join') { s.params.channel = String(p.channel || '').slice(0, 25); bot.vchan(String(b.guild), s.params.channel); }
  if (s.action === 'tts') { s.params.text = String(p.text || '').trim().slice(0, 500); if (!s.params.text) throw new Error('Type the TTS text.'); s.params.lang = ['auto', 'en', 'tl', 'taglish'].includes(p.lang) ? p.lang : 'auto'; }
  if (s.action === 'sound') { s.params.id = Number(p.id); if (!q('SELECT 1 FROM sounds WHERE id=? AND bot_id=?').get(s.params.id, bot.id)) throw new Error('Pick a sound.'); }
  if (['mute', 'deafen'].includes(s.action)) s.params.on = !!p.on;
  if (s.action === 'music') { s.params.do = MUSIC.includes(p.do) ? p.do : 'play'; s.params.value = String(p.value ?? '').trim().slice(0, 200);
    if (s.params.do === 'play' && !s.params.value) throw new Error('Type a song name or link.');
    if (s.params.do === 'volume' && !(Number(s.params.value) >= 0 && Number(s.params.value) <= 150 && s.params.value !== '')) throw new Error('Volume is 0 to 150.'); }
  return s;
}

async function run(hub, s) {
  const b = hub.bots.get(s.bot_id); if (!b || b.status !== 'online') throw new Error('Bot offline');
  if (!b.hasGuild(s.guild_id)) throw new Error('Bot is not in that server');
  const se = b.sess(s.guild_id), p = JSON.parse(s.params || '{}'), by = `Schedule "${s.name}"`;
  const needCh = () => { if (!se.channelId) throw new Error('Bot is not in a voice channel'); };
  switch (s.action) {
    case 'join': await se.join(p.channel, by); break;
    case 'leave': if (se.channelId) se.leave(by); break;
    case 'tts': needCh(); se.enqueue({ text: p.text, lang: p.lang, label: p.text.slice(0, 60) }); b.log(`${by} queued TTS`); break;
    case 'sound': { needCh(); const r = q('SELECT name,file FROM sounds WHERE id=? AND bot_id=?').get(p.id, b.id); if (!r) throw new Error('Sound deleted'); se.enqueue({ file: path.join(DATA, 'sounds', r.file), soundKey: String(p.id), label: r.name }); b.log(`${by} played ${r.name}`); break; }
    case 'mute': needCh(); se.setSelf({ mute: p.on }, by); break;
    case 'deafen': needCh(); se.setSelf({ deaf: p.on }, by); break;
    case 'music': needCh(); b.log(`${by}: ${await require('./musiccmd').control(se, p.do, p.value, by)}`); break;
    case 'stop': se.stopAudio(by, true); break;
    default: throw new Error('This action is no longer available. Delete the schedule.');
  }
}
async function fire(hub, s, slot) {
  let result = 'OK';
  try { await audit.als.run({ source: 'schedule', actor: s.name, action: 'schedule.' + s.action }, () => run(hub, s)); } catch (e) { result = e.message; hub.bots.get(s.bot_id)?.log(`Schedule "${s.name}" failed: ${e.message}`); }
  q('UPDATE schedules SET last_run=?, last_slot=COALESCE(?, last_slot), last_result=?, enabled=CASE WHEN kind=\'once\' THEN 0 ELSE enabled END WHERE id=?').run(Date.now(), slot || null, result, s.id);
  hub.toBot(s.bot_id, { t: 'schedules' });
  hub.bots.get(s.bot_id)?.emitEvent('schedule.run', { guildId: s.guild_id, name: s.name, action: s.action, result });
  return result;
}
function start(hub) {
  const alone = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const s of q('SELECT * FROM schedules WHERE enabled=1').all()) {
      if (s.kind === 'once') { if (s.at <= now && !s.last_run) { q('UPDATE schedules SET last_run=? WHERE id=?').run(now, s.id); fire(hub, s); } continue; }
      const p = parts(now, s.tz), slot = `${p.date} ${s.time}`;
      if (p.time === s.time && s.days.split(',').map(Number).includes(p.wd) && s.last_slot !== slot) { q('UPDATE schedules SET last_slot=? WHERE id=?').run(slot, s.id); fire(hub, s, slot); }
    }
    for (const b of hub.bots.values()) {
      const idle = Number(b.settings?.idleLeave) || 0;
      for (const se of b.sessions.values()) {
        const k = `${b.id}:${se.guildId}`;
        if (!idle || !se.channelId || b.humansIn(se.guildId, se.channelId) > 0) { alone.delete(k); continue; }
        if (!alone.has(k)) alone.set(k, now);
        else if (now - alone.get(k) >= idle * 6e4) { alone.delete(k); se.leave(`Auto-leave (alone ${idle} min)`); }
      }
    }
  }, 15e3).unref();
}
module.exports = { start, clean, fire, nextRun, describe, validTz };
