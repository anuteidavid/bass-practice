import test from 'node:test';
import assert from 'node:assert/strict';
import { align, RATE } from '../js/align.js';

let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const RIFFS = [[28, 28, 31, 33, 35, 33, 31, 28], [36, 36, 35, 33, 36, 40, 36, 35], [26, 26, 38, 26, 33, 31, 30, 26], [31, 35, 38, 35, 31, 30, 28, 26]];
const FORM = [0, 0, 1, 2, 0, 3, 1, 2, 0, 0, 3, 3, 1, 2, 0, 1];

function song(withBand, pick = i => FORM[i]) {
  const bars = Array.from({ length: 17 }, (_, i) => i * 2), bass = [], others = []; // written at 120
  for (let b = 0; b < 16; b++) {
    RIFFS[pick(b)].forEach((midi, i) => bass.push({ bar: b, part: i / 8, midi, from: b * 2 + i / 4, to: b * 2 + (i + 1) / 4 }));
    if (withBand) for (const k of [0, 7, 15]) for (const h of [0, 1]) others.push({ bar: b, part: h / 2, midi: RIFFS[pick(b)][h * 4] + 24 + k, from: b * 2 + h, to: b * 2 + h + 1 });
  }
  return { bars, bass, others };
}
// Plays the song at another tempo that wanders, after an intro, with drums and noise.
function record(tab, { bpm, intro }) {
  const real = [intro];
  for (let b = 0; b < 16; b++) real.push(real[b] + 240 / bpm * (1 + 0.04 * Math.sin(b / 2)));
  const pcm = new Float32Array(Math.round((real[16] + 3) * RATE));
  const when = n => real[n.bar] + (real[n.bar + 1] - real[n.bar]) * n.part;
  for (const n of [...tab.bass, ...tab.others]) {
    const s = Math.round((when(n) + (rnd() - 0.5) * 0.02) * RATE), len = (n.to - n.from) * 120 / bpm * RATE, f = 440 * 2 ** ((n.midi - 69) / 12);
    for (let i = 0; i < len; i++) { const t = i / RATE; let v = 0; for (let h = 1; h < 7; h++) v += Math.sin(2 * Math.PI * f * h * t) / h * Math.exp(-t * h); pcm[s + i] += v * 0.12 * Math.min(1, i / 30, (len - i) / 200); }
  }
  for (let b = 0; b < 16; b++) for (let k = 0; k < 8; k++) { const s = Math.round((real[b] + (real[b + 1] - real[b]) * k / 8) * RATE); for (let i = 0; i < 700; i++) pcm[s + i] += (rnd() - 0.5) * 0.4 * Math.exp(-i / 150); }
  for (let i = 0; i < intro * RATE - 500; i++) pcm[i] += Math.sin(i * 2 * Math.PI * 330 / RATE) * 0.1;
  for (let i = 0; i < pcm.length; i++) pcm[i] += (rnd() - 0.5) * 0.02;
  return { pcm, real };
}
for (const [name, band, opts] of [['bass-only tab, slower, long intro', false, { bpm: 97, intro: 7.3 }], ['full tab, faster', true, { bpm: 138, intro: 2.1 }]]) test(name, () => {
  const tab = song(band), { pcm, real } = record(tab, opts), r = align(pcm, tab);
  const off = r.times.map((t, i) => (t - real[i]) * 1000), abs = off.map(Math.abs).sort((a, b) => a - b);
  if (process.env.SHOW) console.log(name, off.map(o => o.toFixed(0)).join(' '));
  assert.ok(abs[8] < 15 && abs[14] < 40, `errors ${off.map(o => o.toFixed(0))}`);
});
test('a different song scores clearly lower', () => {
  const { pcm } = record(song(false), { bpm: 100, intro: 1 });
  const other = song(false, i => (i * 7 + 3) % 4);
  other.bass.forEach((n, i) => { n.midi = 29 + (i * i * 5 + 3 * i) % 13; });
  const r = align(pcm, other);
  assert.ok(r.confidence < 0.25, `confidence ${r.confidence}`);
});
