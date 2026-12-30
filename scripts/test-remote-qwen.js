'use strict';
// Pass a directory with all 3 GGUFs and the path to the native worker.
// This runs just on loopback and never writes to a live VoiceLink profile.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { buffer } = require('node:stream/consumers');
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'vl-remote-'));
process.env.VL_DATA = dir;
const { start } = require('../remote-qwen/server');
const tts = require('../server/tts');
const { remote } = tts;
const express = require('express');
const app = express();
app.use(express.json());
const pass = (_,res,next) => next();
remote.routes(app,pass,pass,fn => (req,res) => Promise.resolve().then(()=>fn(req,res)).catch(e=>res.status(400).json({error:e.message})));
async function test() {
  const models = path.resolve(process.argv[2]);
  for (const f of fs.readdirSync(models).filter(f=>f.endsWith('.gguf') && !f.includes('*'))) fs.symlinkSync(path.join(models,f),path.join(dir,f));
  const pc = await start(dir,path.resolve(process.argv[3]),'127.0.0.1',0);
  const web = app.listen(0,'127.0.0.1');
  await require('events').once(web,'listening');
  try {
    const url = 'http://127.0.0.1:'+web.address().port+'/api/admin/remote-qwen';
    const call = (code,method='PUT')=>fetch(url,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify({code})});
    const code = pc.code('127.0.0.1');
    const cfg = remote.parse(code);
    await assert.rejects(remote.request({...cfg,pin:'wrong'},{type:'check'}), /certificate/);
    assert.equal((await call(code.slice(0,-1)+(code.endsWith('a')?'b':'a'))).status,400);
    const pair=await call(code);
    assert.deepEqual(await pair.json(),{address:'127.0.0.1'});
    assert.equal((await call('')).status,200);
    console.log('Pairing, pin and token checks passed');
    const opts={engine:'remote',voice:'noesis-fil'};
    const phrase='Tara, join ka na!';
    await assert.rejects(tts.synth('x'.repeat(51),opts),/50 characters/);
    const stop = tts.synth('Cancel this request',opts);
    setTimeout(()=>tts.jobs.stop(opts),300);
    await assert.rejects(stop,/cancelled/);
    await new Promise(r=>setTimeout(r,600));
    const run=async text=> {
      const begin=Date.now();
      const result=await tts.synth(text,opts);
      const wav=await buffer(result.stream);
      assert.equal(wav.toString('ascii',0,4),'RIFF');
      console.log(result.voice, wav.length, Date.now()-begin+'ms');
      return wav;
    };
    const first=await run(phrase);
    assert.deepEqual(first,await run(phrase));
    await run('Kumusta ka?');
    opts.voice='aiden'; await run('Hello!');
    assert.equal((await call('','DELETE')).status,200);
    assert.equal(remote.configured(),null);
    console.log('Cancel, speech, cache, warm worker, model switch and unpair passed');
  } finally { pc.close(); web.close(); }
}
test().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.rmSync(dir,{recursive:true,force:true}));
