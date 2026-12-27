import test from 'node:test';
import assert from 'node:assert/strict';
import { OnsetDetector, median, spread } from '../js/dsp.js';
import { SR, pluck, damp } from './signals.js';

for (const [name, midis, gap] of [
  ['eighths at 120 on low B', [23], 0.25],
  ['sixteenths at 120 on low E', [28], 0.125],
  ['a moving line', [28, 35, 40, 38, 33, 23, 30, 43], 0.25],
]) test(`plucks timed within 4 ms: ${name}`, () => {
  const n = 24, x = new Float32Array(Math.round((n * gap + 1.5) * SR));
  for (let i = 0; i < n; i++) {
    if (i) damp(x, 0.2 + i * gap);
    pluck(x, 0.2 + i * gap, midis[i % midis.length], { amp: 0.2 + 0.12 * ((i * 7) % 5) / 5 });
  }
  const det = new OnsetDetector(SR), hits = [];
  for (let i = 0; i < x.length; i += 1024) hits.push(...det.push(x.subarray(i, i + 1024), i / SR));
  const missed = Array.from({ length: n }, (_, i) => i).filter(i => !hits.some(h => Math.abs(h.time - (0.2 + i * gap)) < 0.03));
  assert.ok(missed.length <= 1, `missed ${missed}`);
  assert.equal(hits.length, n - missed.length, 'extra hits');
  for (const h of hits) {
    const i = Math.round((h.time - 0.2) / gap), off = h.time - 0.2 - i * gap;
    assert.ok(Math.abs(off) < 0.004, `hit ${i} off by ${(off * 1000).toFixed(1)} ms`);
  }
});

test('median and spread', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.ok(Math.abs(spread([10, 20]) - 7.071) < 0.01);
});

