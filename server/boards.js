'use strict';
// Custom soundboards: named boards per bot, sounds can sit on several boards, favorites are per account.
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const { db, q, DATA, getSetting, setSetting } = require('./db');
const MAX_SOUNDS = 200, MAX_BOARDS = 30;
const COLORS = ['', '#7b6cff', '#3b9dff', '#36d399', '#f5b84a', '#ff8a4c', '#ff5d6c', '#f472b6'];

db.exec(`CREATE TABLE IF NOT EXISTS boards(id INTEGER PRIMARY KEY, bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE, name TEXT, emoji TEXT, color TEXT, pos INTEGER);
CREATE TABLE IF NOT EXISTS board_items(board_id INTEGER REFERENCES boards(id) ON DELETE CASCADE, sound_id INTEGER REFERENCES sounds(id) ON DELETE CASCADE, PRIMARY KEY(board_id, sound_id));
CREATE TABLE IF NOT EXISTS sound_favs(account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE, sound_id INTEGER REFERENCES sounds(id) ON DELETE CASCADE, PRIMARY KEY(account_id, sound_id));
CREATE TABLE IF NOT EXISTS entrances(bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE, guild_id TEXT, user_id TEXT, sound_id INTEGER REFERENCES sounds(id) ON DELETE CASCADE, PRIMARY KEY(bot_id, guild_id, user_id));`);
// Layout profiles: one account's own sort order per bot. data = { view: { sort, order: [keys] } }
db.exec('CREATE TABLE IF NOT EXISTS layouts(id INTEGER PRIMARY KEY, account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE, bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE, name TEXT, data TEXT)');
const MAX_LAYOUTS = 20, SORTS = ['def', 'custom', 'az', 'za', 'new', 'old'], VIEW = /^(all|fav|def|tts|b\d{1,12}|g\d{1,25})$/;
for (const c of ['emoji', 'color']) if (!q('PRAGMA table_info(sounds)').all().some((x) => x.name === c)) db.exec(`ALTER TABLE sounds ADD COLUMN ${c} TEXT`);

const tx = (fn) => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
// Once: existing sounds move into a default board.
if (!getSetting('boards_v1')) tx(() => {
  for (const { bot_id } of q('SELECT DISTINCT bot_id FROM sounds').all()) {
    const id = q("INSERT INTO boards(bot_id,name,emoji,color,pos) VALUES(?,'My sounds','🎵','',0)").run(bot_id).lastInsertRowid;
    q('INSERT INTO board_items SELECT ?,id FROM sounds WHERE bot_id=?').run(id, bot_id);
  }
  setSetting('boards_v1', 1);
});

