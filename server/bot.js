'use strict';
const NO_CONTENT = 'Message Content intent is off: chat text from others will be empty. Enable it in the Developer Portal.';
const { Client, Options, GatewayIntentBits: I, PermissionFlagsBits: P, ChannelType, SlashCommandBuilder, MessageFlags, ActionRowBuilder, StringSelectMenuBuilder } = require('discord.js');
const V = require('@discordjs/voice');
const { Session } = require('./session');
const { q } = require('./db');
const integ = require('./integrations');
const audit = require('./audit');
const panel = require('./panel');
const musiccmd = require('./musiccmd');
const access = require('./access');

const CMD = new SlashCommandBuilder().setName('vl').setDescription('VoiceLink bot control')
  .addSubcommand((s) => s.setName('join').setDescription('Join a voice channel (default: yours)').addChannelOption((o) => o.setName('channel').setDescription('Voice channel').addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)))
  .addSubcommand((s) => s.setName('move').setDescription('Move bot to a channel').addChannelOption((o) => o.setName('channel').setDescription('Voice channel').setRequired(true).addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)))
  .addSubcommand((s) => s.setName('leave').setDescription('Disconnect the bot'))
  .addSubcommand((s) => s.setName('mute').setDescription('Toggle bot self mute'))
  .addSubcommand((s) => s.setName('deafen').setDescription('Toggle bot self deafen'))
  .addSubcommand((s) => s.setName('tts').setDescription('Speak text').addStringOption((o) => o.setName('text').setDescription('Text').setRequired(true).setMaxLength(500))
    .addStringOption((o) => o.setName('lang').setDescription('Language').addChoices({ name: 'Auto', value: 'auto' }, { name: 'English', value: 'en' }, { name: 'Tagalog', value: 'tl' }, { name: 'Taglish', value: 'taglish' })))
  .addSubcommand((s) => s.setName('stop').setDescription('Stop TTS / sounds'))
  .addSubcommand((s) => s.setName('music').setDescription('Search YouTube music and pick a song').addStringOption((o) => o.setName('query').setDescription('Song or artist').setRequired(true).setMaxLength(100)))
  .addSubcommand((s) => s.setName('skip').setDescription('Skip to the next song'))
  .addSubcommand((s) => s.setName('pause').setDescription('Pause or resume the music'))
  .addSubcommand((s) => s.setName('clip').setDescription('Save the last moments of voice and post them here').addIntegerOption((o) => o.setName('seconds').setDescription('How far back (default 30)').setMinValue(5).setMaxValue(300)))
  .addSubcommand((s) => s.setName('recordme').setDescription('Choose if your own voice may be recorded').addBooleanOption((o) => o.setName('allow').setDescription('False = never record me').setRequired(true)))
  .addSubcommand((s) => s.setName('replay').setDescription('Replay a recent phrase or sound').addIntegerOption((o) => o.setName('n').setDescription('1 = most recent').setMinValue(1).setMaxValue(15)))
  .addSubcommand((s) => s.setName('follow').setDescription('Follow a user between channels (empty = stop)').addUserOption((o) => o.setName('user').setDescription('User')))
  .addSubcommand((s) => s.setName('allow').setDescription('Give a user access to /vl or the soundboard').addUserOption((o) => o.setName('target').setDescription('User').setRequired(true))
    .addStringOption((o) => o.setName('access').setDescription('What to allow (default: commands)').addChoices({ name: 'Commands (/vl)', value: 'commands' }, { name: 'Music player (/music)', value: 'music' }, { name: 'Custom sounds', value: 'sounds' }, { name: 'Discord sounds (locked too)', value: 'discord' }, { name: 'Add sounds (desktop app)', value: 'upload' })))
  .addSubcommand((s) => s.setName('deny').setDescription('Take access away from a user').addUserOption((o) => o.setName('target').setDescription('User').setRequired(true))
    .addStringOption((o) => o.setName('access').setDescription('What to remove (default: everything)').addChoices({ name: 'Commands (/vl)', value: 'commands' }, { name: 'Music player (/music)', value: 'music' }, { name: 'Custom sounds', value: 'sounds' }, { name: 'Discord sounds (locked too)', value: 'discord' }, { name: 'Add sounds (desktop app)', value: 'upload' })))
  .addSubcommand((s) => s.setName('perms').setDescription('List who can use /vl and the soundboard'))
  .addSubcommand((s) => s.setName('sounds').setDescription('Open your private soundboard'))
  .addSubcommand((s) => s.setName('soundpanel').setDescription('Post a button here that opens the soundboard'))
  .addSubcommand((s) => s.setName('sound').setDescription('Play one custom sound').addStringOption((o) => o.setName('name').setDescription('Sound name').setRequired(true).setAutocomplete(true).setMaxLength(40)))
  .addSubcommand((s) => s.setName('volume').setDescription('Set a volume (music: /music volume)').addStringOption((o) => o.setName('kind').setDescription('Which volume').setRequired(true).addChoices({ name: 'Master (everything)', value: 'master' }, { name: 'TTS', value: 'tts' }, { name: 'Sounds', value: 'sfx' }))
    .addIntegerOption((o) => o.setName('percent').setDescription('0 to 150').setRequired(true).setMinValue(0).setMaxValue(150)))
  .addSubcommand((s) => s.setName('nick').setDescription('Set the bot nickname here (empty = reset)').addStringOption((o) => o.setName('name').setDescription('Nickname').setMaxLength(32)))
  .addSubcommand((s) => s.setName('status').setDescription('Where the bot is and what is playing'))
  .addSubcommand((s) => s.setName('help').setDescription('List the commands you can use'))
  .toJSON();

