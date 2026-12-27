'use strict';
// Run the real server and smoke suite against disposable storage. Only Discord is simulated.
const fs = require('node:fs');
const path = require('node:path');
const { fork } = require('node:child_process');

if (process.argv[2] === '--fixture' && process.send) {
  const { setSetting, enc } = require('../server/db');
  const { DemoBot } = require('../server/demo');
  const start = DemoBot.prototype.start;
  DemoBot.prototype.start = function () {
    start.call(this);
    setSetting('app_oauth_' + this.id, enc('test-only'));
    const guilds = this.guilds().map(({ id, name }) => [id, {
      id, name, iconURL: () => null, members: { cache: new Map(), fetch: async () => null },
      channels: { cache: new Map() }, voiceStates: { cache: new Map() }
    }]);
    this.client = { isReady: () => true, guilds: { cache: new Map(guilds) },
      user: { id: '100000000000000009', displayAvatarURL: () => null } };
  };
  global.fetch = async (url) => {
    if (url === 'https://discord.com/api/oauth2/token') return Response.json({ error: 'invalid_grant' }, { status: 400 });
    throw new Error('Unexpected network request in demo test');
  };
  require('../server/index');
} else {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'vl-test-'));
  const env = { ...process.env, HOST: '127.0.0.1', PORT: String(40000 + Math.floor(Math.random() * 20000)),
    VL_DATA: dir, VL_USER: 'demo', VL_PASS: 'demo1234', VL_GUILD: '901', VL_BOT: '1', VL_TEST_FIXTURE: '1', DEMO: '1' };
  const server = fork(__filename, ['--fixture'], { env, stdio: ['ignore', 'pipe', 'inherit', 'ipc'] });
  process.exitCode = 1;
  const timeout = setTimeout(() => server.kill(), 20000);
  server.stdout.on('data', (chunk) => {
    const url = /VoiceLink on (https?:\/\/127\.0\.0\.1:\d+)/.exec(chunk.toString())?.[1];
    if (!url) return;
    clearTimeout(timeout);
    env.VL_URL = url;
    const smoke = fork(path.join(__dirname, 'test.js'), [], { env });
    smoke.on('exit', (code) => {
      if (code === 0 && process.argv.includes('--ui')) {
        const ui = fork(path.join(__dirname, 'test-panel.js'), [], { env });
        ui.on('exit', finish);
      } else finish(code);
    });
  });
  function finish(code) {
    process.exitCode = code ?? 1;
    server.kill();
  }
  server.on('exit', () => {
    clearTimeout(timeout);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
}
