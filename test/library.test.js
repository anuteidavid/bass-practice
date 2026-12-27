// Every tab that comes with the app must open, and its bars must be full.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as at from '../vendor/alphatab/alphaTab.min.mjs';
const dir = new URL('../tabs/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', dir)));
test('the index lists every tab', () => assert.equal(readdirSync(dir).filter(f => f.endsWith('.alphatex')).length, index.length));
for (const t of index) test(t.title, () => {
  const imp = new at.importer.AlphaTexImporter();
  imp.initFromString(readFileSync(new URL(`${t.id}.alphatex`, dir), 'utf8'), new at.Settings());
  const s = imp.readScore();
  assert.equal(s.masterBars.length, t.bars);
  for (const track of s.tracks) for (const bar of track.staves[0].bars) {
    const len = bar.voices[0].beats.reduce((n, b) => n + b.playbackDuration, 0), want = bar.masterBar.calculateDuration();
    assert.ok(Math.abs(len - want) < 2, `${track.name} bar ${bar.index + 1}: ${len} of ${want}`);
  }
  for (const bar of s.tracks[0].staves[0].bars) for (const b of bar.voices[0].beats) for (const n of b.notes) assert.ok(n.fret <= 17);
});
