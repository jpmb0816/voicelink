'use strict';
// Encrypted backups: tar (ustar) + gzip + AES-256-GCM(scrypt(passphrase)).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const { db, DATA, keyHex } = require('./db');

const MAGIC = Buffer.from('VLBK1\n');
const kdf = (pass, salt) => crypto.scryptSync(String(pass), salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

function tar(entries) {
  const out = [];
  for (const { name, data } of entries) {
    const h = Buffer.alloc(512);
    h.write(name, 0, 100); h.write('0000600\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(data.length.toString(8).padStart(11, '0') + '\0', 124); h.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, '0') + '\0', 136);
    h.write('        ', 148); h.write('0', 156); h.write('ustar\0' + '00', 257);
    let sum = 0; for (const b of h) sum += b; h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    out.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  out.push(Buffer.alloc(1024));
  return Buffer.concat(out);
}
function untar(buf) {
  const files = []; let o = 0;
  while (o + 512 <= buf.length) {
    const h = buf.subarray(o, o + 512); if (h.every((b) => b === 0)) break;
    const name = h.subarray(0, 100).toString().replace(/\0.*$/s, ''), size = parseInt(h.subarray(124, 136).toString().replace(/\0.*$/s, '').trim(), 8);
    if (!Number.isFinite(size) || size < 0) throw new Error('Corrupt backup');
    files.push({ name, data: buf.subarray(o + 512, o + 512 + size) });
    o += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}
function make(pass) {
  if (String(pass || '').length < 8) throw new Error('Passphrase must be at least 8 characters.');
  const tmp = path.join(DATA, `snap-${process.pid}-${Date.now()}.db`);
  db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  try {
    const entries = [{ name: 'voicelink.db', data: fs.readFileSync(tmp) }, { name: 'secret.key', data: Buffer.from(keyHex) }, { name: 'meta.json', data: Buffer.from(JSON.stringify({ v: 1, created: Date.now() })) }];
    let total = 0;
    for (const f of fs.readdirSync(path.join(DATA, 'sounds'))) { const d = fs.readFileSync(path.join(DATA, 'sounds', f)); total += d.length; if (total > 800e6) throw new Error('Sounds too large to back up (800 MB).'); entries.push({ name: 'sounds/' + f, data: d }); }
    const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', kdf(pass, salt), iv);
    const ct = Buffer.concat([c.update(zlib.gzipSync(tar(entries))), c.final()]);
    return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), ct]);
  } finally { fs.rmSync(tmp, { force: true }); }
}
// Validate + stage for swap on next start. Returns summary.
function stage(file, pass) {
  const buf = fs.readFileSync(file);
  if (!buf.subarray(0, 6).equals(MAGIC)) throw new Error('Not a VoiceLink backup file.');
  const salt = buf.subarray(6, 22), iv = buf.subarray(22, 34), tag = buf.subarray(34, 50);
  let plain;
  try { const d = crypto.createDecipheriv('aes-256-gcm', kdf(pass, salt), iv); d.setAuthTag(tag); plain = Buffer.concat([d.update(buf.subarray(50)), d.final()]); }
  catch { throw new Error('Wrong passphrase or damaged file.'); }
  const files = untar(zlib.gunzipSync(plain, { maxOutputLength: 2e9 }));
  const get = (n) => files.find((f) => f.name === n);
  if (!get('voicelink.db') || !/^[0-9a-f]{64}$/.test(get('secret.key')?.data.toString() || '')) throw new Error('Backup is missing required files.');
  const dir = path.join(DATA, 'restore'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(path.join(dir, 'sounds'), { recursive: true, mode: 0o700 });
  for (const f of files) {
    if (f.name !== 'voicelink.db' && f.name !== 'secret.key' && !/^sounds\/[0-9a-f]{24}\.bin$/.test(f.name)) continue; // no path tricks
    fs.writeFileSync(path.join(dir, f.name), f.data, { mode: 0o600 });
  }
  const t = new DatabaseSync(path.join(dir, 'voicelink.db'), { readOnly: true });
  let n; try { n = t.prepare('SELECT COUNT(*) n FROM accounts').get().n; } catch { n = 0; } finally { t.close(); }
  if (!n) { fs.rmSync(dir, { recursive: true, force: true }); throw new Error('Backup database has no accounts.'); }
  fs.writeFileSync(path.join(dir, '.ready'), '1');
  return { accounts: n, sounds: files.filter((f) => f.name.startsWith('sounds/')).length };
}
// Daily auto-backup to BACKUP_DIR (keeps 7)
function auto() {
  const dir = process.env.BACKUP_DIR, pass = process.env.BACKUP_PASSPHRASE;
  if (!dir || !pass) return;
  const runOnce = () => {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `voicelink-${new Date().toISOString().slice(0, 10)}.vlbk`), make(pass), { mode: 0o600 });
      fs.readdirSync(dir).filter((f) => /^voicelink-.*\.vlbk$/.test(f)).sort().slice(0, -7).forEach((f) => fs.rmSync(path.join(dir, f)));
      require('./audit').write(null, 'Automatic backup saved', { source: 'system', action: 'backup.auto' });
    } catch (e) { console.error('Auto-backup failed:', e.message); }
  };
  setTimeout(runOnce, 6e4).unref(); setInterval(runOnce, 864e5).unref();
}
module.exports = { make, stage, auto };
