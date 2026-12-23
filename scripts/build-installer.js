'use strict';
// Builds dist/VoiceLink-Setup-<version>.exe (setup wizard + uninstaller) with NSIS: npm run build:installer
// Stages the files git tracks (without desktop/, the separate app), lists them for the uninstaller, runs makensis.
// NSIS: makensis on PATH, the NSIS install (winget install NSIS.NSIS), or the copy electron-builder downloads.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), BUILD = path.join(ROOT, 'build'), STAGE = path.join(BUILD, 'stage');
const version = require(path.join(ROOT, 'package.json')).version;

function makensis() {
  try { return execFileSync('where', ['makensis'], { encoding: 'utf8' }).split(/\r?\n/)[0].trim(); } catch {}
  for (const p of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean).map((d) => path.join(d, 'NSIS', 'makensis.exe'))) if (fs.existsSync(p)) return p;
  const cache = path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache');
  if (fs.existsSync(cache)) for (const d of fs.readdirSync(cache).filter((x) => x.startsWith('nsis-'))) for (const s of fs.readdirSync(path.join(cache, d))) { const p = path.join(cache, d, s, 'makensis.exe'); if (fs.existsSync(p)) return p; }
  throw new Error('NSIS not found. Install it with: winget install NSIS.NSIS');
}

fs.rmSync(STAGE, { recursive: true, force: true }); fs.mkdirSync(STAGE, { recursive: true });
const files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((f) => f && !f.startsWith('desktop/') && fs.existsSync(path.join(ROOT, f)));
for (const f of files) { const to = path.join(STAGE, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), to); }

// The uninstaller removes exactly what setup put there (top level), plus node_modules; data, certs and .env only if asked.
const top = [...new Set(files.map((f) => f.split('/')[0]))].sort();
const nsh = top.map((t) => (fs.statSync(path.join(STAGE, t)).isDirectory() ? `RMDir /r "$INSTDIR\\${t}"` : `Delete "$INSTDIR\\${t}"`)).join('\r\n');
fs.writeFileSync(path.join(BUILD, 'files.nsh'), nsh + '\r\n');

const out = path.join(ROOT, 'dist', `VoiceLink-Setup-${version}.exe`); fs.mkdirSync(path.dirname(out), { recursive: true });
const exe = makensis(); console.log(`Staged ${files.length} files. Building with ${exe}`);
execFileSync(exe, ['/V2', `/DVERSION=${version}`, `/DSTAGE=${STAGE}`, `/DOUT=${out}`, `/DFILES=${path.join(BUILD, 'files.nsh')}`, path.join(ROOT, 'installer', 'voicelink.nsi')], { stdio: 'inherit' });
console.log(`Built ${path.relative(ROOT, out)} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB)`);
