'use strict';
// Private soundboard inside Discord: /vl sounds or a posted button opens a panel only that person sees.
const path = require('path');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, TextDisplayBuilder, MessageFlags } = require('discord.js');
const { q, DATA } = require('./db');
const boards = require('./boards');
const { access } = require('./access');
const COOLDOWN = 1000;

async function discordList(bot, gid, fresh) { // cached for a minute so opening and playing are quick
  const m = (bot._panelDs ||= new Map()), c = m.get(gid); if (c && !fresh && Date.now() - c.ts < 6e4) return c.list;
  const r = await bot.discordSounds(gid), list = [...r.guild, ...r.defaults]; m.set(gid, { ts: Date.now(), list }); return list;
}
const VIEWS = { sounds: 'Custom sounds', discord: 'Discord sounds' }, V2 = MessageFlags.IsComponentsV2, BLURPLE = 0x5865f2;
const btn = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const row = (...b) => new ActionRowBuilder().addComponents(...b), text = (x) => new TextDisplayBuilder().setContent(x);
const EMOJI = /^\p{RGI_Emoji}$/v;
// One view as a list of messages. Each board is a coloured box; Discord allows 40 parts per message. view = null: only the choice.
// plain = emoji inside the text, for when Discord refuses one as a button icon.
async function render(bot, gid, can, view, plain) {
  const secs = [], emojis = bot.client?.guilds.cache.get(gid)?.emojis?.cache, open = Object.keys(VIEWS).filter((v) => can.has(v));
  if (view === 'sounds') { // a sound on several boards is listed once, under its first board
    const left = new Map(boards.list(bot.id, 0).map((s) => [s.id, { key: `c${s.id}`, name: s.name, emoji: s.emoji, boards: s.boards }]));
    for (const b of boards.boards(bot.id)) { const l = [...left].filter(([, s]) => s.boards.includes(b.id)); for (const [id] of l) left.delete(id); secs.push([`${b.emoji || ''} ${b.name}`.trim(), l.map((x) => x[1]), b.color ? parseInt(b.color.slice(1), 16) : null]); }
    secs.push(['Other sounds', [...left.values()], null]);
  } else if (view === 'discord') {
    const l = (await discordList(bot, gid)).map((s) => ({ key: `d${s.id}`, name: s.name, emoji: s.emoji, emojiId: s.emojiId, locked: !!s.locked, own: !!s.src }));
    secs.push(['This server', l.filter((s) => s.own), BLURPLE], ['Discord defaults', l.filter((s) => !s.own), null]);
  }
  const sound = (s) => {
    const icon = !plain && (s.emojiId && emojis?.has(s.emojiId) ? { id: s.emojiId } : EMOJI.test(s.emoji || '') ? { name: s.emoji } : null);
    const b = btn(`vlsb:p:${s.key}`, `${s.locked ? '🔒 ' : ''}${!icon && s.emoji ? s.emoji + ' ' : ''}${s.name || 'Sound'}`.slice(0, 80)); if (icon) b.setEmoji(icon); return b; };
  const msgs = []; let cur = [text(view ? `## 🔊 ${VIEWS[view]}` : '## 🔊 Soundboard\nWhat do you want to show?')], used = 1, box = null;
  if (open.length > 1) { cur.push(row(...open.map((v) => btn(`vlsb:v:${v}`, VIEWS[v], v === view || !view ? ButtonStyle.Primary : ButtonStyle.Secondary)))); used += 1 + open.length; }
  const flush = () => { if (view) cur.push(row(btn('vlsb:stop', 'Stop my sounds', ButtonStyle.Danger))); msgs.push(cur); cur = []; used = 0; box = null; };
  let any = false;
  for (const [title, items, color] of secs) { box = null; for (let n = 0; n < items.length; n += 5) {
    const part = items.slice(n, n + 5); any = true; if (used + (box ? 0 : 2) + 1 + part.length > 38) flush(); // 2 parts are kept for the stop button
    if (!box) { box = new ContainerBuilder().addTextDisplayComponents(text(n ? `**${title}** (continued)` : `### ${title}\n-# ${items.length} sound${items.length > 1 ? 's' : ''}`)); if (color != null) box.setAccentColor(color); cur.push(box); used += 2; }
    box.addActionRowComponents(row(...part.map(sound))); used += 1 + part.length;
  } }
  if (view && !any) cur.push(text('No sounds here yet.'));
  flush(); return msgs;
}
// Show a view in the private panel: the first message is edited, longer lists continue in more private messages.
async function show(bot, i, can, view) {
  const rich = await render(bot, i.guildId, can, view), safe = await render(bot, i.guildId, can, view, true);
  const send = (fn, n) => fn(rich[n]).catch((e) => { if (e.code !== 50035) throw e; return fn(safe[n]); }); // 50035 = Discord refused something, such as an emoji
  const all = (bot._panelMsgs ||= new Map()), run = { i, ids: [] };
  const first = await send((components) => i.editReply({ components, flags: V2 }), 0), old = all.get(first.id);
  all.set(first.id, run); setTimeout(() => { if (all.get(first.id) === run) all.delete(first.id); }, 15 * 60000).unref(); // Discord lets us remove them for 15 minutes
  for (const id of old?.ids || []) await old.i.deleteReply(id).catch(() => {});
  for (let n = 1; n < rich.length; n++) {
    if (all.get(first.id) !== run) return; // switched again meanwhile
    const m = await send((components) => i.followUp({ components, flags: V2 | MessageFlags.Ephemeral }), n);
    if (all.get(first.id) !== run) return void i.deleteReply(m.id).catch(() => {}); run.ids.push(m.id);
  }
}

