'use strict';
// UI test for the desktop app, run by scripts/test.js (npm test at the repo root): electron desktop/test/ui.js
// Uses its own temporary settings folder. VL_URL = server; VL_APP_TOKEN = an app token (optional).
// Prints "UI PASS …" / "UI FAIL …" lines and "UI DONE" at the end.
const { app, BrowserWindow, safeStorage } = require('electron'), fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vl-ui-')); app.setPath('userData', dir);
fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ server: process.env.VL_URL || 'https://localhost:3051', bot: null, trusted: {} }));
require('../src/main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (ok, name, extra = '') => console.log(`UI ${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);

app.whenReady().then(async () => {
  // A headless Linux fixture has no keyring. Only the synthetic session in this temporary profile uses the fallback.
  if (process.platform === "linux" && process.env.VL_TEST_FIXTURE === "1" && !safeStorage.isEncryptionAvailable()) safeStorage.setUsePlainTextEncryption(true);
  await wait(1500); const w = BrowserWindow.getAllWindows()[0], errors = [];
  w.webContents.on('console-message', (e, level, msg) => { if (level >= 3) errors.push(msg); });
  const js = (c) => w.webContents.executeJavaScript(c);
  const until = async (c, ms = 8000) => { for (let t = 0; t < ms; t += 250) { if (await js(c).catch(() => false)) return true; await wait(250); } return false; };
  const check = async (name, cond, ms) => log(await until(cond, ms), name);
  try {
    await check('first connection asks to trust the server certificate', `!!document.querySelector('.note.warn code')`);
    await js(`document.querySelector('.note.warn .btn').click()`);
    await check('after trusting: bot list with "Sign in with Discord"', `!!document.querySelector('.botrow .btn.discord')`);
    if (process.env.VL_APP_TOKEN) {
      fs.writeFileSync(path.join(dir, 'token.bin'), safeStorage.encryptString(process.env.VL_APP_TOKEN));
      const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'))); cfg.bot = 1; fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg));
      await js('boot()');
      await check('signed in: header with the bot', `!!document.querySelector('header b')`);
      await check('not in a server with the bot: guide with three actions', `/not in a server/i.test(document.querySelector('.guide h2')?.textContent || '') && document.querySelectorAll('.guide .btn').length === 3`);
      await check('signed-in account is saved for fast switching', `vl.config().then((c) => c.accounts.length === 1 && !!c.current)`);
      await js(`document.querySelector('.acct .btn').click()`);
      await check('account menu: switch account, clear cache, sign out', `document.querySelectorAll('.menu:not(.hide) button').length === 3`);
      await js(`[...document.querySelectorAll('.menu button')].find((b) => b.textContent === 'Sign out').click()`);
      await check('sign out returns to the sign-in screen', `!!document.querySelector('.botrow')`);
      log(!fs.existsSync(path.join(dir, 'token.bin')), 'sign out deletes the saved token');
      await check('sign out removes the account from the saved list', `vl.config().then((c) => c.accounts.length === 0)`);
    }
    await js(`vl.setServer('https://127.0.0.1:1').then(() => boot())`);
    await check('server down: clear "Can\'t reach" message', `/Can't reach/.test(document.querySelector('.note.bad')?.textContent || '')`, 12000);
    log(!errors.length, 'no errors in the page', errors.join(' | '));
  } catch (e) { log(false, 'test crashed', e.message); }
  console.log('UI DONE'); fs.rmSync(dir, { recursive: true, force: true }); app.quit();
});
