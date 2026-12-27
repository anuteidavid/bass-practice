import { midiToHz } from '../js/dsp.js';

export const SR = 48000;
let seed = 1;
export const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 * 2 - 1;

// Decaying harmonics plus a short click, close to a plucked bass string.
// `fundamental` below 1 imitates a small microphone that loses the low end.
export function pluck(out, at, midi, { amp = 0.3, fundamental = 1, length = 1 } = {}) {
  const f = midiToHz(midi), start = Math.round(at * SR);
  const phases = Array.from({ length: 12 }, () => rnd() * Math.PI);
  for (let i = 0; i < length * SR && start + i < out.length; i++) {
    const t = i / SR;
    let v = 0;
    for (let h = 1; h <= 12; h++) v += (h === 1 ? fundamental : 1) / h * Math.exp(-t * (1 + h * 0.9)) * Math.sin(2 * Math.PI * f * h * t + phases[h - 1]);
    v *= Math.min(1, t / 0.002, (length - t) / 0.1); // fade out, so the end of a note isn't a click
    v += rnd() * 0.5 * Math.exp(-t / 0.004);
    out[start + i] += v * amp;
  }
}
export const damp = (out, at) => { for (let i = Math.round((at - 0.015) * SR); i < out.length; i++) out[i] *= Math.exp(-(i / SR - at + 0.015) / 0.01); };