async function play(bot, i, can, key, { spam } = {}) { // spam: desktop app, rapid clicks allowed
  const s = bot.sess(i.guildId), disc = key[0] === 'd', id = key.slice(1);
  if (!can.has(disc ? 'discord' : 'sounds')) throw new Error('You no longer have access to these sounds.');
  const ready = () => {
    if (!s.channelId) throw new Error('The bot is not in a voice channel.');
    if (i.member?.voice?.channelId !== s.channelId) throw new Error('Join the same voice channel as the bot first.');
    if (s.selfMute) throw new Error('The bot is muted.');
  };
  ready();
  const cd = (bot._panelCd ||= new Map()), now = Date.now(); if (!spam && now - (cd.get(i.user.id) || 0) < COOLDOWN) throw new Error('Slow down a little.'); cd.set(i.user.id, now);
  let file, name;
  if (disc) {
    const find = (l) => l.find((x) => String(x.id) === id), d = find(await discordList(bot, i.guildId)) || find(await discordList(bot, i.guildId, true)); if (!d) throw new Error('That sound no longer exists.');
    name = d.name; file = await boards.discordFile(id); ready();
  } else {
    const r = q('SELECT name,file FROM sounds WHERE id=? AND bot_id=?').get(Number(id), bot.id); if (!r) throw new Error('That sound no longer exists.');
    name = r.name; file = path.join(DATA, 'sounds', r.file);
  }
  s.playOver({ file, soundKey: disc ? 'ds:' + id : id, label: name || 'Sound', uid: i.user.id }, spam); bot.log(`${i.user.username} (Discord panel) played ${name}`);
}

const NO = 'You do not have access to the soundboard. Ask a server manager.';
async function open(bot, i) { // from the command or the posted button
  const can = access(bot, i); if (!can.has('sounds') && !can.has('discord')) return i.reply({ content: NO, flags: MessageFlags.Ephemeral });
  const have = Object.keys(VIEWS).filter((v) => can.has(v));
  await i.deferReply({ flags: MessageFlags.Ephemeral }); await show(bot, i, can, have.length === 1 ? have[0] : null); // one permission: nothing to choose
}
async function post(i) { // sent as a normal bot message, so the channel does not show who used the command
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try { const ch = i.channel || await i.client.channels.fetch(i.channelId); await ch.send({ flags: V2, components: [new ContainerBuilder().setAccentColor(BLURPLE).addTextDisplayComponents(text('### 🔊 Soundboard\nClick to open your own soundboard. Others cannot see what you open.')).addActionRowComponents(row(btn('vlsb:open', 'Open soundboard', ButtonStyle.Primary)))] }); }
  catch (e) { throw [50001, 50013].includes(e.code) ? new Error('The bot needs "View Channel" and "Send Messages" in this channel.') : e; }
  return i.editReply('Soundboard button posted.');
}
async function onComponent(bot, i) {
  if (!i.guildId) return;
  const [, a, x] = i.customId.split(':'); if (a === 'open') return open(bot, i);
  await i.deferUpdate(); // answer at once: Discord allows 3 s
  try {
    const can = access(bot, i); if (a === 'stop') { bot.sess(i.guildId).stopMine(i.user.id); return; }
    if (!can.has('sounds') && !can.has('discord')) throw new Error(NO);
    if (a === 'v' && VIEWS[x]) { if (!can.has(x)) throw new Error('You no longer have access to these sounds.'); return await show(bot, i, can, x); }
    if (a !== 'p') throw new Error('This panel is from an older version. Open the soundboard again.');
    await play(bot, i, can, x);
  } catch (e) { await i.followUp({ content: e.message, flags: MessageFlags.Ephemeral }); }
}
module.exports = { open, post, onComponent, render, play };
