'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA = require('./device').dataDir(); // the active profile's folder (server/device.js)
fs.mkdirSync(path.join(DATA, 'sounds'), { recursive: true, mode: 0o700 });
// Apply a staged restore (from Admin → Restore) before opening the DB.
const RS = path.join(DATA, 'restore');
if (fs.existsSync(path.join(RS, '.ready'))) {
  const old = path.join(DATA, `pre-restore-${Date.now()}`); fs.mkdirSync(old, { mode: 0o700 });
  for (const f of ['voicelink.db', 'voicelink.db-wal', 'voicelink.db-shm', 'secret.key', 'sounds']) if (fs.existsSync(path.join(DATA, f))) fs.renameSync(path.join(DATA, f), path.join(old, f));
  for (const f of ['voicelink.db', 'secret.key', 'sounds']) fs.renameSync(path.join(RS, f), path.join(DATA, f));
  fs.rmSync(RS, { recursive: true, force: true });
  console.log('Restore applied. Previous data kept in', old);
}
fs.mkdirSync(path.join(DATA, 'sounds'), { recursive: true, mode: 0o700 });
const db = new DatabaseSync(path.join(DATA, 'voicelink.db'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS accounts(id INTEGER PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE, pass TEXT, role TEXT DEFAULT 'user', status TEXT DEFAULT 'active', created INTEGER);
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE, device TEXT, expires INTEGER);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS bots(id INTEGER PRIMARY KEY, owner_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE, name TEXT, token TEXT, created INTEGER);
CREATE TABLE IF NOT EXISTS shares(bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE, account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE, role TEXT, PRIMARY KEY(bot_id, account_id));
CREATE TABLE IF NOT EXISTS cmd_perms(bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE, guild_id TEXT, type TEXT, target TEXT, PRIMARY KEY(bot_id, guild_id, target));
CREATE TABLE IF NOT EXISTS transcripts(id INTEGER PRIMARY KEY, bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE, guild_id TEXT, channel_id TEXT, user_id TEXT, name TEXT, text TEXT, lang TEXT, ts INTEGER);
CREATE INDEX IF NOT EXISTS tr_idx ON transcripts(bot_id, guild_id, ts);
CREATE TABLE IF NOT EXISTS schedules(id INTEGER PRIMARY KEY, bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE, guild_id TEXT, name TEXT, kind TEXT, at INTEGER, days TEXT, time TEXT, tz TEXT, action TEXT, params TEXT, enabled INTEGER DEFAULT 1, last_slot TEXT, last_run INTEGER, last_result TEXT, created_by INTEGER);
CREATE TABLE IF NOT EXISTS api_keys(id INTEGER PRIMARY KEY, bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE, name TEXT, hash TEXT UNIQUE, prefix TEXT, scopes TEXT, created INTEGER, last_used INTEGER, created_by INTEGER);
CREATE TABLE IF NOT EXISTS webhooks(id INTEGER PRIMARY KEY, bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE, url TEXT, secret TEXT, events TEXT, enabled INTEGER DEFAULT 1, last_status TEXT, last_at INTEGER, created INTEGER);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, ts INTEGER, bot_id INTEGER, account_id INTEGER, actor TEXT, source TEXT, device TEXT, ip TEXT, action TEXT, detail TEXT);
CREATE INDEX IF NOT EXISTS audit_idx ON audit(bot_id, id);
CREATE TABLE IF NOT EXISTS sound_uses(bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE, guild_id TEXT, kind TEXT, ref TEXT, name TEXT, extra TEXT, n INTEGER DEFAULT 0, last INTEGER, PRIMARY KEY(bot_id, guild_id, kind, ref));
CREATE TABLE IF NOT EXISTS sess_state(bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE, guild_id TEXT, data TEXT, PRIMARY KEY(bot_id, guild_id));
CREATE TABLE IF NOT EXISTS sounds(id INTEGER PRIMARY KEY, bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE, name TEXT, file TEXT);`);

for (const m of ['ALTER TABLE bots ADD COLUMN settings TEXT', 'ALTER TABLE shares ADD COLUMN perms TEXT', 'ALTER TABLE sessions ADD COLUMN ip TEXT', 'ALTER TABLE sessions ADD COLUMN created INTEGER', 'ALTER TABLE sessions ADD COLUMN last_seen INTEGER', 'ALTER TABLE accounts ADD COLUMN totp TEXT', 'ALTER TABLE accounts ADD COLUMN totp_last INTEGER', 'ALTER TABLE accounts ADD COLUMN recovery TEXT']) { try { db.exec(m); } catch {} }

// Secret for token encryption: env VL_SECRET (64 hex) or generated file
const keyFile = path.join(DATA, 'secret.key');
let KEY;
if (/^[0-9a-f]{64}$/i.test(process.env.VL_SECRET || '')) KEY = Buffer.from(process.env.VL_SECRET, 'hex');
else {
  if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  KEY = Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'hex');
}
const enc = (s) => {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const out = Buffer.concat([c.update(s, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), out].map((b) => b.toString('base64')).join('.');
};
const dec = (s) => {
  const [iv, tag, data] = s.split('.').map((b) => Buffer.from(b, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, iv); d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
};

const q = (sql) => db.prepare(sql);
const getSetting = (k, def) => { const r = q('SELECT v FROM settings WHERE k=?').get(k); return r ? r.v : def; };
const setSetting = (k, v) => q('INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, String(v));

const RIGHTS = ['listen', 'chat', 'talk', 'tts', 'sound', 'move', 'self', 'moderate', 'follow', 'schedule', 'record'];
const PRESETS = { listener: ['listen', 'chat'], controller: RIGHTS.filter((r) => r !== 'record') }; // recording must be granted on purpose

module.exports = { keyHex: KEY.toString('hex'), RIGHTS, PRESETS, db, q, enc, dec, getSetting, setSetting, DATA };