class Bot {
  constructor(row, hub) {
    this.id = row.id; this.ownerId = row.owner_id; this.name = row.name; this.token = row.token;
    this.hub = hub; this.sessions = new Map(); this.logs = []; this.status = 'offline'; this.error = null;
    this.owners = new Set(); this.warn = null; this._t = new Map();
    try { this.settings = JSON.parse(row.settings || '{}'); } catch { this.settings = {}; }
    // Discord application id, from the token (its first part is the bot's user id), so it is known before login too.
    try { this.appId = Buffer.from(String(row.token || '').split('.')[0], 'base64').toString('utf8').replace(/\D/g, '') || null; } catch { this.appId = null; }
    this.standby = null; this.elsewhere = null; this.readyAt = null;
  }
  saveSettings() { q('UPDATE bots SET settings=? WHERE id=?').run(JSON.stringify(this.settings), this.id); }
  refresh() { this.hub.toBot(this.id, { t: 'bot', info: this.info() }); }

  // ---- one bot, several devices ----
  // The same bot (token) running on two VoiceLink servers, say a Pi and a Windows PC, makes them fight: each sees the
  // other's voice session as its own dropping and joins again, so the bot keeps leaving and coming back. Discord tags
  // each voice state with the gateway session that made it: one that is not ours means the bot is in use elsewhere.
  // Then this side steps back (standby): it drops its voice connection without telling Discord to leave (that
  // would kick the other device out), does not rejoin and does not answer commands, until someone takes over here.
  onRaw(p) {
    if (p.t === 'READY') { this.gw = p.d.session_id; this.me = p.d.user?.id; this.settings = { ...this.settings, mySessions: [p.d.session_id, ...(this.settings.mySessions || []).filter((x) => x !== p.d.session_id)].slice(0, 6) }; this.saveSettings(); }
    else if (p.t === 'GUILD_CREATE') for (const v of p.d.voice_states || []) this.foreignVoice(p.d.id, v);
    else if (p.t === 'VOICE_STATE_UPDATE') this.foreignVoice(p.d.guild_id, p.d);
  }
  foreignVoice(gid, v) {
    // Our own earlier sessions (before a restart or reconnect) are not another device.
    if (!this.me || v.user_id !== this.me || !v.channel_id || !v.session_id || v.session_id === this.gw || (this.settings.mySessions || []).includes(v.session_id)) return;
    this.enterStandby(gid, v.channel_id);
  }
  enterStandby(gid, cid, by) {
    const first = !this.standby;
    this.standby ||= { since: Date.now(), guilds: {}, by: null };
    if (gid && cid) this.standby.guilds[gid] = cid;
    if (by) this.standby.by = by;
    if (first) {
      this.holdVoice = true; // keep the saved voice channels for when it is taken over here
      for (const s of this.sessions.values()) if (s.channelId || s.conn) { const c = s.conn; s.conn = null; try { c?.destroy(false); } catch {} s.cleanup(); }
      this.holdVoice = false;
      if (Date.now() - (this.tookOver || 0) < 60e3) this.standby.back = true; // taken straight back: an older VoiceLink or another program there
      this.log(`This bot is in use on ${this.standby.by || 'another device'}. Paused here (no voice, no commands) so the two stop kicking each other out of voice. Use "Take over here" to run it on this device.`);
    }
    this.refresh();
  }
  // Another copy answered a command first (Discord: already acknowledged): it runs somewhere else too.
  sawElsewhere() { const first = !this.elsewhere || Date.now() - this.elsewhere.at > 600e3; this.elsewhere = { at: Date.now() }; if (first) this.log('Another copy of this bot answered a command first: it is running on another device too.'); this.refresh(); }
  // Taken over by another device: stop here and stay stopped (also after a restart) until started here again.
  pause(by) { this.settings = { ...this.settings, paused: { device: by, at: Date.now() } }; this.saveSettings(); this.log(`Moved to ${by}: stopped here. Start it here to take it back.`); this.stop(); }
  resume() { if (this.settings.paused) { const { paused, ...rest } = this.settings; this.settings = rest; this.saveSettings(); } this.standby = null; this.elsewhere = null; }
  // After a take over: join where the bot was on the other device, else the saved channels.
  rejoinAll(extra, by) {
    const want = { ...(this.settings.voice || {}), ...(extra || {}) };
    for (const [gid, cid] of Object.entries(want)) if (this.client?.guilds.cache.get(gid)?.channels.cache.has(cid) && !this.sessions.get(gid)?.channelId) audit.als.run({ source: 'system', actor: by }, () => this.sess(gid).join(cid, `${by} (take over)`)).catch((e) => this.log(`Take over: could not join (${e.message})`));
  }
  emitEvent(event, data) { try { integ.emit(this, event, data); } catch {} }
  sess(gid) { if (!this.sessions.has(gid)) this.sessions.set(gid, new Session(this, gid)); return this.sessions.get(gid); }
  log(text, meta) { try { audit.write(this.id, text, meta); } catch {} const e = { ts: Date.now(), text }; this.logs.push(e); if (this.logs.length > 200) this.logs.shift(); this.hub.toBot(this.id, { t: 'log', e }); }
  setStatus(s, err = null) { this.status = s; this.error = err; this.hub.toBot(this.id, { t: 'bot', info: this.info() }); }
  info() {
    const u = this.client?.user;
    const appId = u?.id || this.appId, names = (o) => Object.keys(o || {}).map((g) => this.where(g, o[g]));
    const others = require('./peers').runningElsewhere(appId).map((o) => o.name);
    return { id: this.id, name: this.name, status: this.status, error: this.error, warn: this.warn, tag: u?.tag, appId, settings: this.settings, avatar: u?.displayAvatarURL({ size: 64 }),
      standby: this.standby && { since: this.standby.since, by: this.standby.by || others[0] || null, where: names(this.standby.guilds), back: !!this.standby.back },
      paused: this.settings.paused || null, elsewhere: this.elsewhere && { at: this.elsewhere.at, by: others[0] || null }, others };
  }

