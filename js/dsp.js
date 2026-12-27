// Pure signal processing: no browser APIs, so it can be tested in Node.

export const midiToHz = (m, a4 = 440) => a4 * 2 ** ((m - 69) / 12);
export const hzToMidi = (f, a4 = 440) => 69 + 12 * Math.log2(f / a4);

// Low-pass then keep every 4th sample. Bass fundamentals sit below 400 Hz,
// so this makes pitch detection cheap without losing anything useful.
export class Decimator {
  constructor(sampleRate, factor = 4, cutoff = 900) {
    this.factor = factor;
    this.phase = 0;
    const w = 2 * Math.PI * cutoff / sampleRate, cos = Math.cos(w);
    this.stages = [0.541, 1.307].map(q => {
      const alpha = Math.sin(w) / (2 * q), a0 = 1 + alpha;
      return { b: (1 - cos) / 2 / a0, a1: -2 * cos / a0, a2: (1 - alpha) / a0, x1: 0, x2: 0, y1: 0, y2: 0 };
    });
  }
  push(input, out) {
    for (let x of input) {
      for (const s of this.stages) {
        const y = s.b * (x + 2 * s.x1 + s.x2) - s.a1 * s.y1 - s.a2 * s.y2;
        s.x2 = s.x1; s.x1 = x; s.y2 = s.y1; s.y1 = y;
        x = y;
      }
      if (this.phase === 0) out.push(x);
      this.phase = (this.phase + 1) % this.factor;
    }
    return out;
  }
}

// YIN pitch detection. Returns { hz, clarity } or null.
export function detectPitch(buf, sampleRate, { minHz = 27, maxHz = 420, threshold = 0.15 } = {}) {
  const maxTau = Math.min(Math.ceil(sampleRate / minHz), buf.length >> 1);
  const minTau = Math.max(2, Math.floor(sampleRate / maxHz));
  const window = buf.length - maxTau - 1;
  const d = new Float32Array(maxTau + 1);
  d[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let i = 0; i < window; i++) {
      const diff = buf[i] - buf[i + tau];
      sum += diff * diff;
    }
    running += sum;
    d[tau] = running ? sum * tau / running : 1;
  }
  for (let tau = minTau; tau < maxTau; tau++) {
    if (d[tau] >= threshold) continue;
    while (tau + 1 < maxTau && d[tau + 1] < d[tau]) tau++;
    const a = d[tau - 1], b = d[tau], c = d[tau + 1], den = a - 2 * b + c;
    const exact = tau + (den ? (a - c) / (2 * den) : 0);
    return { hz: sampleRate / exact, clarity: 1 - b };
  }
  return null;
}

// Finds plucks. Works on the brightness of the attack rather than loudness,
// because a ringing low B swamps any loudness change from the next note.
export class OnsetDetector {
  constructor(sampleRate, { ratio = 1.5, floor = 0.004, refractory = 0.075 } = {}) {
    Object.assign(this, { sampleRate, ratio, floor, refractory });
    this.hop = Math.round(sampleRate * 0.002);
    this.coef = Math.exp(-2 * Math.PI * 500 / sampleRate);
    this.release = Math.exp(-0.002 / 0.07);
    this.held = 0; this.peak = 0; this.count = 0; this.peakAt = 0;
    this.lp = 0; this.last = -Infinity; this.history = [0, 0, 0, 0];
  }
  // `time` is the time of the first sample. Returns [{ time, level }].
  push(input, time) {
    const found = [];
    for (let i = 0; i < input.length; i++) {
      this.lp = input[i] * (1 - this.coef) + this.lp * this.coef;
      const v = Math.abs(input[i] - this.lp);
      if (v > this.peak) { this.peak = v; this.peakAt = time + i / this.sampleRate; }
      if (++this.count < this.hop) continue;
      const before = this.history[0];
      if (this.peak > this.floor && this.peak > before * this.ratio && this.peakAt - this.last > this.refractory) {
        this.last = this.peakAt;
        found.push({ time: this.peakAt, level: this.peak });
      }
      this.held = Math.max(this.peak, this.held * this.release);
      this.history.shift(); this.history.push(this.held);
      this.peak = 0; this.count = 0;
    }
    return found;
  }
}

export const median = a => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const spread = a => {
  if (a.length < 2) return 0;
  const mean = a.reduce((x, y) => x + y, 0) / a.length;
  return Math.sqrt(a.reduce((x, y) => x + (y - mean) ** 2, 0) / (a.length - 1));
};
