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

// Returns mp3 Readable
async function synth(text, { lang = 'auto', voice, rate = 0 } = {}) {
  text = String(text || '').trim().slice(0, 500);
  if (!text) throw new Error('Empty text');
  const l = lang === 'auto' ? detect(text) : VOICES[lang] ? lang : 'en';
  const v = ALL.has(voice) ? voice : VOICES[l][0];
  const r = Math.max(-50, Math.min(50, Number(rate) | 0));
  const tts = new MsEdgeTTS();
  await tts.setMetadata(v, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
  const { audioStream } = tts.toStream(esc(text), { rate: `${r >= 0 ? '+' : ''}${r}%` });
  audioStream.on('close', () => tts.close());
  return { stream: audioStream, lang: l, voice: v };
}
module.exports = { synth, VOICES, detect };