  async start(content = true) {
    const why = this.retries ? this.error : null; this.stop(true); if (content) this.warn = null; this.standby = null; this.elsewhere = null; this.setStatus('connecting', why);
    const gen = this._gen; // stop() bumps this, so a stale login or retry can tell it was cancelled
    const intents = [I.Guilds, I.GuildVoiceStates, I.GuildMessages]; if (content) intents.push(I.MessageContent);
    // Small caches: room chat is fetched when opened, so keep few messages and drop old ones; nothing reads reactions, stickers or presences.
    const c = this.client = new Client({ intents, makeCache: Options.cacheWithLimits({ ...Options.DefaultMakeCacheSettings, MessageManager: 50, ReactionManager: 0, GuildStickerManager: 0, PresenceManager: 0 }),
      sweepers: { ...Options.DefaultSweeperSettings, messages: { interval: 1800, lifetime: 1800 } } });
    c.on('clientReady', async () => {
      this.retries = 0; this.readyAt = Date.now(); this.appId = c.user.id; this.setStatus('online');
      // A linked device already runs this bot: step back instead of joining voice (server/peers.js).
      const other = require('./peers').runningElsewhere(c.user.id)[0]; if (other && !this.standby) this.enterStandby(null, null, other.name);
      try { const app = await c.application.fetch(); this.owners = new Set(app.owner?.members ? [...app.owner.members.keys()] : [app.owner?.id]); } catch {}
      for (const g of c.guilds.cache.values()) g.commands.set([CMD, musiccmd.CMD]).catch((e) => this.log(`Could not register slash commands in ${g.name}: ${e.message}`));
      this.emitGuilds();
      const extra = this.pendingJoin; this.pendingJoin = null; if (extra && !this.standby) this.rejoinAll(extra, 'Take over');
      if (this.settings.autoRejoin !== false && !this.standby) for (const [gid, cid] of Object.entries(this.settings.voice || {})) if (c.guilds.cache.get(gid)?.channels.cache.has(cid) && !this.sessions.get(gid)?.channelId) this.autoJoin(gid, cid, 0);
    });
    c.on('guildCreate', (g) => { g.commands.set([CMD, musiccmd.CMD]).catch((e) => this.log(`Could not register slash commands in ${g.name}: ${e.message}`)); this.emitGuilds(); });
    c.on('guildDelete', (g) => { this.sessions.get(g.id)?.cleanup(); this.emitGuilds(); });
    c.on('raw', (p) => { try { this.onRaw(p); } catch (e) { this.log(`Device check: ${e.message}`); } }); // before discord.js handles it
    c.on('voiceStateUpdate', (o, n) => this.onVoice(o, n));
    c.on('channelUpdate', (o, n) => n.guild && this.emitRoom(n.guild.id));
    c.on('messageCreate', (m) => { if (m.guild) this.hub.toChatWatchers(this, m.guild.id, m.channelId, () => ({ t: 'chat', m: this.msg(m) })); }); // only sent to panels that have this chat open
    c.on('interactionCreate', (i) => !this.standby && i.isStringSelectMenu() && i.customId === 'vlyt' && audit.als.run({ source: 'discord', actor: `${i.user.username} (${i.user.id})`, action: 'cmd.music' }, () => this.onPick(i)).catch((e) => i.reply({ content: e.message, flags: MessageFlags.Ephemeral }).catch(() => {})));
    c.on('interactionCreate', (i) => !this.standby && i.isAutocomplete() && i.commandName === 'vl' && this.onAutocomplete(i).catch(() => {}));
    c.on('interactionCreate', (i) => !this.standby && i.isButton() && i.customId.startsWith('vlmu:') && audit.als.run({ source: 'discord', actor: `${i.user.username} (${i.user.id})`, action: 'cmd.music.' + i.customId.slice(5) }, () => musiccmd.onButton(this, i)).catch((e) => this.log(`Music buttons: ${e.message}`)));
    c.on('interactionCreate', (i) => !this.standby && i.isChatInputCommand() && i.commandName === 'music' && audit.als.run({ source: 'discord', actor: `${i.user.username} (${i.user.id})`, action: 'cmd.music.' + i.options.getSubcommand(false) }, () => musiccmd.onCommand(this, i)).catch((e) => (e.code === 40060 ? this.sawElsewhere() : i[i.deferred || i.replied ? 'followUp' : 'reply']({ content: e.message, flags: MessageFlags.Ephemeral }).catch(() => {}))));
    c.on('interactionCreate', (i) => !this.standby && i.isMessageComponent() && i.customId.startsWith('vlsb:') && audit.als.run({ source: 'discord', actor: `${i.user.username} (${i.user.id})`, action: 'cmd.sounds' }, () => panel.onComponent(this, i)).catch((e) => this.log(`Soundboard panel: ${e.message}`)));
    c.on('interactionCreate', (i) => !this.standby && i.isChatInputCommand() && i.commandName === 'vl' && audit.als.run({ source: 'discord', actor: `${i.user.username} (${i.user.id})`, action: 'cmd.' + i.options.getSubcommand(false) }, () => this.onCommand(i)).catch((e) => (e.code === 40060 ? this.sawElsewhere() : i[i.deferred || i.replied ? 'followUp' : 'reply']({ content: e.message, flags: MessageFlags.Ephemeral }).catch(() => {}))));
    c.on('error', (e) => this.log(`Client error: ${e.message}`));
    // Network drops: discord.js reconnects by itself; show it, and restart if it gives up.
    c.on('shardReconnecting', () => this.status === 'online' && this.setStatus('connecting', 'Lost connection to Discord. Reconnecting…'));
    c.on('shardResume', () => this.setStatus('online'));
    c.on('shardReady', () => c.isReady() && this.setStatus('online'));
    c.on('shardDisconnect', (ev) => gen === this._gen && (ev?.code === 4004 ? this.setStatus('error', 'Invalid bot token.') : ev?.code === 4014 && content ? (this.warn = NO_CONTENT, this.start(false)) : this.retry(content, 'Disconnected from Discord')));
    c.on('invalidated', () => gen === this._gen && this.retry(content, 'Discord session ended'));
    try { await c.login(this.token); }
    catch (e) {
      if (gen !== this._gen) return; // stopped or restarted meanwhile
      if (content && /disallowed intents/i.test(e.message)) { this.warn = NO_CONTENT; return this.start(false); }
      // Only a real auth failure means the token is bad. Anything else (no internet, DNS, Discord down) is retried; the token is kept.
      if (e.code === 'TokenInvalid' || e.status === 401 || /authentication failed/i.test(e.message)) return this.setStatus('error', 'Invalid bot token.');
      this.retry(content, `Can't reach Discord (${e.code || e.message})`);
    }
  }
  retry(content, why) {
    const wait = Math.min(300, 5 * 2 ** Math.min(this.retries || 0, 6)); this.retries = (this.retries || 0) + 1;
    this.stop(true); this.setStatus('connecting', `${why}. Retrying in ${wait}s…`); this.log(`${why}, retrying in ${wait}s`);
    const gen = this._gen; this._retry = setTimeout(() => gen === this._gen && this.start(content), wait * 1e3); this._retry.unref?.();
  }
  stop(silent) {
    clearTimeout(this._retry); this._retry = null; this._gen = (this._gen || 0) + 1;
    this.stopping = true;
    for (const s of this.sessions.values()) s.destroy();
    this.stopping = false;
    this.sessions.clear(); this.client?.destroy(); this.client = null;
    if (!silent) this.setStatus('offline');
  }

