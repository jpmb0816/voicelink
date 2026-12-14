// Player: per-user ring buffers at 48k, resampled to context rate, mixed with per-user gain.
const SR = 48000;
class Player extends AudioWorkletProcessor {
  constructor() {
    super();
    this.s = new Map(); this.vol = {}; this.step = SR / sampleRate;
    this.port.onmessage = ({ data }) => {
      if (data.vol) { this.vol = data.vol; return; }
      if (data.clear) { this.s.clear(); return; }
      let st = this.s.get(data.i);
      if (!st) { st = { b: new Float32Array(SR), w: 0, r: 0, on: false }; this.s.set(data.i, st); }
      const d = data.d, N = st.b.length;
      for (let k = 0; k < d.length; k++) st.b[(st.w + k) % N] = d[k] / 32768;
      st.w += d.length; st.last = currentTime;
      const fill = st.w - st.r;
      if (fill > SR * 0.3) st.r = st.w - SR * 0.08; // cap latency
    };
  }
  process(_, outs) {
    const L = outs[0][0], R = outs[0][1] || L, n = L.length;
    L.fill(0);
    for (const [i, st] of this.s) {
      if (currentTime - (st.last || 0) > 5) { this.s.delete(i); continue; }
      const fill = st.w - st.r;
      if (!st.on) { if (fill < 1920) continue; st.on = true; }
      const g = this.vol[i] ?? 1, N = st.b.length;
      for (let k = 0; k < n; k++) {
        if (st.w - st.r < 2) { st.on = false; break; }
        const p = Math.floor(st.r), f = st.r - p;
        L[k] += (st.b[p % N] * (1 - f) + st.b[(p + 1) % N] * f) * g;
        st.r += this.step;
      }
    }
    if (R !== L) R.set(L);
    return true;
  }
}
// Mic: resample input to 48k, emit 960-sample Int16 frames + RMS.
class Mic extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(960); this.n = 0; this.pos = 0; this.step = sampleRate / SR; this.prev = 0; }
  process(ins) {
    const x = ins[0] && ins[0][0]; if (!x) return true;
    // linear resample x (sampleRate) -> 48k
    while (this.pos < x.length) {
      const p = Math.floor(this.pos), f = this.pos - p;
      const a = p === 0 && f < 0 ? this.prev : x[p], b = p + 1 < x.length ? x[p + 1] : x[p];
      this.buf[this.n++] = a * (1 - f) + b * f;
      this.pos += this.step;
      if (this.n === 960) {
        const out = new Int16Array(960); let sum = 0;
        for (let k = 0; k < 960; k++) { const v = Math.max(-1, Math.min(1, this.buf[k])); sum += v * v; out[k] = v * 32767; }
        this.port.postMessage({ pcm: out.buffer, rms: Math.sqrt(sum / 960) }, [out.buffer]);
        this.n = 0;
      }
    }
    this.pos -= x.length; this.prev = x[x.length - 1];
    return true;
  }
}
registerProcessor('vl-player', Player);
registerProcessor('vl-mic', Mic);
