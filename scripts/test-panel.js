'use strict';
// Optional Chromium regression tests. Run through npm run test:demo -- --ui.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

async function check(browser) {
  const page = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 1366, height: 800 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('response', r => {
    if (r.status() >= 400 && !r.url().endsWith('/api/me')) errors.push(r.status() + ' ' + new URL(r.url()).pathname);
  });
  const shot = async name => {
    if (process.env.VL_SHOTS) await page.screenshot({ path: path.join(process.env.VL_SHOTS, name + '.png') });
  };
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
  const tone = require('node:child_process').execFileSync(process.env.FFMPEG || 'ffmpeg',
    ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=2', '-f', 'wav', 'pipe:1']);
  await page.locator('#side input[type=file]').setInputFiles({ name: 'TrimTest.wav', mimeType: 'audio/wav', buffer: tone });
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Trim audio').click();
  await dialog.getByLabel('Start seconds').fill('0.5');
  await dialog.getByLabel('End seconds').fill('1.5');
  await dialog.getByText('Preview', { exact: true }).click();
  await dialog.getByText('Stop preview').click();
  await dialog.getByRole('button', { name: 'Add sound' }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Edit TrimTest').click();
  await dialog.getByText('Trim audio').click();
  const duration = Number(await dialog.getByLabel('End seconds').inputValue());
  assert(Math.abs(duration - 1) < 0.005, 'trimmed upload duration ' + duration);
  await dialog.getByLabel('End seconds').fill('0.4');
  await dialog.getByText('Save', { exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByLabel('Edit TrimTest').click();
  await dialog.getByText('Trim audio').click();
  const edited = Number(await dialog.getByLabel('End seconds').inputValue());
  assert(Math.abs(edited - 0.4) < 0.005, 'edited duration ' + edited);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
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
        const me = await page.evaluate(async () => (await fetch('/api/me')).json());
        assert(me.id && me.created);
        const stored = await page.evaluate(() => ({ ...localStorage }));
        assert.deepEqual(JSON.parse(stored['vl.phr.' + me.id + '.' + me.created]), ['account phrase']);
        assert(!JSON.stringify(stored).includes('unsaved text'));
        await draft.fill('');
      }
      await shot(width + '-' + key);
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
  assert.deepEqual(errors, []);
  console.log('Panel navigation, channel chat, dismissal and disconnect passed');
}
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try { await check(browser); } finally { await browser.close(); }
})();
