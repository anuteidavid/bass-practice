import test from 'node:test';
import assert from 'node:assert/strict';
import { Decimator, detectPitch, hzToMidi } from '../js/dsp.js';
import { SR, rnd, pluck } from './signals.js';

function pitchAt(signal, from) {
  const d = new Decimator(SR), low = d.push(signal, []);
  const s = Math.round(from * SR / 4);
  return detectPitch(Float32Array.from(low.slice(s, s + 1024)), SR / 4);
}

for (const fundamental of [1, 0.15]) test(`every note on a 24-fret five-string, fundamental x${fundamental}`, () => {
  for (let midi = 23; midi <= 67; midi++) {
    const x = new Float32Array(SR * 0.3);
    pluck(x, 0, midi, { fundamental });
    const p = pitchAt(x, 0.15);
    assert.ok(p, `midi ${midi} not found`);
    const cents = (hzToMidi(p.hz) - midi) * 100;
    assert.ok(Math.abs(cents) < 6, `midi ${midi} off by ${cents.toFixed(1)} cents`);
  }
});

test('silence and noise give no pitch', () => {
  assert.equal(detectPitch(new Float32Array(1024), 12000), null);
  assert.equal(detectPitch(Float32Array.from({ length: 1024 }, rnd), 12000), null);
});

