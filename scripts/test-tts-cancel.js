'use strict';
// Test Edge cancellation without sending text to Microsoft.
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { buffer } = require('node:stream/consumers');
const { MsEdgeTTS } = require('msedge-tts');
const { jobs, synth } = require('../server/tts');
let input, closed = 0;
MsEdgeTTS.prototype.setMetadata = async () => {};
MsEdgeTTS.prototype.toStream = () => ({ audioStream: input = new PassThrough() });
MsEdgeTTS.prototype.close = () => { closed++; input?.destroy(); };

async function test() {
  const run = (item) => jobs.context.run({ session: 'mine' }, () => synth('Hello', item));
  const item = {};
  const r = await run(item);
  const reading = buffer(r.stream);
  input.write('part');
  assert.equal(jobs.status('mine').value, 2);
  assert.equal(jobs.status('other'), null);
  assert.equal(jobs.cancel('other', jobs.status('mine').id), false);
  assert.equal(jobs.cancel('mine', jobs.status('mine').id), true);
  await assert.rejects(reading, /cancelled/);
  assert.equal(jobs.status('mine'), null);
  assert.ok(closed);
  const ok = await run({});
  input.end('complete');
  assert.equal((await buffer(ok.stream)).toString(), 'complete');
  MsEdgeTTS.prototype.setMetadata = () => new Promise(() => {});
  const connecting = run(item);
  jobs.stop(item);
  await assert.rejects(connecting, /cancelled/);
  assert.equal(jobs.status('mine'), null);
  console.log('Edge connection cancellation, stream cancellation and retry passed');
}
test().catch(err => { console.error(err); process.exitCode = 1; });
