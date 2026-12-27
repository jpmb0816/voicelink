'use strict';
// DEMO=1 only: fake Discord data for UI testing/screenshots.
const { Bot } = require('./bot');
const av = (n) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="hsl(${n * 47 % 360} 55% 45%)"/><text x="32" y="41" font-size="26" font-family="sans-serif" fill="#fff" text-anchor="middle">${'ABCDEFGHJKLMNP'[n % 14]}</text></svg>`)}`;
const people = ['Migs', 'Bea', 'Jao', 'Kat', 'Paolo', 'Rina', 'Enzo', 'Trish'].map((name, i) => ({ id: '10000000000000000' + i, name, avatar: av(i + 1), bot: false }));
const G = [
  { id: '901', name: 'Barkada HQ', channels: [['c1', 'Lobby', 'Voice'], ['c2', 'Gaming', 'Voice'], ['c3', 'Chill Kwentuhan', 'Voice'], ['c4', 'Stage Night', 'Events', true], ['c5', 'Staff Only', 'Private', false, false]] },
  { id: '902', name: 'Dev Squad PH', channels: [['d1', 'Standup', 'Work'], ['d2', 'Pairing', 'Work']] },
];
class DemoBot extends Bot {
  start() {
    this.where2 = { c2: [0, 1, 2, 3, 4], c3: [5, 6], d1: [7] };
    this.flags = { 1: { sm: true }, 3: { st: true, cam: true }, 4: { mm: true }, 6: { sd: true, sm: true } };
    this.chat = [['Bea', 'Tara laro tayo mamaya?'], ['Jao', 'G! Sino pa sasama?'], ['Migs', 'I\'ll join after dinner, around 9pm'], ['Kat', 'Bot, pa-play naman ng intro sound haha']]
      .map(([n, c], i) => ({ id: 'm' + i, author: people.find((p) => p.name === n), content: c, ts: Date.now() - (5 - i) * 6e4, files: [] }));
    this.owners = new Set();
    this.setStatus('online');
    this.timer = setInterval(() => { for (const s of this.sessions.values()) if (s.channelId) { const ids = this.where2[s.channelId] || []; const id = people[ids[Math.random() * ids.length | 0]]?.id; if (id) { s.setSpeaking(id, true); setTimeout(() => s.setSpeaking(id, false), 900); } } }, 1500);
  }
  stop(silent) { clearInterval(this.timer); for (const s of this.sessions.values()) s.destroy(); this.sessions.clear(); if (!silent) this.setStatus('offline'); }
  info() { return { id: this.id, name: this.name, status: this.status, error: null, warn: null, tag: 'BarkadaBot#0420', settings: this.settings, avatar: av(9) }; }
  memberName(gid, uid) { return people.find((p) => p.id === uid)?.name || 'Unknown'; }
  humansIn(gid, cid) { return (this.where2[cid] || []).length; }
  health() { return { gateway: 42 + (Math.random() * 8 | 0), sessions: [...this.sessions.values()].filter((s) => s.channelId).map((s) => ({ where: s.where(), ping: 18 + (Math.random() * 6 | 0), reconnects: s.reconnects, rejoining: false, listeners: this.hub.listeners(this.id, s.guildId), since: s.since })) }; }
  hasGuild(gid) { return G.some((g) => g.id === gid); }
  guilds() { return G.map((g) => { const s = this.sessions.get(g.id), ch = g.channels.find((c) => c[0] === s?.channelId); return { id: g.id, name: g.name, icon: null, channelId: s?.channelId || null, channelName: ch?.[1] || null, lock: s?.lock?.username || null }; }); }
  where(gid, cid) { const g = G.find((x) => x.id === gid); return `${g?.name} / ${g?.channels.find((c) => c[0] === cid)?.[1] || 'room'}`; }
  room(gid) {
    const g = G.find((x) => x.id === gid), s = this.sess(gid);
    const channels = g.channels.map(([id, name, cat, stage, can = true]) => {
      const members = (this.where2[id] || []).map((i) => ({ ...people[i], idx: s.idx(people[i].id), sm: false, sd: false, mm: false, md: false, st: false, cam: false, ...this.flags[i], speaking: s.speaking.has(people[i].id) }));
      if (s.channelId === id) members.push({ id: 'bot', idx: 0, name: this.name, avatar: av(9), bot: true, me: true, sm: s.selfMute, sd: s.selfDeaf, mm: false, md: false, st: false, cam: false, speaking: s.talker != null });
      return { id, name, cat, stage: !!stage, can, limit: 0, members };
    });
    return { guild: { id: g.id, name: g.name }, ...s.state(), channels, perms: { mute: true, deafen: true, move: true, nick: true }, nick: '', meId: 'bot' };
  }
  vchan(gid, cid) { if (!G.find((g) => g.id === gid)?.channels.some((c) => c[0] === cid && c[4] !== false)) throw new Error('Voice channel not found.'); }
  async voiceJoin(s, cid) { this.vchan(s.guildId, cid); }
  voiceLeave() {}
  voiceSelf() {}
  voicePlay(s, stream) { const t = setInterval(() => { if (stream.destroyed) return clearInterval(t); if (stream.read() === null && !s.mixer.has()) { clearInterval(t); s.mixer.endStream(); } }, 20); }
  async discordSounds(gid) {
    if (!this.hasGuild(gid)) throw new Error('Server not found.');
    return { blocked: 'Discord sounds require a live bot.', tier: 0, slots: 8, guild: [], defaults: [] };
  }
  chatMembers() { return people; }
  textChannels() { return [{ id: '10001', name: 'general', send: true }]; }
  messages(gid, ch) {
    this.chats ||= new Map();
    const key = gid + '/' + ch;
    if (!this.chats.has(key)) this.chats.set(key, this.chat.map((m) => ({ ...m, ch })));
    return this.chats.get(key);
  }
  async chatHistory(gid, ch) {
    ch ||= this.sessions.get(gid)?.channelId;
    return ch ? this.messages(gid, ch) : [];
  }
  async sendChat(gid, text, by, replyTo, ch) {
    ch ||= this.sessions.get(gid)?.channelId;
    if (!ch) throw new Error('Join a voice channel first.');
    const m = { id: 'm' + Date.now(), ch, replyTo, author: { id: 'bot', name: this.name, avatar: av(9), bot: true }, content: text, ts: Date.now(), files: [] };
    const messages = this.messages(gid, ch);
    messages.push(m);
    if (messages.length > 50) messages.shift();
    this.hub.toChatWatchers(this, gid, ch, () => ({ t: 'chat', m }));
    if (by) this.log(by + ' sent a chat message');
  }
  async memberAction(gid, uid, action, value, by) { const i = people.findIndex((p) => p.id === uid); if (i < 0) throw new Error('Member not found.'); this.flags[i] = this.flags[i] || {}; if (action === 'mute') this.flags[i].mm = !!value; else if (action === 'deafen') this.flags[i].md = !!value; else if (action === 'kick' || action === 'move') { for (const k in this.where2) this.where2[k] = this.where2[k].filter((x) => x !== i); if (action === 'move') (this.where2[value] = this.where2[value] || []).push(i); } this.log(`${by}: ${action} ${people[i].name}`); this.emitRoom(gid); }
  async setNick(gid, nick, by) { this.log(`${by} set nickname to "${nick || '(none)'}"`); }
  permList(gid) { const { ACCESS } = require('./access'); this._acc ||= { commands: [0], music: [0], sounds: [0, 1], discord: [], upload: [] }; return ACCESS.map((key) => ({ key, users: this._acc[key].map((i) => ({ id: people[i].id, name: people[i].name, username: people[i].name.toLowerCase(), avatar: people[i].avatar })) })); }
  async permGrant(gid, uid, list) { this.permList(gid); const i = people.findIndex((p) => p.id === uid); if (i < 0) throw new Error('That person is not in this server.'); for (const k of list) if (!this._acc[k].includes(i)) this._acc[k].push(i); }
  async permRevoke(gid, uid, list) { this.permList(gid); for (const k of list) this._acc[k] = this._acc[k].filter((i) => people[i].id !== uid); }
  async memberSearch(gid, t) { return people.filter((p) => p.name.toLowerCase().includes(t.toLowerCase())).map((p) => ({ id: p.id, name: p.name, username: p.name.toLowerCase(), avatar: p.avatar })); }
}
module.exports = { DemoBot };