const seg = new Intl.Segmenter();
const cleanEmoji = (v) => { const g = [...seg.segment(String(v || '').trim())][0]?.segment || ''; return g.length <= 32 ? g : ''; };
const cleanColor = (v) => (COLORS.includes(v) ? v : '');
const cleanName = (v) => { const n = String(v || '').replace(/\s+/g, ' ').trim().slice(0, 32).trim(); if (!n) throw new Error('Enter a name.'); return n; };
const same = (v) => String(v || '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
// Names are unique per bot, ignoring case and spacing. cur = the row being edited (older duplicates can keep their name).
const uniqueName = (table, botId, v, cur) => {
  const n = cleanName(v), k = same(n);
  if (!(cur && same(cur.name) === k) && q(`SELECT name FROM ${table} WHERE bot_id=?`).all(botId).some((x) => same(x.name) === k)) throw new Error(`A ${table === 'boards' ? 'board' : 'sound'} named "${n}" already exists.`);
  return n;
};

const list = (botId, accountId) => {
  const on = new Map(); for (const x of q('SELECT i.* FROM board_items i JOIN boards b ON b.id=i.board_id WHERE b.bot_id=?').all(botId)) on.set(x.sound_id, [...(on.get(x.sound_id) || []), x.board_id]);
  const fav = new Set(q('SELECT sound_id FROM sound_favs WHERE account_id=?').all(accountId).map((x) => x.sound_id));
  return q('SELECT id,name,emoji,color,file FROM sounds WHERE bot_id=? ORDER BY name COLLATE NOCASE').all(botId).map(({ file, ...s }) => ({ ...s, v: file.slice(0, 12), boards: on.get(s.id) || [], fav: fav.has(s.id) }));
};
const boards = (botId) => q('SELECT id,name,emoji,color FROM boards WHERE bot_id=? ORDER BY pos,id').all(botId);
const checkLimit = (botId) => { if (q('SELECT COUNT(*) n FROM sounds WHERE bot_id=?').get(botId).n >= MAX_SOUNDS) throw new Error(`Limit is ${MAX_SOUNDS} sounds.`); };
const setBoards = (botId, soundId, ids) => {
  q('DELETE FROM board_items WHERE sound_id=?').run(soundId);
  for (const b of new Set(ids.map(Number))) q('INSERT INTO board_items SELECT id,? FROM boards WHERE id=? AND bot_id=?').run(soundId, b, botId);
};
function addSound(botId, name, buf, board) {
  checkLimit(botId); name = uniqueName('sounds', botId, name);
  const file = crypto.randomBytes(12).toString('hex') + '.bin';
  fs.writeFileSync(path.join(DATA, 'sounds', file), buf, { mode: 0o600 });
  const id = Number(q('INSERT INTO sounds(bot_id,name,file) VALUES(?,?,?)').run(botId, name, file).lastInsertRowid);
  if (Number(board)) setBoards(botId, id, [board]);
  return id;
}
// Copy sounds to another bot. Same name + same audio is skipped; same name + other audio gets a number.
function copySounds(from, to, ids, withBoards) {
  const r = { added: 0, skipped: 0, failed: 0, error: null }, read = (s) => fs.readFileSync(path.join(DATA, 'sounds', s.file));
  for (const id of ids) {
    const s = q('SELECT * FROM sounds WHERE id=? AND bot_id=?').get(id, from); if (!s) { r.failed++; r.error ||= 'Sound not found.'; continue; }
    try {
      const buf = read(s), names = new Map(q('SELECT * FROM sounds WHERE bot_id=?').all(to).map((x) => [same(x.name), x]));
      let name = s.name, dup = false;
      for (let n = 2; names.has(same(name)); n++) { let b = null; try { b = read(names.get(same(name))); } catch {} if (b?.equals(buf)) { dup = true; break; } const x = ` (${n})`; name = s.name.slice(0, 32 - x.length).trim() + x; }
      if (dup) { r.skipped++; continue; }
      const nid = addSound(to, name, buf); r.added++;
      q('UPDATE sounds SET emoji=?,color=? WHERE id=?').run(s.emoji, s.color, nid);
      if (withBoards) setBoards(to, nid, q('SELECT b.* FROM boards b JOIN board_items i ON i.board_id=b.id WHERE i.sound_id=? ORDER BY b.pos,b.id').all(id).map((b) => {
        const all = boards(to), hit = all.find((x) => same(x.name) === same(b.name)); if (hit) return hit.id; if (all.length >= MAX_BOARDS) return 0;
        return Number(q('INSERT INTO boards(bot_id,name,emoji,color,pos) VALUES(?,?,?,?,(SELECT COALESCE(MAX(pos),-1)+1 FROM boards WHERE bot_id=?))').run(to, b.name, b.emoji, b.color, to).lastInsertRowid);
      }).filter(Boolean));
    } catch (e) { r.failed++; r.error ||= e.code === 'ENOENT' ? 'A sound file is missing.' : e.message; }
  }
  return r;
}

// Entrance sound: first 10 s, once a minute per person, never cuts off something already playing.
// Discord soundboard file, kept on disk so plays and replays are instant.
async function discordFile(id) {
  const dir = path.join(DATA, 'dsounds'), file = path.join(dir, id); if (fs.existsSync(file)) return file;
  const r = await fetch(`https://cdn.discordapp.com/soundboard-sounds/${id}`, { signal: AbortSignal.timeout(10000) }).catch(() => null);
  if (!r?.ok) throw new Error('Could not download this sound from Discord.');
  const buf = Buffer.from(await r.arrayBuffer()), tmp = `${file}.${Date.now()}.tmp`;
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(tmp, buf); fs.renameSync(tmp, file); return file;
}
function playEntrance(s, uid) {
  // Resolve after the delay so a trim during connection uses the current file.
  setTimeout(() => {
    if (!s.channelId || s.playing) return;
    const r = q('SELECT s.id,s.name,s.file FROM entrances e JOIN sounds s ON s.id=e.sound_id WHERE e.bot_id=? AND e.guild_id=? AND e.user_id=?').get(s.bot.id, s.guildId, uid);
    if (!r) return;
    const m = (s.entT ||= new Map()), now = Date.now(); if (now - (m.get(uid) || 0) < 6e4) return; m.set(uid, now);
    try { s.enqueue({ file: path.join(DATA, 'sounds', r.file), soundKey: String(r.id), label: r.name, max: 10 }); } catch {}
  }, 1000);
}

// History and repeat hold file paths, unlike boards and schedules which reference the sound ID.
function updateReplays(items, old, file, name) {
  let changed = false;
  for (const item of items) if (item?.file === old) {
    item.file = file; item.label = name; delete item.ss; changed = true;
  }
  return changed;
}

function routes(app, { need, botAccess, wrap, hub }) {
  const changed = (req, res, out = { ok: true }) => { hub.toBot(req.bot.id, { t: 'sounds' }); res.json(out); };
  const board = (req) => { const b = q('SELECT * FROM boards WHERE id=? AND bot_id=?').get(Number(req.params.b), req.bot.id); if (!b) throw new Error('Board not found.'); return b; };
  const sound = (req) => { const s = q('SELECT * FROM sounds WHERE id=? AND bot_id=?').get(Number(req.params.sid), req.bot.id); if (!s) throw new Error('Sound not found.'); return s; };
  // Needs the soundboard right on both bots.
  app.post('/api/bots/:id/sounds/copy', need, botAccess('sound'), wrap((req, res) => {
    const B = req.body || {}, ids = [...new Set((Array.isArray(B.ids) ? B.ids : []).map(Number))].slice(0, MAX_SOUNDS), to = [...new Set((Array.isArray(B.to) ? B.to : []).map(Number))];
    if (!ids.length) throw new Error('Select at least one sound.'); if (!to.length) throw new Error('Pick at least one bot.');
    for (const t of to) if (t === req.bot.id || !hub.bots.has(t) || !hub.rights(req.acct, t).has('sound')) throw Object.assign(new Error('No soundboard permission for that bot.'), { status: 403 });
    res.json(to.map((t) => {
      const b = hub.bots.get(t), r = copySounds(req.bot.id, t, ids, !!B.boards);
      if (r.added) { b.log(`${req.acct.username} copied ${r.added} sound(s) from ${req.bot.name}`); req.bot.log(`${req.acct.username} copied ${r.added} sound(s) to ${b.name}`); hub.toBot(t, { t: 'sounds' }); }
      return { bot: b.name, ...r };
    }));
  }));
  app.get('/api/bots/:id/entrances', need, botAccess('sound'), (req, res) => { const g = String(req.query.g); res.json(q('SELECT user_id id,sound_id sound FROM entrances WHERE bot_id=? AND guild_id=?').all(req.bot.id, g).map((x) => ({ ...x, name: req.bot.memberName(g, x.id) }))); });
  app.put('/api/bots/:id/entrances', need, botAccess('sound'), wrap((req, res) => {
    const B = req.body || {}, g = String(B.g), u = String(B.user); if (!req.bot.hasGuild(g) || !/^\d{5,25}$/.test(u)) throw new Error('Unknown person.');
    if (!B.sound) q('DELETE FROM entrances WHERE bot_id=? AND guild_id=? AND user_id=?').run(req.bot.id, g, u);
    else { if (!q('SELECT 1 FROM sounds WHERE id=? AND bot_id=?').get(Number(B.sound), req.bot.id)) throw new Error('Sound not found.'); q('INSERT OR REPLACE INTO entrances VALUES(?,?,?,?)').run(req.bot.id, g, u, Number(B.sound)); }
    res.json({ ok: true });
  }));
  const L = '/api/bots/:id/layouts', any = [need, botAccess('any')];
  const layouts = (req) => q('SELECT id,name,data FROM layouts WHERE account_id=? AND bot_id=? ORDER BY id').all(req.acct.id, req.bot.id).map((l) => ({ ...l, data: JSON.parse(l.data) }));
  const layout = (req) => { const l = layouts(req).find((x) => x.id === Number(req.params.l)); if (!l) throw new Error('Profile not found.'); return l; };
  const layName = (req, v, cur) => { const n = cleanName(v); if (layouts(req).some((x) => x.id !== cur && same(x.name) === same(n))) throw new Error(`A profile named "${n}" already exists.`); return n; };
  const addLayout = (req, name, data) => Number(q('INSERT INTO layouts(account_id,bot_id,name,data) VALUES(?,?,?,?)').run(req.acct.id, req.bot.id, name, JSON.stringify(data)).lastInsertRowid);
  app.get(L, any, wrap((req, res) => { if (!layouts(req).length) addLayout(req, 'Default', {}); res.json(layouts(req)); }));
  app.post(L, any, wrap((req, res) => { // a new profile starts as a copy of "from"
    const all = layouts(req); if (all.length >= MAX_LAYOUTS) throw new Error(`Limit is ${MAX_LAYOUTS} profiles.`);
    res.json({ id: addLayout(req, layName(req, req.body?.name), all.find((x) => x.id === Number(req.body?.from))?.data || {}) });
  }));
  app.patch(L + '/:l', any, wrap((req, res) => { const l = layout(req); q('UPDATE layouts SET name=? WHERE id=?').run(layName(req, req.body?.name, l.id), l.id); res.json({ ok: true }); }));
  app.put(L + '/:l/:view', any, wrap((req, res) => {
    const l = layout(req), v = req.params.view, B = req.body || {};
    if (!VIEW.test(v) || !SORTS.includes(B.sort) || !Array.isArray(B.order) || B.order.length > 500 || !B.order.every((k) => typeof k === 'string' && /^\w{1,25}$/.test(k))) throw new Error('Invalid arrangement.');
    l.data[v] = { sort: B.sort, order: [...new Set(B.order)] }; if (Object.keys(l.data).length > 200) throw new Error('This profile is full.');
    q('UPDATE layouts SET data=? WHERE id=?').run(JSON.stringify(l.data), l.id); res.json({ ok: true });
  }));
  app.delete(L + '/:l', any, wrap((req, res) => { const l = layout(req); if (layouts(req).length < 2) throw new Error('Keep at least one profile.'); q('DELETE FROM layouts WHERE id=?').run(l.id); res.json({ ok: true }); }));
  app.get('/api/bots/:id/boards', need, botAccess('any'), (req, res) => res.json(boards(req.bot.id)));
  app.post('/api/bots/:id/boards', need, botAccess('sound'), wrap((req, res) => {
    const B = req.body || {}, all = boards(req.bot.id); if (all.length >= MAX_BOARDS) throw new Error(`Limit is ${MAX_BOARDS} boards.`);
    const r = q('INSERT INTO boards(bot_id,name,emoji,color,pos) VALUES(?,?,?,?,(SELECT COALESCE(MAX(pos),-1)+1 FROM boards WHERE bot_id=?))').run(req.bot.id, uniqueName('boards', req.bot.id, B.name), cleanEmoji(B.emoji), cleanColor(B.color), req.bot.id);
    changed(req, res, { id: Number(r.lastInsertRowid) });
  }));
  app.patch('/api/bots/:id/boards/:b', need, botAccess('sound'), wrap((req, res) => {
    const b = board(req), B = req.body || {};
    if (B.move) {
      const ids = boards(req.bot.id).map((x) => x.id), i = ids.indexOf(b.id), j = i + (B.move < 0 ? -1 : 1);
      if (j >= 0 && j < ids.length) { [ids[i], ids[j]] = [ids[j], ids[i]]; tx(() => ids.forEach((id, n) => q('UPDATE boards SET pos=? WHERE id=?').run(n, id))); }
    } else q('UPDATE boards SET name=?,emoji=?,color=? WHERE id=?').run(uniqueName('boards', req.bot.id, B.name, b), cleanEmoji(B.emoji), cleanColor(B.color), b.id);
    changed(req, res);
  }));
  app.delete('/api/bots/:id/boards/:b', need, botAccess('sound'), wrap((req, res) => { q('DELETE FROM boards WHERE id=?').run(board(req).id); changed(req, res); }));
  app.patch('/api/bots/:id/sounds/:sid', need, botAccess('sound'), wrap(async (req, res) => {
    const s = sound(req), B = req.body || {};
    const dir = path.join(DATA, 'sounds'), old = path.join(dir, s.file);
    let file = s.file;
    if (B.trim !== undefined) {
      if (B.trim?.v !== s.file.slice(0, 12)) throw new Error('Sound changed. Reopen the editor.');
      const bytes = await require('./trim')(await fs.promises.readFile(old), B.trim.start, B.trim.end);
      if (sound(req).file !== s.file) throw new Error('Sound changed. Reopen the editor.');
      file = crypto.randomBytes(12).toString('hex') + '.bin';
      fs.writeFileSync(path.join(dir, file), bytes, { mode: 0o600, flag: 'wx' });
    }
    const next = path.join(dir, file);
    let name;
    try {
      tx(() => {
        name = uniqueName('sounds', req.bot.id, B.name, s);
        q('UPDATE sounds SET name=?,emoji=?,color=?,file=? WHERE id=?').run(name, cleanEmoji(B.emoji), cleanColor(B.color), file, s.id);
        if (file !== s.file) {
          const saved = q('SELECT guild_id,data FROM sess_state WHERE bot_id=? AND instr(data,?)>0').all(req.bot.id, s.file);
          for (const row of saved) {
            const state = JSON.parse(row.data);
            if (updateReplays(state.history || [], old, next, name))
              q('UPDATE sess_state SET data=? WHERE bot_id=? AND guild_id=?').run(JSON.stringify(state), req.bot.id, row.guild_id);
          }
        }
        if (Array.isArray(B.boards)) setBoards(req.bot.id, s.id, B.boards.slice(0, MAX_BOARDS));
      });
    } catch (e) {
      if (file !== s.file) fs.rm(path.join(dir, file), () => {});
      throw e;
    }
    if (file !== s.file) {
      for (const session of req.bot.sessions.values()) {
        const items = [...session.history, ...session.queue, session.playing, ...(session.layers || []).map(l => l.item)];
        if (updateReplays(items, old, next, name)) session.emitQueue();
      }
      fs.rm(old, () => {});
    }
    changed(req, res);
  }));
  app.put('/api/bots/:id/sounds/:sid/fav', need, botAccess('any'), wrap((req, res) => {
    const s = sound(req); q(req.body?.on ? 'INSERT OR IGNORE INTO sound_favs VALUES(?,?)' : 'DELETE FROM sound_favs WHERE account_id=? AND sound_id=?').run(req.acct.id, s.id); res.json({ ok: true });
  }));
}
module.exports = { list, boards, checkLimit, addSound, playEntrance, discordFile, routes };
