'use strict';
// This server as a device (id + name) and its data profiles. Kept in the base data folder and shared by all profiles:
//   device.json    { id, name }
//   profiles.json  { active, list: [{ id, name, created }] }
// A profile is a whole set of data: accounts, bots, sounds, soundboards, settings. The "default" profile is the base
// folder itself (so installs from before profiles keep their data where it was); others live in profiles/<id>/.
// The active profile is read once at start: switching writes profiles.json and restarts the server
// (scripts/run.js on Windows and the systemd service on Linux start it again).
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const BASE = process.env.VL_DATA || path.join(__dirname, '..', 'data');
fs.mkdirSync(BASE, { recursive: true, mode: 0o700 });
const rd = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(BASE, f), 'utf8')); } catch { return d; } };
const wr = (f, v) => { const p = path.join(BASE, f); fs.writeFileSync(p + '.tmp', JSON.stringify(v, null, 2), { mode: 0o600 }); fs.renameSync(p + '.tmp', p); };
const clean = (s, what) => { s = String(s || '').trim().replace(/\s+/g, ' ').slice(0, 40); if (!s) throw new Error(`Enter a ${what} name.`); return s; };

// ---- device ----
let dev = rd('device.json', null);
if (!dev?.id) { dev = { id: crypto.randomBytes(8).toString('hex'), name: os.hostname() || 'VoiceLink' }; wr('device.json', dev); }
const device = () => ({ id: dev.id, name: dev.name });
function setName(name) { dev.name = clean(name, 'device'); wr('device.json', dev); return device(); }

// ---- profiles ----
function profiles() {
  const p = rd('profiles.json', {}), list = (Array.isArray(p.list) ? p.list : []).filter((x) => x && /^[0-9a-f]{8}$|^default$/.test(x.id));
  if (!list.some((x) => x.id === 'default')) list.unshift({ id: 'default', name: 'Default', created: 0 });
  return { active: list.some((x) => x.id === p.active) ? p.active : 'default', list };
}
const dirOf = (id) => (id === 'default' ? BASE : path.join(BASE, 'profiles', id));
const ACTIVE = profiles().active; // fixed for this run
const dataDir = () => dirOf(ACTIVE);
const active = () => profiles().list.find((x) => x.id === ACTIVE) || { id: 'default', name: 'Default' };
const find = (id) => { const p = profiles(), x = p.list.find((y) => y.id === id); if (!x) throw new Error('No such profile.'); return { p, x }; };

// A new profile starts empty, except for the accounts, their sign-ins and the server settings (so you stay signed in).
function create(name, db) {
  const p = profiles(); name = clean(name, 'profile');
  if (p.list.length >= 20) throw new Error('Limit is 20 profiles.');
  if (p.list.some((x) => x.name.toLowerCase() === name.toLowerCase())) throw new Error('A profile with that name exists.');
  const id = crypto.randomBytes(4).toString('hex'), dir = dirOf(id), file = path.join(dir, 'voicelink.db');
  fs.mkdirSync(path.join(dir, 'sounds'), { recursive: true, mode: 0o700 });
  try {
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    const t = new DatabaseSync(file);
    try {
      t.exec('PRAGMA foreign_keys=OFF');
      for (const { name: tb } of t.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) if (!['accounts', 'sessions', 'settings'].includes(tb)) t.exec(`DELETE FROM "${tb.replace(/"/g, '""')}"`);
      t.exec('VACUUM');
    } finally { t.close(); }
    const key = path.join(dataDir(), 'secret.key'); if (fs.existsSync(key)) fs.copyFileSync(key, path.join(dir, 'secret.key')); // two-factor secrets stay readable
  } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
  p.list.push({ id, name, created: Date.now() }); wr('profiles.json', p);
  return id;
}
function rename(id, name) { const { p, x } = find(id); name = clean(name, 'profile'); if (p.list.some((y) => y !== x && y.name.toLowerCase() === name.toLowerCase())) throw new Error('A profile with that name exists.'); x.name = name; wr('profiles.json', p); }
function select(id) { const { p } = find(id); p.active = id; wr('profiles.json', p); }
function remove(id) {
  const { p } = find(id);
  if (id === 'default') throw new Error('The Default profile cannot be deleted.');
  if (id === ACTIVE) throw new Error('Switch to another profile first.');
  fs.rmSync(dirOf(id), { recursive: true, force: true }); p.list = p.list.filter((x) => x.id !== id); wr('profiles.json', p);
}

module.exports = { BASE, device, setName, profiles, active, dataDir, create, rename, select, remove };