  // ---- data ----
  guilds() {
    return [...(this.client?.guilds.cache.values() || [])].map((g) => {
      const s = this.sessions.get(g.id);
      return { id: g.id, name: g.name, icon: g.iconURL({ size: 64 }), channelId: s?.channelId || null, channelName: s?.channelId ? g.channels.cache.get(s.channelId)?.name : null, lock: s?.lock?.username || null };
    });
  }
  memberName(gid, uid) { const g = this.client?.guilds.cache.get(gid); return g?.members.cache.get(uid)?.displayName || this.client?.users.cache.get(uid)?.username || 'Unknown'; }
  humansIn(gid, cid) { const c = this.client?.guilds.cache.get(gid)?.channels.cache.get(cid); return c ? c.members.filter((m) => !m.user.bot).size : 0; }
  hasGuild(gid) { return !!this.client?.guilds.cache.has(gid); }
  where(gid, cid) { const g = this.client?.guilds.cache.get(gid); return `${g?.name || 'server'} / ${g?.channels.cache.get(cid)?.name || 'room'}`; }
  room(gid) {
    const g = this.client?.guilds.cache.get(gid); if (!g) return null;
    const me = g.members.me, s = this.sess(gid);
    const channels = [...g.channels.cache.values()].filter((c) => c.isVoiceBased()).sort((a, b) => (a.parent?.position ?? -1) - (b.parent?.position ?? -1) || a.position - b.position)
      .map((c) => { const p = c.permissionsFor(me); return { id: c.id, name: c.name, cat: c.parent?.name || '', stage: c.type === ChannelType.GuildStageVoice, can: !!p?.has([P.ViewChannel, P.Connect, P.Speak]), limit: c.userLimit, members: [...c.members.values()].map((m) => this.member(m, s)) }; })
      .filter((c) => c.can || c.members.length);
    const p = me?.permissions;
    return { guild: { id: g.id, name: g.name }, ...s.state(), channels, perms: { mute: !!p?.has(P.MuteMembers), deafen: !!p?.has(P.DeafenMembers), move: !!p?.has(P.MoveMembers), nick: !!p?.has(P.ChangeNickname) }, nick: me?.nickname || '', meId: me?.id };
  }
  member(m, s) {
    const v = m.voice;
    return { id: m.id, idx: s.idx(m.id), name: m.displayName, avatar: m.displayAvatarURL({ size: 64 }), bot: m.user.bot, me: m.id === this.client.user.id,
      sm: !!v.selfMute, sd: !!v.selfDeaf, mm: !!v.serverMute, md: !!v.serverDeaf, st: !!v.streaming, cam: !!v.selfVideo, speaking: s.speaking.has(m.id) };
  }
  msg(m) { return { id: m.id, author: { id: m.author.id, name: m.member?.displayName || m.author.username, avatar: m.author.displayAvatarURL({ size: 64 }), bot: m.author.bot }, ch: m.channelId, content: m.content, ping: m.mentions.users.has(this.client.user.id) || m.mentions.everyone, men: this.menMap(m), replyName: m.mentions.repliedUser ? (m.guild.members.cache.get(m.mentions.repliedUser.id)?.displayName || m.mentions.repliedUser.username) : null, replyTo: m.reference?.messageId || null, ts: m.createdTimestamp, files: [...m.attachments.values()].map((a) => ({ name: a.name, url: a.url })) }; }
  vchan(gid, cid) { const c = this.client?.guilds.cache.get(gid)?.channels.cache.get(cid); if (!c?.isVoiceBased()) throw new Error('Voice channel not found.'); return c; }
  menMap(m) { const u = {}, r = {}, c = {};
    for (const x of m.mentions.users.values()) u[x.id] = m.guild.members.cache.get(x.id)?.displayName || x.globalName || x.username;
    for (const x of m.mentions.roles.values()) r[x.id] = { n: x.name, c: x.hexColor === '#000000' ? null : x.hexColor };
    for (const id of (m.content.match(/<#(\d+)>/g) || []).map((s) => s.slice(2, -1))) c[id] = m.guild.channels.cache.get(id)?.name || 'unknown';
    return { u, r, c }; }
  chatMembers(gid) { const g = this.client?.guilds.cache.get(gid); if (!g) return [];
    return [...g.members.cache.values()].filter((x) => !x.user.bot || x.id === this.client.user.id).slice(0, 500).map((x) => ({ id: x.id, n: x.displayName, u: x.user.username, av: x.displayAvatarURL({ size: 32 }) })); }
  tchan(gid, cid) { const g = this.client?.guilds.cache.get(gid), c = g?.channels.cache.get(cid); const p = c && g.members.me && c.permissionsFor(g.members.me);
    if (!c?.isTextBased() || !p?.has(P.ViewChannel) || !p.has(P.ReadMessageHistory)) throw new Error('Cannot read that channel.'); return c; }
  textChannels(gid) { const g = this.client?.guilds.cache.get(gid), me = g?.members.me; if (!g || !me) return [];
    return [...g.channels.cache.values()].filter((c) => (c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement) && c.permissionsFor(me)?.has(P.ViewChannel))
      .sort((a, b) => (a.parent?.rawPosition ?? -1) - (b.parent?.rawPosition ?? -1) || a.rawPosition - b.rawPosition)
      .map((c) => ({ id: c.id, name: c.name, cat: c.parent?.name || '', send: c.permissionsFor(me).has(P.SendMessages) })); }
  async chatHistory(gid, ch) { const s = this.sessions.get(gid); if (!ch && !s?.channelId) return []; const c = ch ? this.tchan(gid, ch) : this.vchan(gid, s.channelId); const ms = await c.messages.fetch({ limit: 50 }); return [...ms.values()].reverse().map((m) => this.msg(m)); }
  async onPick(i) {
    if (!i.guild || !access.access(this, i).has('music')) return i.reply({ content: 'You do not have Music player access.', flags: MessageFlags.Ephemeral });
    const s = this.sess(i.guildId), v = this._yt?.get(i.user.id)?.[Number(i.values[0])];
    if (!v) return i.update({ content: 'Search expired. Run /vl music again.', components: [] });
    if (!s.channelId) return i.update({ content: 'Bot is not in a voice channel.', components: [] });
    const had = !!s.music; s.enqueue({ yt: v.id, label: v.title, dur: v.dur, add: true }); this.log(`${i.user.username} (Discord) played YouTube: ${v.title}`);
    return i.update({ content: `${had ? 'Added to queue' : 'Now playing'}: ${v.title}`, components: [] });
  }
  async sendFile(gid, ch, file, name, text) {
    const s = this.sessions.get(gid); if (!ch && !s?.channelId) throw new Error('Bot is not in a voice channel.');
    const c = ch ? this.tchan(gid, ch) : this.vchan(gid, s.channelId), p = c.permissionsFor(c.guild.members.me);
    if (!p?.has(P.SendMessages) || !p.has(P.AttachFiles)) throw new Error('The bot needs "Send Messages" and "Attach Files" in that channel.');
    await c.send({ content: text, files: [{ attachment: file, name }], allowedMentions: { parse: [] } });
  }
  async sendChat(gid, text, by, replyTo, ch) {
    const s = this.sessions.get(gid); if (!ch && !s?.channelId) throw new Error('Bot is not in a voice channel.');
    await (ch ? this.tchan(gid, ch) : this.vchan(gid, s.channelId)).send({ content: text, allowedMentions: { parse: ['users'], repliedUser: true }, reply: replyTo ? { messageReference: replyTo, failIfNotExists: false } : undefined });
    if (by) this.log(`${by} sent a chat message`);
  }
  async memberAction(gid, uid, action, value, by) {
    const m = await this.client.guilds.cache.get(gid).members.fetch(uid);
    if (action === 'mute') await m.voice.setMute(!!value);
    else if (action === 'deafen') await m.voice.setDeaf(!!value);
    else if (action === 'move') await m.voice.setChannel(this.vchan(gid, value).id);
    else if (action === 'kick') await m.voice.disconnect();
    else throw new Error('Unknown action.');
    this.log(`${by}: ${action} ${m.displayName}${action === 'mute' || action === 'deafen' ? (value ? ' on' : ' off') : ''}`);
  }
  async setNick(gid, nick, by) { await this.client.guilds.cache.get(gid).members.me.setNickname(nick || null); this.log(`${by} set nickname to "${nick || '(none)'}"`); this.emitRoom(gid); }

  // ---- voice ----
  async voiceJoin(s, cid) {
    if (this.standby) throw new Error(`This bot is in use on ${this.info().standby.by || 'another device'}. Take over here first.`);
    const ch = this.vchan(s.guildId, cid);
    if (!ch.permissionsFor(ch.guild.members.me).has([P.Connect, P.Speak])) throw new Error('Bot lacks Connect/Speak in that channel.');
    const conn = V.joinVoiceChannel({ channelId: cid, guildId: s.guildId, adapterCreator: ch.guild.voiceAdapterCreator, group: 'bot' + this.id, selfMute: s.selfMute, selfDeaf: s.selfDeaf });
    if (s.conn !== conn) {
      s.conn = conn;
      s.player = V.createAudioPlayer({ behaviors: { noSubscriber: V.NoSubscriberBehavior.Play, maxMissedFrames: 10 } });
      s.player.on(V.AudioPlayerStatus.Idle, () => s.mixer.endStream());
      s.player.on('error', (e) => { this.log(`Player: ${e.message}`); s.mixer.endStream(); });
      conn.on('error', (e) => this.log(`Voice connection error: ${e.message}`)); // unhandled, this crashed the whole server (Discord 522)
      conn.subscribe(s.player);
      const rx = conn.receiver;
      rx.speaking.on('start', (uid) => {
        if (rx.subscriptions.has(uid)) return;
        rx.subscribe(uid, { end: { behavior: V.EndBehaviorType.AfterSilence, duration: 1000 } })
          .on('data', (p) => s.onOpus(uid, p)).on('error', () => {});
      });
      rx.speaking.on('end', (uid) => s.setSpeaking(uid, false));
      conn.on(V.VoiceConnectionStatus.Disconnected, async () => {
        try { await Promise.race([V.entersState(conn, V.VoiceConnectionStatus.Signalling, 5e3), V.entersState(conn, V.VoiceConnectionStatus.Connecting, 5e3)]); }
        catch { if (s.conn === conn) { conn.destroy(); s.conn = null; s.reconnects++; this.log('Voice connection lost, reconnecting…'); this.rejoin(s, s.channelId, 0); } }
      });
    }
    await V.entersState(conn, V.VoiceConnectionStatus.Ready, 20e3).catch(() => { throw new Error('Voice connection timed out.'); });
  }
  // Startup rejoin: retry with backoff (network or Discord voice is often not ready right after boot).
  autoJoin(gid, cid, n) {
    const D = [5, 15, 30, 60, 120], s = this.sess(gid);
    audit.als.run({ source: 'system', actor: 'auto-rejoin' }, () => s.join(cid, 'Auto-rejoin after restart')).catch((e) => {
      if (s.conn && !s.channelId) { s.conn.destroy(); s.conn = null; }
      const last = n >= D.length - 1 || /not found/i.test(e.message);
      this.log(`Auto-rejoin failed: ${e.message}${last ? '' : ` Trying again in ${D[n]} s.`}`);
      if (!last) setTimeout(() => { if (this.status === 'online' && !this.standby && !this.stopping && !s.channelId && this.settings.voice?.[gid] === cid) this.autoJoin(gid, cid, n + 1); }, D[n] * 1000);
    });
  }
  rejoin(s, cid, n) {
    const D = [3, 10, 30, 60, 120];
    if (!cid || s.channelId !== cid || this.stopping || this.standby) return;
    if (n >= D.length) { s.rejoining = false; this.log('Could not reconnect to voice. Gave up.'); s.cleanup(); return; }
    s.rejoining = true; this.emitRoom(s.guildId);
    setTimeout(() => {
      if (s.channelId !== cid || s.conn || this.status !== 'online' || this.standby) return;
      audit.als.run({ source: 'system', actor: 'auto-rejoin' }, () => s.join(cid, 'Auto-rejoin')).then(() => { s.rejoining = false; this.emitRoom(s.guildId); })
        .catch((e) => { s.conn?.destroy(); s.conn = null; this.log(`Rejoin attempt ${n + 1} failed: ${e.message}`); this.rejoin(s, cid, n + 1); });
    }, D[n] * 1000);
  }
  saveVoice(gid, cid) {
    if (this.stopping || this.holdVoice) return;
    const v = { ...(this.settings.voice || {}) }; if (cid) v[gid] = cid; else delete v[gid];
    if (JSON.stringify(v) === JSON.stringify(this.settings.voice || {})) return;
    this.settings = { ...this.settings, voice: v }; q('UPDATE bots SET settings=? WHERE id=?').run(JSON.stringify(this.settings), this.id);
  }
  health() {
    return { gateway: this.client?.ws.ping ?? null, sessions: [...this.sessions.values()].filter((s) => s.channelId).map((s) => ({ where: s.where(), ping: s.conn?.ping?.udp ?? s.conn?.ping?.ws ?? null, reconnects: s.reconnects, rejoining: !!s.rejoining, listeners: this.hub.listeners(this.id, s.guildId), since: s.since })) };
  }
  voiceLeave(s) { const c = s.conn; s.conn = null; c?.destroy(); }
  voiceSelf(s) { s.conn?.rejoin({ channelId: s.channelId, selfMute: s.selfMute, selfDeaf: s.selfDeaf }); if (s.selfDeaf) s.speaking.clear(); }
  voicePlay(s, stream) { s.player?.play(V.createAudioResource(stream, { inputType: V.StreamType.Opus, silencePaddingFrames: 3 })); if (s.selfMute) s.player?.pause(); }
  async discordSounds(gid) {
    const { Routes } = require('discord.js'), g = this.client?.guilds.cache.get(gid); if (!g) throw new Error('Server not found.');
    this._defSounds = this._defSounds || await this.client.rest.get(Routes.soundboardDefaultSounds()).catch(() => []);
    const own = await this.client.rest.get(Routes.guildSoundboardSounds(gid)).then((r) => r.items || r).catch(() => []);
    const s = this.sessions.get(gid), ch = s?.channelId && g.channels.cache.get(s.channelId), me = g.members.me;
    const perm = ch && me ? ch.permissionsFor(me) : null, why = !s?.channelId ? 'Bot is not in a voice channel.' : !perm?.has(P.UseSoundboard) ? 'Bot lacks the "Use Soundboard" permission.' : s.selfDeaf || s.selfMute || me?.voice?.serverMute || me?.voice?.serverDeaf ? 'Bot is muted or deafened.' : null;
    const map = (x, src) => ({ id: x.sound_id, name: x.name, emoji: x.emoji_name || '', emojiId: x.emoji_id || null, vol: x.volume, src, locked: x.available === false ? 'Locked: this server lost the boosts needed for this sound.' : null });
    return { blocked: why, tier: g.premiumTier, slots: [8, 24, 36, 48][g.premiumTier] || 8, guild: own.map((x) => map(x, gid)), defaults: this._defSounds.map((x) => map(x, null)) };
  }
  async playDiscordSound(gid, id, src) {
    const { Routes } = require('discord.js'), s = this.sessions.get(gid); if (!s?.channelId) throw new Error('Bot is not in a voice channel.');
    await this.client.rest.post(Routes.sendSoundboardSound(s.channelId), { body: { sound_id: String(id), ...(src ? { source_guild_id: String(src) } : {}) } }).catch((e) => { throw new Error(/50013|Missing Permissions/i.test(e.message) ? 'Bot lacks the "Use Soundboard" permission here.' : e.message); });
  }

  onVoice(o, n) {
    const gid = n.guild.id, s = this.sessions.get(gid), me = this.client.user.id;
    if (n.id === me && s?.channelId) {
      if (!n.channelId) { if (s.conn) { this.log('Bot was disconnected from voice'); this.voiceLeave(s); } s.cleanup(); return; }
      if (n.channelId !== s.channelId && s.conn?.joinConfig.channelId !== n.channelId) { s.channelId = n.channelId; this.log(`Bot was moved to ${s.where()}`); this.emitGuilds(); }
    }
    if (s?.follow && n.id === s.follow && o.channelId !== n.channelId) {
      if (n.channelId) s.join(n.channelId, 'Follow').catch((e) => this.log(`Follow failed: ${e.message}`));
      else if (s.channelId) s.leave('Follow (user left)');
    }
    if (s?.channelId && (o.channelId === s.channelId || n.channelId === s.channelId) && n.id !== me && o.channelId !== n.channelId)
{ const j = n.channelId === s.channelId; if (j && !n.member?.user.bot) require('./boards').playEntrance(s, n.id); this.log(`${n.member?.displayName || 'Someone'} ${j ? 'joined' : 'left'} the room`); this.emitEvent(j ? 'member.join' : 'member.leave', { guildId: gid, channelId: s.channelId, userId: n.id, name: n.member?.displayName }); }
    this.emitRoom(gid);
  }
  emitRoom(gid) {
    clearTimeout(this._t.get(gid));
    this._t.set(gid, setTimeout(() => { if (this.hub.hasGuildViewers(this.id, gid)) this.hub.toGuild(this.id, gid, { t: 'room', room: this.room(gid) }); }, 80));
  }
  emitGuilds() { this.hub.toBot(this.id, { t: 'guilds', list: this.guilds() }); }

  // ---- slash commands ----
  async onAutocomplete(i) { // /vl sound name: custom sounds matching what was typed
    if (!i.guild || !access.access(this, i).has('sounds')) return i.respond([]);
    const t = String(i.options.getFocused() || '').trim().slice(0, 40).replace(/[%_\\]/g, '\\$&');
    return i.respond(q("SELECT id,name FROM sounds WHERE bot_id=? AND name LIKE ? ESCAPE '\\' ORDER BY name COLLATE NOCASE LIMIT 25").all(this.id, `%${t}%`).map((r) => ({ name: r.name.slice(0, 100), value: 'c' + r.id })));
  }
  statusText(s) {
    const pc = (v) => Math.round((v ?? 1) * 100) + '%', m = s.musicState(), ch = s.channelId && this.client?.channels.cache.get(s.channelId);
    return [ch ? `In **${ch.name}**${s.selfMute ? ' · muted' : ''}${s.selfDeaf ? ' · deafened' : ''}` : 'Not in a voice channel.',
      s.follow ? `Following <@${s.follow}>` : null, s.playing ? `Playing: ${s.playing.label}` : null,
      m ? `Music: ${m.paused ? 'paused' : 'playing'} **${m.label}** (${m.queue.length} up next)` : 'Music: nothing playing',
      `Volume: master ${pc(s.mixer?.masterVol)} · TTS ${pc(s.mixer?.ttsVol)} · sounds ${pc(s.mixer?.sfxVol)} · music ${pc(s.mixer?.musicVol)}`].filter(Boolean).join('\n');
  }
  helpText(a) {
    const L = [['commands', '**/vl** join · move · leave · mute · deafen · follow · tts · replay · stop · clip · volume · nick · status'],
      ['music', '**/music** play · pause · resume · next · previous · stop · nowplaying · queue · shuffle · repeat · volume · seek · remove · clear (also /vl music · skip · pause)'],
      ['sounds', '**/vl sound** <name> plays one custom sound; **/vl sounds** opens your soundboard'], ['discord', '**/vl sounds** → Discord sounds tab'],
      ['admin', '**/vl** allow · deny · perms · soundpanel (managers)']].filter(([k]) => a.has(k)).map(([, t]) => t);
    return (L.length ? L.join('\n') : 'You have no VoiceLink access here yet. Ask a server manager (`/vl allow`).') + '\n**/vl recordme** and **/vl help** are open to everyone.';
  }
  allowed(i) {
    const a = access.access(this, i); return a.has('admin') ? 'admin' : a.has('commands') ? 'user' : null;
  }
  async onCommand(i) {
    const eph = (content) => i.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    if (!i.guild) return eph('Use this in a server.');
    const lvl = this.allowed(i), sub = i.options.getSubcommand();
    if (sub === 'recordme') { const on = i.options.getBoolean('allow'); require('./clips').optOut(this.sess(i.guildId), i.user.id, !on, true, i.user.username); return eph(on ? 'Your voice can be recorded.' : 'Your voice will not be recorded from now on. Clips already saved are not changed.'); } // open to everyone
    if (sub === 'sounds') return panel.open(this, i); // has its own permissions
    if (sub === 'help') return eph(this.helpText(access.access(this, i)));
    if (sub === 'sound') { // custom sound by name: same checks as the sound panel (Custom sounds access, same voice channel)
      const v = i.options.getString('name'), row = (/^c\d+$/.test(v) && q('SELECT id,name FROM sounds WHERE id=? AND bot_id=?').get(Number(v.slice(1)), this.id)) || q('SELECT id,name FROM sounds WHERE bot_id=? AND name=? COLLATE NOCASE').get(this.id, v.trim());
      if (!row) return eph('No custom sound with that name. Start typing to pick one.');
      await panel.play(this, i, access.access(this, i), 'c' + row.id); return eph(`Playing ${row.name}.`);
    }
    if (['music', 'skip', 'pause'].includes(sub)) { if (!access.access(this, i).has('music')) return eph('You do not have Music player access.'); } // music has its own permission
    else if (!lvl) return eph('You are not allowed to use this bot.');
    const s = this.sess(i.guildId), by = `${i.user.username} (Discord)`;
    this.emitEvent('command', { guildId: i.guildId, userId: i.user.id, user: i.user.username, command: sub });
    if (['allow', 'deny', 'perms', 'soundpanel'].includes(sub) && lvl !== 'admin') return eph('Only the bot owner or server managers can do this.');
    switch (sub) {
      case 'join': case 'move': {
        const ch = i.options.getChannel('channel') || i.member.voice?.channel;
        if (!ch) return eph('Pick a channel or join one first.');
        await i.deferReply({ flags: MessageFlags.Ephemeral }); await s.join(ch.id, by); return i.editReply(`Joined ${ch.name}.`);
      }
      case 'leave': if (!s.channelId) return eph('Not in a voice channel.'); s.leave(by); return eph('Disconnected.');
      case 'mute': s.setSelf({ mute: !s.selfMute }, by); return eph(s.selfMute ? 'Muted.' : 'Unmuted.');
      case 'deafen': s.setSelf({ deaf: !s.selfDeaf }, by); return eph(s.selfDeaf ? 'Deafened.' : 'Undeafened.');
      case 'tts': { if (!s.channelId) return eph('Bot is not in a voice channel.'); const text = i.options.getString('text'); s.enqueue({ text, lang: i.options.getString('lang') || 'auto', label: text.slice(0, 60) }); this.log(`${by} queued TTS`); return eph('Queued.'); }
      case 'stop': s.stopAudio(by, true); return eph('Stopped everything.');
      case 'clip': {
        if (!s.channelId) return eph('Bot is not in a voice channel.'); await i.deferReply();
        let f; try { f = await require('./clips').command(s, i.options.getInteger('seconds') || 30, by); await i.editReply({ content: 'Clip saved.', files: [{ attachment: f.file, name: f.name }] }); }
        catch (e) { await i.editReply(/clip mode/.test(e.message) ? 'Clip mode is off. Turn it on in the Clips tab of the web panel first.' : `Could not post the clip: ${e.message}`); } finally { if (f) require('fs').rmSync(f.file, { force: true }); } return;
      }
      case 'skip': if (!s.music) return eph('No music playing.'); s.musicCtl({ do: 'next' }); return eph('Skipped.');
      case 'pause': if (!s.music) return eph('No music playing.'); s.musicCtl({ do: 'pause' }); return eph(s.musicPaused ? 'Paused.' : 'Resumed.');
      case 'music': {
        if (!s.channelId) return eph('Bot is not in a voice channel.');
        await i.deferReply({ flags: MessageFlags.Ephemeral });
        const qq = i.options.getString('query');
        if (require('./spotify').isLink(qq)) { const r = await s.addSpotify(qq, true); this.log(`${by} played Spotify: ${r.name}`); return i.editReply(`Spotify: ${r.name} — ${r.count} song${r.count > 1 ? 's' : ''} ${s.musicQ?.length ? 'added' : 'playing'}.`); }
        const pl = qq.match(/[?&]list=([\w-]{12,64})/); if (pl) { const r = await s.addYTPlaylist(pl[1], true); this.log(`${by} played YouTube playlist: ${r.name}`); return i.editReply(`Playlist: ${r.name} — ${r.count} songs added.`); }
        const yl = qq.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/))([\w-]{11})/); if (yl) { s.enqueue({ yt: yl[1], label: 'YouTube video', add: true }); return i.editReply('Added the YouTube link.'); }
        const r = await require('./music').search(qq); if (!r.length) return i.editReply('No results.');
        this._yt = this._yt || new Map(); this._yt.delete(i.user.id); this._yt.set(i.user.id, r); if (this._yt.size > 100) this._yt.delete(this._yt.keys().next().value);
        const mm = (d) => d ? ` · ${Math.floor(d / 60)}:${String(Math.floor(d % 60)).padStart(2, '0')}` : '';
        const menu = new StringSelectMenuBuilder().setCustomId('vlyt').setPlaceholder('Pick a song').addOptions(r.map((v, n) => ({ label: v.title.slice(0, 100) || 'Untitled', description: (v.channel + mm(v.dur)).slice(0, 100) || undefined, value: String(n) })));
        return i.editReply({ content: s.music ? 'Pick a song to add to the queue:' : 'Pick a song to play:', components: [new ActionRowBuilder().addComponents(menu)] });
      }
      case 'replay': { if (!s.channelId) return eph('Bot is not in a voice channel.'); const n = (i.options.getInteger('n') || 1) - 1; if (!s.history[n]) return eph(s.history.length ? `Only ${s.history.length} recent items.` : 'Nothing played yet.'); const h = s.replay(n); this.log(`${by} replayed ${h.label}`); return eph(`Replaying: ${h.label}`); }
      case 'follow': { const u = i.options.getUser('user'); s.follow = u?.id || null; this.emitRoom(i.guildId); this.log(`${by} ${u ? 'set follow to ' + u.username : 'stopped follow'}`);
        if (u) { const vc = (await i.guild.members.fetch(u.id).catch(() => null))?.voice?.channelId; if (vc && vc !== s.channelId) await s.join(vc, 'Follow').catch(() => {}); }
        return eph(u ? `Following ${u.username}.` : 'Follow off.'); }
      case 'allow': case 'deny': {
        const u = i.options.getUser('target'), one = i.options.getString('access'), list = one ? [one] : sub === 'allow' ? ['commands'] : access.ACCESS;
        await i.deferReply({ flags: MessageFlags.Ephemeral });
        if (sub === 'allow') await access.grant(this, i.guildId, u.id, list, by); else access.revoke(this, i.guildId, u.id, list, by);
        return i.editReply({ content: `${sub === 'allow' ? 'Allowed' : 'Removed'} <@${u.id}>: ${list.map((a) => access.LABEL[a]).join(', ')}.`, allowedMentions: { parse: [] } });
      }
      case 'soundpanel': return panel.post(i);
      case 'volume': { const k = i.options.getString('kind'), p = i.options.getInteger('percent'), key = { master: 'masterVol', tts: 'ttsVol', sfx: 'sfxVol' }[k];
        s.mixer[key] = p / 100; s.emitQueue(); this.log(`${by} set ${{ master: 'master', tts: 'TTS', sfx: 'sound' }[k]} volume to ${p}%`); return eph(`${{ master: 'Master', tts: 'TTS', sfx: 'Sound' }[k]} volume ${p}%.`); }
      case 'nick': { const n = (i.options.getString('name') || '').trim(); await this.setNick(i.guildId, n, by); return eph(n ? `Nickname set to ${n}.` : 'Nickname reset.'); }
      case 'status': return eph(this.statusText(s));
      case 'perms': return eph(access.list(this, i.guildId).map((g) => `**${access.LABEL[g.key]}**: ${g.users.map((u) => `<@${u.id}>`).join(', ') || 'nobody'}`).join('\n').slice(0, 1900) + '\nThe bot owner and server managers always have access.');
    }
  }
  // Access tab
  permList(gid) { return access.list(this, gid); }
  permGrant(gid, uid, list, by) { return access.grant(this, gid, uid, list, by); }
  permRevoke(gid, uid, list, by) { return access.revoke(this, gid, uid, list, by); }
  memberSearch(gid, text) { return access.search(this, gid, text); }
}
module.exports = { Bot };
