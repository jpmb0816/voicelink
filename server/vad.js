// Silero VAD (AI speech detector, models/silero_vad.onnx). One small state per speaker; runs only on audible frames.
const path = require('path');
let ort = null, sess = null;
try { ort = require('onnxruntime-node'); ort.InferenceSession.create(path.join(__dirname, '../models/silero_vad.onnx'), { intraOpNumThreads: 1, interOpNumThreads: 1 })
  .then((s) => { sess = s; }).catch((e) => console.warn('Silero VAD unavailable:', e.message)); } catch { /* optional dependency */ }
const SR = ort ? new ort.Tensor('int64', BigInt64Array.from([16000n]), []) : null;

class Vad { // feed 48 kHz mono Int16 frames; .prob = latest speech probability (0..1)
  constructor() { this.buf = new Float32Array(0); this.ctx = new Float32Array(64); this.state = null; this.busy = false; this.prob = 0; }
  static ready() { return !!sess; }
  push(mono48, n) {
    if (!sess) return;
    const add = new Float32Array(Math.floor(n / 3));
    for (let i = 0; i < add.length; i++) add[i] = (mono48[i * 3] + mono48[i * 3 + 1] + mono48[i * 3 + 2]) / 98304; // 48k->16k, scale to -1..1
    const b = new Float32Array(this.buf.length + add.length); b.set(this.buf); b.set(add, this.buf.length); this.buf = b;
    if (this.buf.length < 512 || this.busy) { if (this.buf.length > 2048) this.buf = this.buf.slice(-512); return; }
    const chunk = this.buf.slice(0, 512); this.buf = this.buf.slice(512);
    const inp = new Float32Array(576); inp.set(this.ctx); inp.set(chunk, 64); this.ctx = chunk.slice(-64);
    this.state ||= new ort.Tensor('float32', new Float32Array(256), [2, 1, 128]);
    this.busy = true;
    sess.run({ input: new ort.Tensor('float32', inp, [1, 576]), state: this.state, sr: SR })
      .then((o) => { this.prob = o.output.data[0]; this.state = o.stateN; }).catch(() => {}).finally(() => { this.busy = false; });
  }
}
module.exports = { Vad };
