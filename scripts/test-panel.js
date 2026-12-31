'use strict';
// Optional Chromium regression tests. Run through npm run test:demo -- --ui.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

async function check(browser) {
  const page = await browser.newPage({ ignoreHTTPSErrors: true, hasTouch: true, viewport: { width: 1366, height: 800 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('response', r => {
    if (r.status() >= 400 && !r.url().endsWith('/api/me')) errors.push(r.status() + ' ' + new URL(r.url()).pathname);
  });
  const shot = async name => {
    if (process.env.VL_SHOTS) await page.screenshot({ path: path.join(process.env.VL_SHOTS, name + '.png') });
  };
  // Exercise the selector even on machines without local model files.
  await page.route('**/api/tts/voices', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), qwen: ['aiden', 'ryan', 'noesis-fil'], remote: ['aiden', 'ryan', 'noesis-fil'], qwenLimit: 100, noesisLimit: 50 } });
  });
  await page.addInitScript(() => {
    window.WebSocket = class extends WebSocket {
      constructor(...args) { super(...args); window.panelSocket = this; }
    };
  });
  await page.goto(process.env.VL_URL);
  await page.waitForSelector('[name=username]');
  await shot('login');
  await page.evaluate(() => {
    localStorage.setItem('vl.tts', JSON.stringify({ text: 'legacy draft' }));
    localStorage.setItem('vl.phr', JSON.stringify(['legacy phrase']));
  });
  await page.fill('[name=username]', 'demo');
  await page.fill('[name=password]', 'demo1234');
  await page.click('[type=submit]');
  await page.waitForSelector('.welcome');
  await shot('start');
  await page.getByText('Browse channels').click();
  await page.locator('.pop button').filter({ hasText: 'Gaming' }).click();
  await page.waitForSelector('.mem');
  const message = page.locator('#side textarea');
  await message.fill('Room check');
  await message.press('Enter');
  await page.getByText('Room check', { exact: true }).waitFor();
  await shot('connected');
  const channel = page.locator('[aria-label="Chat channel"]');
  await channel.selectOption('10001');
  await page.waitForSelector('#msgs .msg');
  assert.equal(await page.getByText('Room check', { exact: true }).count(), 0);
  await channel.selectOption('');
  await page.getByText('Room check', { exact: true }).waitFor();
  await page.locator('#stabs .on').press('ArrowRight');
  assert.equal(await page.locator('#stabs :focus').getAttribute('data-key'), 'tts');
  await page.keyboard.press('Home');
  assert.equal(await page.locator('#stabs :focus').getAttribute('data-key'), 'chat');
  await page.click('#stabs [data-key=sounds]');
  assert.equal(await page.locator('#side .player').count(), 0);
  await page.getByLabel('New board').click();
  await page.getByPlaceholder('Name', { exact: true }).fill('Effects');
  await page.getByRole('dialog').getByText('Save', { exact: true }).click();
  await page.locator('.bchip.on').filter({ hasText: 'Effects' }).waitFor();
  const tone = require('node:child_process').execFileSync(process.env.FFMPEG || 'ffmpeg',
    ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=2', '-f', 'wav', 'pipe:1']);
  await page.locator('#side input[type=file]').setInputFiles({ name: 'TrimTest.wav', mimeType: 'audio/wav', buffer: tone });
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Trim audio').click();
  const waveform = dialog.locator('.cwav');
  const box = await waveform.boundingBox(), y = box.y + box.height / 2;
  const drag = async (x, to) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(to, y, { steps: 5 });
    await page.mouse.up();
  };
  const startTime = dialog.getByLabel('Start seconds'), endTime = dialog.getByLabel('End seconds');
  await drag(box.x + box.width * 0.8, box.x + box.width * 0.2);
  assert(Math.abs(Number(await startTime.inputValue()) - 0.4) < 0.01);
  assert(Math.abs(Number(await endTime.inputValue()) - 1.6) < 0.01);
  for (const [key, fraction] of [['start', 0.05], ['end', -0.05]]) {
    const grip = await waveform.getByRole('slider', { name: 'Trim ' + key }).boundingBox();
    await drag(grip.x + 10, grip.x + 10 + box.width * fraction);
  }
  assert(Math.abs(Number(await startTime.inputValue()) - 0.5) < 0.01);
  assert(Math.abs(Number(await endTime.inputValue()) - 1.5) < 0.01);
  await startTime.fill('0.5');
  await endTime.fill('1.5');
  await shot('waveform');
  await waveform.click();
  const position = () => waveform.locator('i').evaluate(el => parseFloat(el.style.left));
  assert(Math.abs(await position() - 50) < 1);
  await dialog.getByText('Play', { exact: true }).click();
  await page.waitForFunction(() => parseFloat(document.querySelector('.cwav i').style.left) > 51);
  await dialog.getByText('Pause', { exact: true }).click();
  assert(await position() > 51);
  await dialog.getByRole('button', { name: 'Add sound' }).click();
  const play = page.getByLabel('Play TrimTest in Discord');
  // An older server can acknowledge a successful sound request with no data.
  await page.evaluate(() => {
    const socket = window.panelSocket, receive = socket.onmessage;
    socket.onmessage = event => {
      const msg = typeof event.data === 'string' && JSON.parse(event.data);
      if (msg.t !== 'res' || !msg.ok || !msg.data?.id) return receive(event);
      socket.onmessage = receive;
      delete msg.data;
      receive(new MessageEvent('message', { data: JSON.stringify(msg) }));
      window.legacySoundAck = true;
    };
  });
  await play.evaluate(button => { button.click(); button.click(); button.click(); });
  await page.locator('.dscard.playing .soundPending').getByText('+2', { exact: true }).waitFor();
  assert.equal(await page.locator('.bchip.on .pendingCount').textContent(), '2');
  assert.equal(await page.locator('[data-pending=fav]').textContent(), '');
  assert(await page.evaluate(() => window.legacySoundAck));
  assert.deepEqual(await page.locator('#toasts .err').allTextContents(), []);
  await shot('pending');
  await page.locator('.pendingCount[role=status][aria-label="1 pending"]').waitFor();
  await page.getByRole('button', { name: 'Stop all', exact: true }).click();
  await page.locator('.dscard.playing').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.bchip.on .pendingCount').textContent(), '');
  await page.locator('.boardTools').click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Edit TrimTest').click();
  await dialog.getByText('Trim audio').click();
  const duration = Number(await dialog.getByLabel('End seconds').inputValue());
  assert(Math.abs(duration - 1) < 0.005, 'trimmed upload duration ' + duration);
  await page.setViewportSize({ width: 320, height: 720 });
  assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth), 'sound editor overflows phone');
  const touch = await page.context().newCDPSession(page);
  const edge = await waveform.locator('.trimGrip.end').boundingBox();
  const width = (await waveform.boundingBox()).width;
  for (const [type, offset] of [['touchStart', 0], ['touchMove', -width / 2], ['touchEnd', 0]]) {
    await touch.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] :
      [{ x: edge.x + 10 + offset, y: edge.y + 25 }] });
  }
  await touch.detach();
  assert(Math.abs(Number(await endTime.inputValue()) - 0.5) < 0.02);
  assert(await dialog.locator('.trimTimes').evaluate(el => el.firstChild.offsetTop === el.lastChild.offsetTop), 'trim fields wrap');
  await shot('waveform-phone');
  await endTime.fill('0.4');
  await page.setViewportSize({ width: 1366, height: 800 });
  await dialog.getByText('Save', { exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByLabel('Edit TrimTest').click();
  await dialog.getByText('Trim audio').click();
  const edited = Number(await dialog.getByLabel('End seconds').inputValue());
  assert(Math.abs(edited - 0.4) < 0.005, 'edited duration ' + edited);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.locator('.boardTools').click();
  // Check the source switch at the bottom of both lists on a short landscape screen.
  await page.setViewportSize({ width: 953, height: 431 });
  const side = page.locator('#side');
  const soundTabs = side.getByRole('tablist', { name: 'Sound type' });
  const tile = side.locator('.dscard').first();
  assert((await tile.boundingBox()).y + (await tile.boundingBox()).height <= (await page.locator('#dock').boundingBox()).y);
  await page.waitForFunction(() => document.querySelector('.rail').getBoundingClientRect().right <= 0);
  const tools = side.getByRole('button', { name: 'Tools', exact: true });
  const filter = side.getByLabel('Filter sounds');
  assert(await filter.isHidden());
  await tools.click();
  assert(await filter.isVisible());
  await tools.click();
  await shot('landscape-sounds');
  await side.getByLabel('Expand soundboard').click();
  assert(await page.locator('#mtabs').isHidden());
  assert(await page.locator('#dock').isHidden());
  for (const name of ['Discord sounds', 'My soundboards']) {
    const positions = await side.evaluate(el => {
      const grid = el.querySelector('.dsgrid');
      const tabs = el.querySelector('[aria-label="Sound type"]');
      const before = tabs.getBoundingClientRect().top;
      if (grid.children.length === 1) {
        for (let i = 0; i < 90; i++) grid.append(grid.firstElementChild.cloneNode(true));
      }
      el.scrollTop = el.scrollHeight;
      return { before, after: tabs.getBoundingClientRect().top, scroll: el.scrollTop };
    });
    assert(positions.scroll > 0);
    assert.equal(positions.after, positions.before);
    await shot('landscape-switch-' + name.split(' ')[0]);
    const target = soundTabs.getByRole('tab', { name });
    if (name === 'Discord sounds') {
      const sounds = Array.from({ length: 90 }, (_, i) => ({ name: 'Effect ' + i, id: String(10000 + i), locked: i >= 8 }));
      await page.route('**/dsounds?*', route => route.fulfill({ json: { guild: sounds, defaults: [], slots: 8 } }));
    }
    const stopX = (await side.getByRole('button', { name: 'Stop all', exact: true }).boundingBox()).x;
    await target.click();
    assert.equal((await side.getByRole('button', { name: 'Stop all', exact: true }).boundingBox()).x, stopX);
    assert.equal(await side.getByText('Soundboard', { exact: true }).count(), 0);
    assert.equal(await side.getByRole('button', { name: 'Refresh', exact: true }).count(), 0);
    assert.equal(await target.getAttribute('aria-selected'), 'true');
    assert.equal(await side.evaluate(el => el.scrollTop), 0);
    if (name === 'Discord sounds') {
      await side.getByLabel('Play Effect 89 in Discord').waitFor();
      await page.unroute('**/dsounds?*');
      await tools.click();
      await side.locator('summary').click();
      await side.getByText(/8 available · 82 locked · 8 slots/).waitFor();
      await side.locator('summary').click();
      await tools.click();
    }
  }
  await side.getByLabel('Exit expanded view').click();
  assert(await page.locator('#mtabs').isVisible());
  assert(await page.locator('#dock').isVisible());
  await page.setViewportSize({ width: 1600, height: 800 });
  await page.locator('#body').evaluate(el => el.style.setProperty('--sdw', '720px'));
  await shot('wide-custom');
  await soundTabs.getByRole('tab', { name: 'Discord sounds' }).click();
  await side.locator('.dsnote').waitFor();
  await shot('wide-discord');
  await soundTabs.getByRole('tab', { name: 'My soundboards' }).click();
  await page.locator('#body').evaluate(el => el.style.removeProperty('--sdw'));
  await page.setViewportSize({ width: 1366, height: 800 });
  // The clip editor uses the same timeline with multiple synchronized speaker tracks.
  const clip = { id: 42, name: 'Timeline test', len: 2000, tracks: [{ uid: '1', name: 'A' }, { uid: '2', name: 'B' }],
    edit: { start: 0, end: 2, t: { 1: { vol: 1 }, 2: { vol: 1 } } } };
  await page.route('**/clips?g=*', route => route.fulfill({ json: { list: [clip] } }));
  await page.route('**/clips/42', route => route.fulfill({ json: clip }));
  await page.route('**/clips/42/peaks/*', route => route.fulfill({ json: Array(600).fill(40) }));
  await page.route('**/clips/42/t/*', route => route.fulfill({ body: tone, contentType: 'audio/wav' }));
  await page.click('#stabs [data-key=clips]');
  await page.locator('.cap').getByText('Edit', { exact: true }).click();
  await waveform.first().click();
  assert.deepEqual(await waveform.locator('i').evaluateAll(nodes => nodes.map(n => Math.round(parseFloat(n.style.left)))), [50, 50]);
  const starts = dialog.getByRole('slider', { name: 'Trim start' });
  await starts.first().press('ArrowRight');
  assert.deepEqual(await starts.evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-valuenow'))), ['0.05', '0.05']);
  await starts.last().press('End');
  assert.equal(await starts.first().getAttribute('aria-valuenow'), '1.8');
  await page.keyboard.press('Escape');
  for (const width of [1366, 981, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const nav = width > 980 ? '#stabs' : '#mtabs';
    const tabs = page.locator(nav + ' button');
    assert.equal(await tabs.count(), width > 980 ? 9 : 11);
    for (const tab of await tabs.all()) {
      const key = await tab.getAttribute('data-key');
      await tab.click();
      await page.waitForTimeout(150);
      assert.equal(await tab.getAttribute('aria-selected'), 'true');
      assert.equal(await page.locator(nav + ' .on').count(), 1);
      const panel = page.locator('#' + await tab.getAttribute('aria-controls'));
      assert(await panel.isVisible());
      if (key !== 'room' && key !== 'channels') assert.equal(await panel.getAttribute('data-tab'), key);
      if (key === 'tts' && width === 1366) {
        const draft = page.locator('#ttsin');
        assert.equal(await draft.inputValue(), '');
        assert.equal(await page.getByText(/^Saved phrases/).count(), 0);
        await draft.fill('account phrase');
        await page.click('[aria-label="Save phrase"]');
        await draft.fill('unsaved text');
        await page.locator('#side summary').click();
        const engine = page.getByLabel('Speech engine');
        assert.equal(await engine.inputValue(), 'edge');
        await engine.selectOption('qwen');
        assert.equal(await draft.getAttribute('maxlength'), '100');
        assert.match(await page.locator('option[value=ryan]').innerText(), /English only/);
        await page.getByLabel('Voice', { exact: true }).selectOption('noesis-fil');
        assert.equal(await draft.getAttribute('maxlength'), '50');
        assert.match(await page.locator('option[value=noesis-fil]').innerText(), /Tagalog \/ Taglish/);
        await page.getByLabel('Voice', { exact: true }).selectOption('ryan');
        assert.equal(await draft.getAttribute('maxlength'), '100');
        if (process.env.VL_TEST_SPEECH_CANCEL) {
          const bar = page.locator('.speechStatus progress');
          const cancel = page.getByRole('button', { name: 'Cancel generation' });
          for (const name of ['Preview', 'Speak in room', 'Add to soundboard']) {
            if (name === 'Add to soundboard') page.once('dialog', d => d.accept('Cancelled sound'));
            await page.getByRole('button', { name, exact: true }).click();
            await page.waitForFunction(() => document.querySelector('.speechStatus progress')?.value >= 2);
            assert.equal(await bar.getAttribute('max'), '4');
            await cancel.click();
            await bar.waitFor({ state: 'hidden' });
            assert(await page.getByRole('button', { name: 'Preview', exact: true }).isEnabled());
            assert(await page.locator('.speechPreview').isHidden());
          }
          const sounds = await page.evaluate(async () => (await fetch('/api/bots/1/sounds')).json());
          assert(!sounds.some(s => s.name === 'Cancelled sound'));
          console.log('Cancelled preview, room speech, and soundboard generation');
        }
        await engine.selectOption('remote');
        assert.equal(await page.getByLabel('Voice', { exact: true }).inputValue(), 'ryan');
        // Hold the response until we have checked the busy state and keyboard shortcut.
        let release, previews = 0;
        const ready = new Promise(resolve => { release = resolve; });
        await page.route('**/api/tts/preview', async route => {
          previews++;
          assert.equal(route.request().postDataJSON().engine, 'remote');
          assert.equal(route.request().postDataJSON().voice, 'ryan');
          await ready;
          const body = Buffer.alloc(8044, 128);
          body.write('RIFF'); body.writeUInt32LE(8036, 4); body.write('WAVEfmt ', 8);
          body.writeUInt32LE(16, 16); body.writeUInt16LE(1, 20); body.writeUInt16LE(1, 22);
          body.writeUInt32LE(8000, 24); body.writeUInt32LE(8000, 28);
          body.writeUInt16LE(1, 32); body.writeUInt16LE(8, 34);
          body.write('data', 36); body.writeUInt32LE(8000, 40);
          await route.fulfill({ contentType: 'audio/wav', body });
        });
        const preview = page.getByRole('button', { name: 'Preview', exact: true });
        await preview.click();
        await page.locator('.speechStatus progress').waitFor();
        assert(await preview.isDisabled());
        assert(await page.getByLabel('Save phrase').isDisabled());
        assert(await page.getByRole('button', { name: 'Speak in room' }).isDisabled());
        assert(await page.getByRole('button', { name: 'Add to soundboard' }).isDisabled());
        await draft.press('Control+Enter');
        release();
        await page.waitForFunction(() => document.querySelector('.speechPreview')?.duration === 1);
        assert.equal(previews, 1);
        assert(await preview.isEnabled());
        assert(await page.locator('.speechStatus').isHidden());
        assert(await page.locator('.speechPreview').isVisible());
        await engine.selectOption('edge');
        assert.equal(await draft.getAttribute('maxlength'), '500');
        await page.getByRole('button', { name: 'Taglish', exact: true }).click();
        const options = await page.getByLabel('Voice', { exact: true }).locator('option').allTextContents();
        assert(options.includes('Blessica · Tagalog / Taglish'));
        assert(options.includes('Angelo · Tagalog / Taglish'));
        assert(options.includes('Emma · Try Taglish'));
        assert(options.includes('Rosa · Philippine English'));
        await page.getByRole('button', { name: 'Auto', exact: true }).click();
        assert.equal(await draft.inputValue(), 'unsaved text');
        const me = await page.evaluate(async () => (await fetch('/api/me')).json());
        assert(me.id && me.created);
        const stored = await page.evaluate(() => ({ ...localStorage }));
        assert.deepEqual(JSON.parse(stored['vl.phr.' + me.id + '.' + me.created]), ['account phrase']);
        assert(!JSON.stringify(stored).includes('unsaved text'));
        await draft.fill('');
      }
      await shot(width + '-' + key);
      if (key === 'sounds') {
        assert(await page.locator('.toolHeading').evaluate(el => el.querySelector('.pri').offsetTop === el.querySelector('.danger').offsetTop), 'sound controls wrap');
        await page.getByRole('tab', { name: 'Discord sounds' }).click();
        assert(await page.getByRole('button', { name: 'Stop all', exact: true }).isVisible());
        await page.getByRole('tab', { name: 'My soundboards' }).click();
      }
      if (key === 'music') {
        // Exercise the active player without streaming any external media.
        await page.evaluate(() => window.panelSocket.dispatchEvent(new MessageEvent('message', {
          data: JSON.stringify({ t: 'queue', music: { label: 'VoiceLink demo track', dur: 195, pos: 42, vol: 0.8, repeat: 'one', queue: ['Another track'] } })
        })));
        await page.getByRole('button', { name: 'Back 10 seconds' }).waitFor();
        await shot(width + '-playing');
      }
      const issues = await page.evaluate(() => {
        const bad = [...document.querySelectorAll('html,#side,#room,#dock,#stabs button')].filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1);
        return bad.map(el => (el.id || el.tagName) + ' overflow ' + (el.scrollWidth - el.clientWidth));
      });
      for (const issue of issues) errors.push(width + ' ' + key + ' ' + issue);
    }
    console.log('Checked all tabs at ' + width + 'px');
  }
  const leave = page.locator('#dock [aria-label="Disconnect bot"]');
  await leave.click();
  await page.waitForSelector('[role=dialog]');
  await page.keyboard.press('Escape');
  await page.waitForSelector('[role=dialog]', { state: 'hidden' });
  assert(await leave.isEnabled());
  await leave.click();
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await page.click('#mtabs [data-key=room]');
  await page.waitForSelector('.welcome');
  await page.getByText('Browse channels').click();
  await page.waitForSelector('.chan');
  await page.setViewportSize({ width: 1366, height: 800 });
  await page.getByRole('button', { name: 'Admin', exact: true }).click();
  await page.getByText('No PC paired').waitFor();
  assert(await page.getByLabel('Remote Qwen pairing code').isVisible());
  assert(await page.getByRole('button', { name:'Test and save' }).isEnabled());
  assert.deepEqual(errors, []);
  console.log('Panel navigation, channel chat, dismissal and disconnect passed');
}
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try { await check(browser); } finally { await browser.close(); }
})();
