'use strict';
// Music controls in one place: the /music slash command, the now-playing buttons, /api/v1 "music" and schedules.
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');

const DO = ['play', 'pause', 'resume', 'next', 'prev', 'stop', 'shuffle', 'repeat', 'volume', 'seek', 'remove', 'clear', 'now', 'queue'];
const mmss = (t) => { t = Math.max(0, Math.floor(t || 0)); const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = String(t % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`; };
// "90", "1:30" or "1:02:03" -> seconds (null when not a time)
const secs = (v) => { const p = String(v ?? '').trim().split(':'); if (!p[0] || p.length > 3 || p.some((x) => !/^\d+$/.test(x))) return null; return p.reduce((a, x) => a * 60 + Number(x), 0); };
const paused = (s) => !!s.mixer?.musicClip()?.paused;
const fail = (m) => { throw new Error(m); };
const full = (r) => (r.total > r.count ? `; ${r.total - r.count} left out, queue is full` : '');
const mayPlay = (bot, i) => require('./access').access(bot, i).has('music'); // own permission: Music player

const CMD = new SlashCommandBuilder().setName('music').setDescription('VoiceLink music player')
  .addSubcommand((c) => c.setName('play').setDescription('Play a song, link or playlist (empty = resume)').addStringOption((o) => o.setName('query').setDescription('Song, artist, YouTube or Spotify link').setMaxLength(200)))
  .addSubcommand((c) => c.setName('pause').setDescription('Pause the music'))
  .addSubcommand((c) => c.setName('resume').setDescription('Resume the music'))
  .addSubcommand((c) => c.setName('next').setDescription('Skip to the next song'))
  .addSubcommand((c) => c.setName('previous').setDescription('Restart this song, or go back one'))
  .addSubcommand((c) => c.setName('stop').setDescription('Stop the music and clear the queue'))
  .addSubcommand((c) => c.setName('nowplaying').setDescription('Show the current song with control buttons'))
  .addSubcommand((c) => c.setName('queue').setDescription('List the songs up next'))
  .addSubcommand((c) => c.setName('shuffle').setDescription('Shuffle the queue'))
  .addSubcommand((c) => c.setName('repeat').setDescription('Set repeat (empty = next mode)').addStringOption((o) => o.setName('mode').setDescription('Repeat mode').addChoices({ name: 'Off', value: 'off' }, { name: 'Queue', value: 'all' }, { name: 'This song', value: 'one' })))
  .addSubcommand((c) => c.setName('volume').setDescription('Set the music volume').addIntegerOption((o) => o.setName('percent').setDescription('0 to 150').setRequired(true).setMinValue(0).setMaxValue(150)))
  .addSubcommand((c) => c.setName('seek').setDescription('Jump to a time in the song').addStringOption((o) => o.setName('time').setDescription('Seconds or m:ss, e.g. 1:30').setRequired(true).setMaxLength(8)))
  .addSubcommand((c) => c.setName('remove').setDescription('Remove a song from the queue').addIntegerOption((o) => o.setName('position').setDescription('Position in /music queue').setRequired(true).setMinValue(1)))
  .addSubcommand((c) => c.setName('clear').setDescription('Clear the queue (keeps the current song)'));
const SUB = { previous: 'prev', nowplaying: 'now' };

async function play(s, query, by) {
  if (!s.channelId) fail('Bot is not in a voice channel.');
  const qq = String(query || '').trim().slice(0, 200);
  if (!qq) { if (s.music && paused(s)) { s.musicCtl({ do: 'pause' }); return 'Resumed.'; } fail(s.music ? 'Already playing.' : 'Type a song name or link.'); }
  if (require('./spotify').isLink(qq)) { const r = await s.addSpotify(qq, true); s.bot.log(`${by} played Spotify: ${r.name}`); return `Spotify: ${r.name} (${r.count} song${r.count > 1 ? 's' : ''}${full(r)}).`; }
  const pl = qq.match(/[?&]list=([\w-]{12,64})/); if (pl) { const r = await s.addYTPlaylist(pl[1], true); s.bot.log(`${by} played YouTube playlist: ${r.name}`); return `Playlist: ${r.name} (${r.count} songs added${full(r)}).`; }
  const had = !!s.music, yl = qq.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/))([\w-]{11})/);
  let v; if (yl) v = { id: yl[1], title: 'YouTube video', dur: 0 }; else { v = (await require('./music').search(qq))[0]; if (!v) fail('No results.'); }
  s.enqueue({ yt: v.id, label: v.title, dur: v.dur, add: true }); s.bot.log(`${by} played YouTube: ${v.title}`);
  return `${had ? 'Added to queue' : 'Now playing'}: ${v.title}`;
}

// Runs one control. Returns a short reply. v: query / repeat mode / volume % / time / position.
async function control(s, cmd, v, by) {
  cmd = SUB[cmd] || cmd; if (!DO.includes(cmd)) fail(`Unknown music action. Use: ${DO.join(', ')}.`);
  if (cmd === 'play') return play(s, v, by);
  if (cmd === 'now') return nowText(s);
  if (cmd === 'queue') return queueText(s);
  const Q = s.musicQ || [], need = () => { if (!s.music) fail('No music playing.'); };
  const log = (t) => s.bot.log(`${by} ${t}`);
  switch (cmd) {
    case 'pause': need(); if (paused(s)) return 'Already paused.'; s.musicCtl({ do: 'pause' }); log('paused the music'); return 'Paused.';
    case 'resume': need(); if (!paused(s)) return 'Not paused.'; s.musicCtl({ do: 'pause' }); log('resumed the music'); return 'Resumed.';
    case 'next': need(); s.musicCtl({ do: 'next' }); log('skipped a song'); return s.music ? `Now playing: ${s.music.label}` : 'Queue finished.';
    case 'prev': need(); s.musicCtl({ do: 'prev' }); return `Now playing: ${s.music?.label || '-'}`;
    case 'stop': if (!s.music && !Q.length) return 'No music playing.'; s.stopMusic(); log('stopped the music'); return 'Music stopped.';
    case 'shuffle': if (Q.length < 2) fail('Need at least 2 songs in the queue.'); s.musicCtl({ do: 'shuffle' }); return `Shuffled ${Q.length} songs.`;
    case 'repeat': { const m = ['off', 'all', 'one'].includes(v) ? v : { off: 'all', all: 'one', one: 'off' }[s.repeat || 'off']; s.repeat = m; s.emitQueue(); return `Repeat: ${{ off: 'off', all: 'queue', one: 'this song' }[m]}.`; }
    case 'volume': { const p = Number(v); if (!Number.isFinite(p) || p < 0 || p > 150) fail('Volume is 0 to 150.'); s.musicCtl({ do: 'vol', v: p / 100 }); return `Music volume ${Math.round(p)}%.`; }
    case 'seek': { need(); const t = secs(v); if (t == null) fail('Use seconds or m:ss, e.g. 1:30.'); s.musicCtl({ do: 'seek', v: t }); return `Jumped to ${mmss(t)}.`; }
    case 'remove': { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > Q.length) fail(Q.length ? `Pick 1 to ${Q.length}.` : 'The queue is empty.'); const lb = Q[n - 1].label; s.musicCtl({ do: 'remove', i: n - 1 }); return `Removed: ${lb}`; }
    case 'clear': if (!Q.length) return 'The queue is already empty.'; s.musicCtl({ do: 'clear' }); return 'Queue cleared.';
  }
}

function nowText(s) {
  const m = s.musicState(); if (!m) return 'No music playing.';
  const rep = { off: '', all: ' · Repeat queue', one: ' · Repeat song' }[m.repeat] || '';
  const next = m.queue.length ? `\nUp next: ${m.queue[0]}${m.queue.length > 1 ? ` (+${m.queue.length - 1} more)` : ''}` : '';
  return `${m.paused ? '⏸' : '▶'} **${m.label}**\n${mmss(m.pos)}${m.dur ? ' / ' + mmss(m.dur) : ''} · Volume ${Math.round(m.vol * 100)}%${rep}${next}`;
}
function queueText(s) {
  const Q = s.musicQ || []; if (!s.music && !Q.length) return 'The queue is empty.';
  const lines = Q.slice(0, 15).map((x, n) => `${n + 1}. ${x.label}${x.dur ? ` (${mmss(x.dur)})` : ''}`);
  return `Now: **${s.music?.label || '-'}**\n${lines.join('\n') || 'Nothing up next.'}${Q.length > 15 ? `\n…and ${Q.length - 15} more` : ''}`.slice(0, 1900);
}
function buttons(s) {
  if (!s.music) return [];
  const b = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId('vlmu:' + id).setLabel(label).setStyle(style);
  return [new ActionRowBuilder().addComponents(b('prev', '⏮'), b(paused(s) ? 'resume' : 'pause', paused(s) ? '▶' : '⏸', ButtonStyle.Primary), b('next', '⏭'), b('stop', '⏹', ButtonStyle.Danger), b('shuffle', '🔀')),
    new ActionRowBuilder().addComponents(b('repeat', '🔁'), b('voldown', '🔉'), b('volup', '🔊'), b('now', '↻'))];
}
const view = (s, note) => ({ content: (note && note !== nowText(s) ? note + '\n' : '') + nowText(s), components: buttons(s), allowedMentions: { parse: [] } });

async function onCommand(bot, i) {
  const eph = (content) => ({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  if (!i.guild) return i.reply(eph('Use this in a server.'));
  if (!mayPlay(bot, i)) return i.reply(eph('You do not have Music player access.'));
  const s = bot.sess(i.guildId), sub = i.options.getSubcommand(), by = `${i.user.username} (Discord)`;
  bot.emitEvent('command', { guildId: i.guildId, userId: i.user.id, user: i.user.username, command: 'music ' + sub });
  if (sub === 'nowplaying') return i.reply(s.music ? view(s) : eph('No music playing.')); // public, so others can use the buttons
  const v = i.options.getString('query') ?? i.options.getString('mode') ?? i.options.getInteger('percent') ?? i.options.getString('time') ?? i.options.getInteger('position');
  if (sub === 'play') await i.deferReply({ flags: MessageFlags.Ephemeral });
  const msg = await control(s, sub, v, by);
  return i.deferred ? i.editReply(msg) : i.reply(eph(msg));
}
async function onButton(bot, i) {
  if (!i.guild || !mayPlay(bot, i)) return i.reply({ content: 'You do not have Music player access.', flags: MessageFlags.Ephemeral });
  const s = bot.sess(i.guildId), id = i.customId.slice(5), by = `${i.user.username} (Discord)`;
  let note = '';
  try {
    if (id === 'voldown' || id === 'volup') note = await control(s, 'volume', Math.max(0, Math.min(150, Math.round((s.mixer.musicVol ?? 1) * 100) + (id === 'volup' ? 10 : -10))), by);
    else if (id !== 'now') note = await control(s, id, undefined, by);
  } catch (e) { note = e.message; }
  if (id === 'next' || id === 'prev') await new Promise((r) => setTimeout(r, 300)); // let the new song start before redrawing
  return i.update(view(s, note));
}
module.exports = { CMD, DO, control, onCommand, onButton, nowText, secs };
