'use strict';
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');

const VOICES = {
  en: ['en-US-AvaMultilingualNeural', 'en-US-AndrewMultilingualNeural', 'en-US-EmmaMultilingualNeural', 'en-US-BrianMultilingualNeural', 'en-PH-RosaNeural', 'en-PH-JamesNeural', 'en-GB-SoniaNeural', 'en-GB-RyanNeural', 'en-US-AriaNeural', 'en-US-JennyNeural', 'en-US-GuyNeural', 'en-US-ChristopherNeural', 'en-AU-NatashaNeural', 'en-AU-WilliamNeural'],
  tl: ['fil-PH-BlessicaNeural', 'fil-PH-AngeloNeural', 'en-US-AvaMultilingualNeural', 'en-US-AndrewMultilingualNeural', 'en-US-EmmaMultilingualNeural', 'en-US-BrianMultilingualNeural'],
  taglish: ['fil-PH-BlessicaNeural', 'fil-PH-AngeloNeural', 'en-US-AvaMultilingualNeural', 'en-US-AndrewMultilingualNeural', 'en-US-EmmaMultilingualNeural', 'en-US-BrianMultilingualNeural', 'en-PH-RosaNeural', 'en-PH-JamesNeural', 'de-DE-SeraphinaMultilingualNeural', 'fr-FR-RemyMultilingualNeural'],
};
const ALL = new Set(Object.values(VOICES).flat());
const TL = new Set('ang ng mga sa si ni ko mo ka siya tayo kami kayo sila ako ikaw po opo hindi oo na pa lang naman rin talaga kasi pero ito iyan yan yun dito diyan doon saan bakit paano ano sino kailan gusto ayaw kain tara salamat kumusta kamusta mahal ganda pogi sige ba nga muna naku grabe sobra lahat wala meron anong yung nang pag para kung tapos ngayon bukas kahapon'.split(' '));

function detect(text) {
  const w = text.toLowerCase().match(/[a-zñ]+/g) || [];
  if (!w.length) return 'en';
  const r = w.filter((x) => TL.has(x)).length / w.length;
  return r > 0.45 ? 'tl' : r > 0.15 ? 'taglish' : 'en';
}
const esc = (s) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]);

const qwen = require('./qwen');
const remote = require('./remote-tts');
const jobs = require('./speech-jobs');
async function synth(text, options = {}) {
  const { engine = 'edge', lang = 'auto', voice, rate = 0 } = options;
  text = String(text || '').trim().slice(0, 500);
  if (!text) throw new Error('Empty text');
  const job = jobs.start(options);
  let streaming = false;
  try {
    job.signal.throwIfAborted();
    if (engine === 'remote') return await remote.synth(text, voice || 'aiden', job);
    if (engine === 'qwen') return await qwen.synth(text, voice || 'aiden', job);
    const result = await edge(text, engine, lang, voice, rate, job);
    result.stream.once('close', job.finish);
    streaming = true;
    return result;
  } finally { if (!streaming) job.finish(); }
}
async function edge(text, engine, lang, voice, rate, job) {
  if (engine !== 'edge') throw new Error('Unknown speech engine.');
  const l = lang === 'auto' ? detect(text) : VOICES[lang] ? lang : 'en';
  const v = ALL.has(voice) ? voice : VOICES[l][0];
  const r = Math.max(-50, Math.min(50, Number(rate) | 0));
  const tts = new MsEdgeTTS();
  job.report('Connecting to Edge', 0, 3);
  const { signal } = job;
  const { promise, reject } = Promise.withResolvers();
  let stream;
  const cancel = () => {
    reject(signal.reason);
    stream?.destroy(signal.reason);
    tts.close();
  };
  signal.addEventListener('abort', cancel, { once: true });
  const close = () => { signal.removeEventListener('abort', cancel); tts.close(); };
  try {
    await Promise.race([tts.setMetadata(v, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3), promise]);
    signal.throwIfAborted();
    job.report('Generating speech', 1, 3);
    const { audioStream } = tts.toStream(esc(text), { rate: `${r >= 0 ? '+' : ''}${r}%` });
    stream = new (require('node:stream').PassThrough)();
    stream.once('close', close);
    audioStream.once('error', err => stream.destroy(err));
    audioStream.once('data', () => job.report('Receiving audio', 2, 3));
    audioStream.once('end', () => job.report('Audio ready', 3, 3));
    audioStream.pipe(stream);
    return { stream, lang: l, voice: v };
  } catch (err) { close(); throw err; }
}
module.exports = { synth, VOICES, detect, qwen, remote, jobs };
