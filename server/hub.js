'use strict';
const crypto = require('crypto');
const path = require('path');
const { WebSocketServer } = require('ws');
const { readSession } = require('./auth');
const { q, DATA, RIGHTS, PRESETS } = require('./db');
const { FRAME } = require('./mixer');
const audit = require('./audit');
const jobs = require('./speech-jobs');

// Same-origin check for writes and WebSockets. Behind a local proxy (TRUST_PROXY set: Tailscale Serve / Funnel,
// Cloudflare Tunnel, Caddy...) the public address may come only in X-Forwarded-Host, so that one counts too.
function sameOrigin(req) {
  let o; try { o = new URL(req.headers.origin).host; } catch { return false; }
  if (o === req.headers.host) return true;
  const local = /^(::ffff:)?127\.|^::1$/.test(req.socket?.remoteAddress || '');
  return !!(process.env.TRUST_PROXY && local && o === String(req.headers['x-forwarded-host'] || '').split(',')[0].trim());
}

class Hub {
  constructor() {
    this.clients = new Set(); this.bots = new Map();
    jobs.events.on('change', session => {
      for (const c of this.clients) if (!session || c.sess === session) {
        this.send(c, { t: 'speechProgress', status: jobs.status(c.sess) });
      }
    });
  }

  access(acct, botId) {
    const b = this.bots.get(botId); if (!b) return null;
    if (acct.role === 'admin' || b.ownerId === acct.id) return 'owner';
    return q('SELECT role FROM shares WHERE bot_id=? AND account_id=?').get(botId, acct.id)?.role || null;
  }
  rights(acct, botId) {
    const b = this.bots.get(botId); if (!b) return new Set();
    if (acct.role === 'admin' || b.ownerId === acct.id) return new Set(RIGHTS);
    const r = q('SELECT role,perms FROM shares WHERE bot_id=? AND account_id=?').get(botId, acct.id);
    return new Set(r ? (r.perms ? r.perms.split(',') : PRESETS[r.role] || []) : []);
  }
  accountOnline(id) { for (const c of this.clients) if (c.acct.id === id) return true; return false; }
  send(c, m) { if (c.ws.readyState === 1) c.ws.send(JSON.stringify(m)); }
  toBot(botId, m) { const s = JSON.stringify(m); for (const c of this.clients) if (c.botId === botId && c.ws.readyState === 1) c.ws.send(s); }
  toChatWatchers(b, gid, ch, mk) { let s; const voice = b.sessions.get(gid)?.channelId;
    for (const c of this.clients) if (c.botId === b.id && c.guildId === gid && c.chatOn && (c.chatCh || voice) === ch && c.ws.readyState === 1) c.ws.send(s = s || JSON.stringify(mk())); }
  used(bot, gid, kind, ref, name, extra) { try { q(`INSERT INTO sound_uses(bot_id,guild_id,kind,ref,name,extra,n,last) VALUES(?,?,?,?,?,?,1,?)
    ON CONFLICT(bot_id,guild_id,kind,ref) DO UPDATE SET n=n+1,last=excluded.last,name=excluded.name,extra=excluded.extra`).run(bot, gid, kind, ref, name, JSON.stringify(extra || {}), Date.now()); } catch (e) { console.error('sound_uses', e.message); } }
  toGuild(botId, gid, m) { const s = JSON.stringify(m); for (const c of this.clients) if (c.botId === botId && c.guildId === gid && c.ws.readyState === 1) c.ws.send(s); }
  listeners(botId, gid) { let n = 0; for (const c of this.clients) if (c.listening && c.botId === botId && c.guildId === gid) n++; return n; }
  hasGuildViewers(botId, gid) { for (const c of this.clients) if (c.botId === botId && c.guildId === gid) return true; return false; }
  listening(botId, gid) { for (const c of this.clients) if (c.listening && c.botId === botId && c.guildId === gid) return true; return false; }
  audio(botId, gid, buf) { for (const c of this.clients) if (c.listening && c.botId === botId && c.guildId === gid && c.ws.readyState === 1 && c.ws.bufferedAmount < 256e3) c.ws.send(buf); }
  presence(botId) {
    const viewers = [...this.clients].filter((c) => c.botId === botId).map((c) => ({ cid: c.id, user: c.acct.username, device: c.device, guildId: c.guildId, listening: c.listening, talking: this.bots.get(botId)?.sessions.get(c.guildId)?.talker === c.id }));
    this.toBot(botId, { t: 'presence', viewers });
  }
  refreshRights(botId, accountId) { for (const c of this.clients) if (c.botId === botId && c.acct.id === accountId) { c.rights = this.rights(c.acct, botId); if (!c.rights.has('listen')) c.listening = false; this.send(c, { t: 'rights', rights: [...c.rights] }); } }
  kickSessions(hashes) { const set = new Set(hashes); for (const c of this.clients) if (set.has(c.sess)) c.ws.close(4001, 'signed out'); }
  kickAccount(accountId, botId) { for (const c of this.clients) if (c.acct.id === accountId && (!botId || c.botId === botId)) { if (botId) { this.leaveView(c); this.send(c, { t: 'revoked' }); } else c.ws.close(4001, 'signed out'); } }

