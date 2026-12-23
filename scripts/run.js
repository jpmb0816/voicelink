// Keeps VoiceLink running: restarts it if it stops (crash, backup restore) and writes logs to data/voicelink.log.
// Used by the Windows background task (install.ps1); works anywhere: node scripts/run.js
const { fork } = require('child_process');
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const DATA = process.env.VL_DATA || path.join(root, 'data');
fs.mkdirSync(DATA, { recursive: true });
const LOG = path.join(DATA, 'voicelink.log');
let out = null;
const open = () => {
  try { if (fs.statSync(LOG).size > 5e6) fs.renameSync(LOG, LOG + '.1'); } catch {} // keep about 10 MB
  out = fs.createWriteStream(LOG, { flags: 'a' });
};
const log = (s) => { out.write(`${new Date().toISOString()} ${s}${s.endsWith('\n') ? '' : '\n'}`); };
let child = null, fails = 0, stopping = false;
function start() {
  open();
  const t0 = Date.now();
  child = fork(path.join(root, 'server', 'index.js'), process.argv.slice(2), { cwd: root, execArgv: ['--env-file-if-exists=' + path.join(root, '.env')], stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  child.stdout.on('data', (d) => log(String(d))); child.stderr.on('data', (d) => log(String(d)));
  child.on('exit', (code, sig) => {
    log(`VoiceLink stopped (${sig || 'code ' + code}).`); child = null;
    if (stopping) return process.exit(0);
    fails = Date.now() - t0 > 60e3 ? 0 : fails + 1; // quick crashes back off, up to 1 min
    const wait = Math.min(60e3, 2e3 * 2 ** Math.min(fails, 5));
    log(`Restarting in ${wait / 1000} s.`); out.end(); setTimeout(start, wait);
  });
}
// Stopping the supervisor closes the IPC channel; the server then saves and exits by itself.
const stop = () => { stopping = true; if (!child) process.exit(0); child.disconnect?.(); setTimeout(() => { child?.kill(); process.exit(0); }, 8000); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
start();
