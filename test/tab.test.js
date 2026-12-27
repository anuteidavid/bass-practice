import test from 'node:test';
import assert from 'node:assert/strict';
import * as at from '../vendor/alphatab/alphaTab.core.min.mjs';
import { textToTex } from '../js/tabtext.js';
import { buildTimeline, bassTrack, nominalTimes, tickToTime, timeToTick } from '../js/timeline.js';
import { EXAMPLE } from './example.js';

export const parse = tex => { const i = new at.importer.AlphaTexImporter(); i.initFromString(tex, new at.Settings()); return i.readScore(); };
const read = (text, o) => { const s = parse(textToTex(text, o)); return { s, tl: buildTimeline(at, s, 0) }; };

test('eighth notes with labels, headings and two-digit frets', () => {
  const { tl } = read(`Intro riff\nG|-----------------|-----------------|\nD|-----------------|---------10-12---|\nA|-----0-2---------|-----------------|\nE|-0-0-----3-0-0-3-|-0---0-----------|\nplay it twice`);
  assert.equal(tl.bars.length, 2);
  assert.deepEqual(tl.notes.filter(n => n.bar === 0).map(n => [n.tick / 480, n.midi]), [[0, 28], [1, 28], [2, 33], [3, 35], [4, 31], [5, 28], [6, 28], [7, 31]]);
  assert.deepEqual(tl.notes.filter(n => n.bar === 1).map(n => n.midi), [28, 28, 48, 50]);
});
test('five strings, drop tuning, chords and dead notes', () => {
  const { tl } = read(`G|---7---|\nD|---7---|\nA|-------|\nD|-0-----|\nA|-----x-|`);
  assert.deepEqual(tl.notes.map(n => n.midi), [26, 45, 50, 21]);
  assert.equal(tl.notes.at(-1).dead, true);
});
test('unlabelled strings, repeats and three beats', () => {
  const { tl, s } = read(`|-------------|\n|-------------|\n|-----2---2---|\n|-0-----------| x3`, { beats: 3 });
  assert.equal(tl.bars.length, 3);
  assert.equal(s.masterBars[0].timeSignatureNumerator, 3);
  assert.deepEqual(tl.notes.slice(0, 3).map(n => n.tick / 960), [0, 1, 2]);
});
test('prose is refused with a clear message', () => assert.throws(() => textToTex('A great song - listen to it\nAnd again'), /No tab found/));

test('repeats are written out and the bass is found', () => {
  const s = parse(EXAMPLE);
  assert.equal(s.tracks.length, 2);
  assert.equal(bassTrack(s), 0);
  const r = parse(`\\tempo 60 \n \\tuning (g2 d2 a1 e1) \n \\ro 0.4.4 0.4.4 0.4.4 0.4.4 | \\rc 2 2.4.1 | 3.4.1`), tl = buildTimeline(at, r, 0);
  assert.deepEqual(tl.bars.map(b => [b.index, b.occurrence]), [[0, 0], [1, 0], [0, 1], [1, 1], [2, 0]]);
  const t = nominalTimes(tl);
  assert.equal(t.at(-1), 20);
  assert.equal(tickToTime(tl, t, timeToTick(tl, t, 13.5)), 13.5);
});
