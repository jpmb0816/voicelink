'use strict';
// Who may use a bot from Discord: per person, per permission, kept here only (no Discord roles).
const { PermissionFlagsBits: P } = require('discord.js');
const { db, q, getSetting, setSetting } = require('./db');
const ACCESS = ['commands', 'music', 'sounds', 'discord', 'upload'], LABEL = { commands: 'Commands', music: 'Music player', sounds: 'Custom sounds', discord: 'Discord sounds', upload: 'Add sounds' };
db.exec('CREATE TABLE IF NOT EXISTS access_users(bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE, guild_id TEXT, user_id TEXT, access TEXT, PRIMARY KEY(bot_id, guild_id, user_id, access))');
const put = (botId, gid, uid, a) => q('INSERT OR IGNORE INTO access_users(bot_id,guild_id,user_id,access) VALUES(?,?,?,?)').run(botId, gid, uid, a);
if (!getSetting('access_v1')) { // once: people allowed before keep their access (cmd_perms is no longer used)
  for (const r of q("SELECT * FROM cmd_perms WHERE type='user'").all()) for (const a of r.access ? r.access.split(',') : ['commands']) if (ACCESS.includes(a)) put(r.bot_id, r.guild_id, r.target, a);
  setSetting('access_v1', 1);
}
if (!getSetting('access_v2')) { // once: music became its own permission; people with Commands keep music
  for (const r of q("SELECT * FROM access_users WHERE access='commands'").all()) put(r.bot_id, r.guild_id, r.user_id, 'music');
  setSetting('access_v2', 1);
}

const same = (v) => String(v || '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
// Bot names are unique in the whole panel, ignoring case and spacing. id = the bot being renamed.
function botName(v, id) {
  const n = String(v || '').replace(/\s+/g, ' ').trim().slice(0, 40).trim(); if (!n) throw new Error('Give the bot a name.');
  if (q('SELECT id,name FROM bots').all().some((b) => b.id !== id && same(b.name) === same(n))) throw new Error(`A bot named "${n}" already exists.`);
  return n;
}

function access(bot, i) { // what the person behind a Discord command or click may do
  if (bot.owners.has(i.user.id) || i.memberPermissions?.has(P.ManageGuild)) return new Set(['admin', ...ACCESS]);
  return new Set(q('SELECT access FROM access_users WHERE bot_id=? AND guild_id=? AND user_id=?').all(bot.id, i.guildId, i.user.id).map((r) => r.access));
}
const guild = (bot, gid) => { const g = bot.client?.guilds.cache.get(gid); if (!g) throw new Error('The bot must be online and in this server.'); return g; };
const check = (list) => { const l = ACCESS.filter((a) => list.includes(a)); if (!l.length) throw new Error('Pick at least one permission.'); return l; };
const names = (l) => l.map((a) => LABEL[a]).join(', ');
async function member(g, uid) { try { return await g.members.fetch(uid); } catch (e) { if ([10007, 10013].includes(e.code)) return null; throw e; } }
async function grant(bot, gid, uid, list, by) {
  list = check(list); const m = await member(guild(bot, gid), uid);
  if (!m) throw new Error('That person is not in this server.'); if (m.user.bot) throw new Error('Bots cannot be given access.');
  for (const a of list) put(bot.id, gid, uid, a);
  bot.log(`${by} gave ${m.user.username} access: ${names(list)}`); bot.hub.toBot(bot.id, { t: 'perms' });
}
function revoke(bot, gid, uid, list, by) {
  for (const a of list = check(list)) q('DELETE FROM access_users WHERE bot_id=? AND guild_id=? AND user_id=? AND access=?').run(bot.id, gid, uid, a);
  bot.log(`${by} removed access from ${bot.client?.users.cache.get(uid)?.username || uid}: ${names(list)}`); bot.hub.toBot(bot.id, { t: 'perms' });
}

const person = (id, m) => ({ id, name: m?.displayName, username: m?.user.username, avatar: m?.displayAvatarURL({ size: 64 }) });
function load(bot, g, ids) { // names not in memory yet: ask Discord (at most once a minute), then open panels refresh
  const m = (bot._permT ||= new Map()), now = Date.now(); if (!ids.length || now - (m.get(g.id) || 0) < 60000) return; m.set(g.id, now);
  (async () => { let n = 0; for (let i = 0; i < ids.length; i += 100) n += (await g.members.fetch({ user: ids.slice(i, i + 100) })).size; if (n) bot.hub.toBot(bot.id, { t: 'perms' }); })().catch((e) => bot.log(`Could not load names for the access list: ${e.message}`));
}
function list(bot, gid) {
  const g = bot.client?.guilds.cache.get(gid), rows = q('SELECT user_id id,access FROM access_users WHERE bot_id=? AND guild_id=?').all(bot.id, gid);
  if (g && bot.client.isReady?.()) load(bot, g, [...new Set(rows.map((r) => r.id))].filter((id) => !g.members.cache.has(id)));
  return ACCESS.map((key) => ({ key, users: rows.filter((r) => r.access === key).map((r) => person(r.id, g?.members.cache.get(r.id))).sort((a, b) => (a.name || '~').localeCompare(b.name || '~')) }));
}
async function search(bot, gid, text) { // by name, username or ID
  const g = guild(bot, gid), t = text.trim().replace(/^@/, ''); if (!t) return [];
  const found = /^\d{15,22}$/.test(t) ? [await member(g, t)].filter(Boolean) : [...(await g.members.search({ query: t, limit: 10 })).values()];
  return found.filter((m) => !m.user.bot).map((m) => person(m.id, m));
}
module.exports = { ACCESS, LABEL, botName, access, grant, revoke, list, search };