  attach(server) {
    const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });
    wss.on('connection', (ws, req) => {
      if (!sameOrigin(req)) return ws.close(4003, 'bad origin');
      const acct = readSession(req); if (!acct) return ws.close(4001, 'unauthorized');
      const peer = req.socket.remoteAddress || ''; // only a local proxy (Tailscale Serve) may name the client
      const ip = (process.env.TRUST_PROXY && /^(::ffff:)?127\.|^::1$/.test(peer) && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || peer;
      const c = { sess: acct.hash, ip, id: crypto.randomBytes(6).toString('hex'), ws, acct, device: acct.device, botId: null, guildId: null, listening: false, role: null, alive: true };
      this.clients.add(c);
      this.send(c, { t: 'speechProgress', status: jobs.status(c.sess) });
      this.send(c, { t: 'hello', cid: c.id, me: { id: acct.id, username: acct.username, role: acct.role } });
      ws.on('pong', () => { c.alive = true; });
      ws.on('message', (data, bin) => {
        if (bin) return this.onBinary(c, data);
        let m; try { m = JSON.parse(data); } catch { return; }
        audit.als.run({ source: 'web', accountId: c.acct.id, actor: c.acct.username, device: c.device, ip: c.ip, action: String(m.a || m.t || '').slice(0, 30) }, () => jobs.context.run({ session: c.sess }, () => this.onMessage(c, m))).then((r) => m.rid && this.send(c, { t: 'res', rid: m.rid, ok: true, data: r }))
          .catch((e) => m.rid && this.send(c, { t: 'res', rid: m.rid, ok: false, err: e.message || 'Error' }));
      });
      ws.on('close', () => { this.leaveView(c); this.clients.delete(c); });
    });
    setInterval(() => { for (const c of this.clients) { if (!c.alive) { c.ws.terminate(); continue; } c.alive = false; c.ws.ping(); } }, 25e3).unref();
  }
  leaveView(c) {
    const b = this.bots.get(c.botId);
    if (b) {
      const s = b.sessions.get(c.guildId);
      if (s?.talker === c.id) { s.talker = null; b.emitRoom(c.guildId); }
      // release lock if account no longer views this bot+server
      if (s && ![...this.clients].some((x) => x !== c && x.acct.id === c.acct.id && x.botId === b.id && x.guildId === s.guildId)) s.release(c.acct.id);
      c.botId = null; c.guildId = null; c.listening = false;
      this.presence(b.id);
    }
  }
  onBinary(c, data) {
    if (data[0] !== 2 || data.length !== 1 + FRAME * 2 || !c.botId || !c.rights?.has('talk')) return;
    const s = this.bots.get(c.botId)?.sessions.get(c.guildId); if (!s) return;
    const ab = data.buffer.slice(data.byteOffset + 1, data.byteOffset + data.length);
    s.pushMic(c, new Int16Array(ab));
  }

  async onMessage(c, m) {
    // re-validate account each action (disabled accounts lose access)
    const acc = q('SELECT status, role FROM accounts WHERE id=?').get(c.acct.id);
    if (!acc || acc.status !== 'active') { c.ws.close(4001, 'disabled'); throw new Error('Account disabled.'); }
    c.acct.role = acc.role;
    if (m.t === 'cancelSpeech') return jobs.cancel(c.sess, m.id);
    if (m.t === 'view') {
      const botId = Number(m.bot); this.leaveView(c);
      const role = this.access(c.acct, botId); if (!role) throw new Error('No access to this bot.');
      const b = this.bots.get(botId);
      c.botId = botId; c.role = role; c.rights = this.rights(c.acct, botId); c.guildId = b.hasGuild(m.guild) ? m.guild : null;
      this.presence(botId);
      return { role, rights: [...c.rights], info: b.info(), guilds: b.guilds(), room: c.guildId ? b.room(c.guildId) : null, logs: b.logs.slice(-80), perms: c.guildId ? b.permList(c.guildId) : [] };
    }
    if (m.t === 'unview') { this.leaveView(c); return; }
    const b = this.bots.get(c.botId); if (!b) throw new Error('Open a bot first.');
    c.role = this.access(c.acct, b.id); if (!c.role) { this.leaveView(c); throw new Error('Access removed.'); }
    c.rights = this.rights(c.acct, b.id);
    const need = (r) => { if (!c.rights.has(r)) throw new Error(`You don't have the "${r}" permission for this bot.`); };
    if (m.t === 'listen') { if (m.on) need('listen'); c.listening = !!m.on; this.presence(b.id); return; }
    if (b.status !== 'online') throw new Error('Bot is offline.');
    const gid = c.guildId; if (!gid) throw new Error('Select a server first.');
    const s = b.sess(gid), by = c.acct.username;
    const ctl = (force) => { const e = s.claim(c, force); if (e) throw new Error(e); };
    const str = (v, max) => String(v ?? '').slice(0, max);
    switch (m.a) {
      case 'chatHistory': { need('chat'); const ch = /^\d{5,25}$/.test(m.ch) ? m.ch : null; c.chatOn = true; c.chatCh = ch; return b.chatHistory(gid, ch); }
      case 'chatMembers': need('chat'); return b.chatMembers(gid);
      case 'chatClose': c.chatOn = false; return;
      case 'chatChannels': need('chat'); return b.textChannels(gid);
      case 'chat': { need('chat'); const t = str(m.text, 2000).trim(); if (!t) throw new Error('Empty message.'); return b.sendChat(gid, t, by, /^\d{5,25}$/.test(m.reply) ? m.reply : null, /^\d{5,25}$/.test(m.ch) ? m.ch : null); }
      case 'takeover': ctl(true); return;
      case 'release': s.release(c.acct.id); return;
      case 'join': need('move'); ctl(m.force); await s.join(str(m.channel, 25), by); this.presence(b.id); return;
      case 'leave': need('move'); ctl(); s.leave(by); return;
      case 'self': need('self'); ctl(); s.setSelf({ mute: m.mute, deaf: m.deaf }, by); return;
      case 'nick': need('self'); ctl(); return b.setNick(gid, str(m.nick, 32).trim(), by);
      case 'member': need('moderate'); ctl(); return b.memberAction(gid, str(m.user, 25), str(m.action, 10), m.action === 'move' ? str(m.value, 25) : !!m.value, by);
      case 'tts': { need('tts'); ctl(); if (!s.channelId) throw new Error('Join a voice channel first.'); const text = str(m.text, 500).trim(); if (!text) throw new Error('Type something.');
        s.enqueue({ text, engine: str(m.engine, 16) || 'edge', lang: str(m.lang, 10), voice: str(m.voice, 64), rate: m.rate, label: text.slice(0, 60) }); b.log(`${by} queued TTS`); return; }
      case 'replay': { ctl(); if (!s.channelId) throw new Error('Join a voice channel first.'); const h = s.history[Number(m.i)]; if (!h) throw new Error('That item is no longer in Recent.'); need(h.text ? 'tts' : 'sound'); s.replay(Number(m.i)); b.log(`${by} replayed ${h.label}`); return; }
      case 'forget': { // clear recent: one item, or all of a kind
        if (m.k === 'tts' || m.k === 'music') { need(m.k === 'tts' ? 'tts' : 'sound'); ctl(); s.forget(m.k, m.i == null ? null : Number(m.i), str(m.label, 500)); if (m.i == null) b.log(`${by} cleared recent ${m.k === 'tts' ? 'TTS' : 'music'}`); return; }
        if (m.k !== 'custom' && m.k !== 'discord') throw new Error('Bad list.');
        need('sound'); ctl(); // last=0 hides it from Recent; the play count stays for Most used
        if (m.id == null) { q('UPDATE sound_uses SET last=0 WHERE bot_id=? AND guild_id=? AND kind=?').run(b.id, gid, m.k); b.log(`${by} cleared recent ${m.k === 'custom' ? 'sounds' : 'Discord sounds'}`); }
        else q('UPDATE sound_uses SET last=0 WHERE bot_id=? AND guild_id=? AND kind=? AND ref=?').run(b.id, gid, m.k, str(m.id, 25));
        return; }
      case 'dsound': { need('sound'); ctl(); if (!/^\d{1,25}$/.test(String(m.id))) throw new Error('Bad sound.'); // count the play only after the rights check
        this.used(b.id, gid, 'discord', String(m.id), str(m.name, 40), { src: /^\d{5,25}$/.test(String(m.src)) ? String(m.src) : null, emoji: str(m.emoji, 8), emojiId: /^\d{5,25}$/.test(String(m.emojiId)) ? String(m.emojiId) : null });
        if (m.native === false) { // locked for Discord's soundboard: play the file through the bot like a custom sound
          if (!s.channelId) throw new Error('Join a voice channel first.');
          const file = await require('./boards').discordFile(String(m.id)); ctl(); if (!s.channelId) throw new Error('Join a voice channel first.');
          s.enqueue({ file, soundKey: 'ds:' + m.id, label: str(m.name, 40) || 'Discord sound', multi: !!m.multi }); b.log(`${by} played Discord sound ${str(m.name, 40)} (through the bot)`); return; }
        await b.playDiscordSound(gid, m.id, /^\d{5,25}$/.test(String(m.src)) ? m.src : null); /* real Discord soundboard: Discord plays it, no player controls */ b.log(`${by} played Discord sound ${str(m.name, 40)}`); return; }
      case 'savesound': { need('sound'); const h = m.text ? { text: str(m.text, 500).trim(), engine: str(m.engine, 16) || 'edge', lang: str(m.lang, 10), voice: str(m.voice, 64), rate: m.rate } : s.history[Number(m.i)]; if (!h || !h.text) throw new Error('Only TTS can be saved.');
        const boards = require('./boards'); boards.checkLimit(b.id);
        const { stream } = await require('./tts').synth(h.text, h); const parts = []; for await (const c of stream) parts.push(c);
        boards.addSound(b.id, (str(m.name, 32).trim() || h.text).slice(0, 32), Buffer.concat(parts), m.board); this.toBot(b.id, { t: 'sounds' }); b.log(`${by} saved TTS as sound`); return; }
      case 'music': { need('sound'); ctl(); s.musicCtl({ do: str(m.do, 10), v: m.v, i: m.i }); return; }
      case 'vol': { if (m.k !== 'master') need(m.k === 'tts' ? 'tts' : 'sound'); ctl(); const v = Math.max(0, Math.min(1.5, Number(m.v) || 0)); if (m.k === 'master') { if (!c.rights.has('sound')) need('tts'); s.mixer.masterVol = v; } else if (m.k === 'tts') s.mixer.ttsVol = v; else s.mixer.sfxVol = v; s.emitQueue(); return; }
      case 'fx': { if (!c.rights.has('sound')) need('tts'); ctl(); s.fxCtl({ do: str(m.do, 10), v: m.v }); return; }
      case 'stopmusic': { need('sound'); ctl(); s.stopMusic(); b.log(`${by} stopped music`); return; }
      case 'ytpl': { need('sound'); ctl(); if (!s.channelId) throw new Error('Join a voice channel first.'); const r = await s.addYTPlaylist(str(m.list, 64), !!m.add); b.log(`${by} played YouTube playlist: ${r.name} (${r.count})`); return r; }
      case 'spotify': { need('sound'); ctl(); if (!s.channelId) throw new Error('Join a voice channel first.'); const r = await s.addSpotify(str(m.url, 300), !!m.add); b.log(`${by} played Spotify: ${r.name} (${r.count})`); return r; }
      case 'yt': { need('sound'); ctl(); if (!s.channelId) throw new Error('Join a voice channel first.'); if (!/^[\w-]{11}$/.test(m.id)) throw new Error('Bad video.');
        s.enqueue({ yt: m.id, label: str(m.title, 80), dur: Math.max(0, Number(m.dur) || 0), add: !!m.add, ss: Math.max(0, Math.min(7200, Number(m.ss) || 0)) | 0 }); b.log(`${by} played YouTube: ${str(m.title, 80)}`); return; }
      case 'sound': { need('sound'); ctl(); if (!s.channelId) throw new Error('Join a voice channel first.');
        const r = q('SELECT name,file FROM sounds WHERE id=? AND bot_id=?').get(Number(m.id), b.id); if (!r) throw new Error('Sound not found.'); this.used(b.id, gid, 'custom', String(m.id), r.name);
        const item = { file: path.join(DATA, 'sounds', r.file), soundKey: String(Number(m.id)), label: r.name, multi: !!m.multi, sequential: !!m.sequential };
        s.enqueue(item); b.log(`${by} ${s.queue.includes(item) ? 'queued' : 'played'} ${r.name}`); return { id: item.id }; }
      case 'stopone': { need('sound'); ctl(); const x = s.stopOne(str(m.id, 12)); if (x) b.log(`${by} stopped ${x.label}`); return; }
      case 'skip': if (!c.rights.has('sound')) need('tts'); ctl(); s.skip(); return;
      case 'stop': if (!c.rights.has('sound')) need('tts'); ctl(); s.stopAudio(by); return;
      case 'follow': { need('follow'); ctl(); s.follow = m.user ? str(m.user, 25) : null; b.log(`${by} ${s.follow ? 'set follow' : 'stopped follow'}`); b.emitRoom(gid); return; }
      case 'permAdd': case 'permDel': {
        if (c.role !== 'owner') throw new Error('Only the bot owner can change access.');
        const list = (Array.isArray(m.access) ? m.access : []).map(String), targets = [...new Set((Array.isArray(m.targets) ? m.targets : [m.target]).map((t) => str(t, 25)))].slice(0, 50);
        if (!targets.length || !targets.every((t) => /^\d{15,22}$/.test(t))) throw new Error('Pick at least one person.');
        const fails = []; // one person failing (left the server) must not block the rest
        for (const t of targets) { try { await (m.a === 'permAdd' ? b.permGrant(gid, t, list, by) : b.permRevoke(gid, t, list, by)); } catch (e) { fails.push(e.message); } }
        if (fails.length === targets.length) throw new Error(fails[0]);
        return { list: b.permList(gid), failed: fails.length, error: fails[0] || null };
      }
      case 'memberSearch': if (c.role !== 'owner') throw new Error('Only the bot owner can change access.'); return b.memberSearch(gid, str(m.q, 40));
      case 'perms': return b.permList(gid);
      case 'audit': if (c.role !== 'owner') throw new Error('Only the bot owner can view the audit log.'); return audit.query({ botId: b.id, source: str(m.source, 10), text: str(m.q, 100).trim(), before: m.before });
      default: throw new Error('Unknown action.');
    }
  }
}
module.exports = { Hub, sameOrigin };
