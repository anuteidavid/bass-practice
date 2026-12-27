import test from 'node:test';
import assert from 'node:assert/strict';
import { spell, box, runThrough, SHAPES, STRINGS, ROOTS, pitchClass, properRoot, stepsOf, noteName } from '../js/theory.js';
import { offsetFrom, takeResult } from '../js/groove-math.js';

const degrees = s => SHAPES.find(x => x.name === s).degrees;
const names = (r, s) => spell(properRoot(r, degrees(s)), degrees(s)).map(t => t.name).join(' ');

test('scales and arpeggios are spelled as in a theory book', () => {
  for (const [root, shape, want] of [
    ['C', 'Major', 'C D E F G A B'], ['F#', 'Major', 'F♯ G♯ A♯ B C♯ D♯ E♯'], ['Db', 'Major', 'D♭ E♭ F G♭ A♭ B♭ C'], ['Bb', 'Major', 'B♭ C D E♭ F G A'],
    ['A', 'Natural minor', 'A B C D E F G'], ['F', 'Natural minor', 'F G A♭ B♭ C D♭ E♭'], ['Db', 'Natural minor', 'C♯ D♯ E F♯ G♯ A B'],
    ['Ab', 'Natural minor', 'G♯ A♯ B C♯ D♯ E F♯'], ['Eb', 'Natural minor', 'E♭ F G♭ A♭ B♭ C♭ D♭'],
    ['D', 'Dorian', 'D E F G A B C'], ['E', 'Phrygian', 'E F G A B C D'], ['F', 'Lydian', 'F G A B C D E'], ['F#', 'Lydian', 'G♭ A♭ B♭ C D♭ E♭ F'],
    ['G', 'Mixolydian', 'G A B C D E F'], ['B', 'Locrian', 'B C D E F G A'],
    ['A', 'Harmonic minor', 'A B C D E F G♯'], ['Ab', 'Harmonic minor', 'G♯ A♯ B C♯ D♯ E F♯♯'], ['A', 'Melodic minor', 'A B C D E F♯ G♯'],
    ['A', 'Minor pentatonic', 'A C D E G'], ['C', 'Major pentatonic', 'C D E G A'], ['E', 'Blues', 'E G A B♭ B D'], ['Eb', 'Blues', 'E♭ G♭ A♭ B♭♭ B♭ D♭'],
    ['Db', 'Minor triad', 'C♯ E G♯'], ['B', 'Diminished triad', 'B D F'], ['C', 'Augmented triad', 'C E G♯'],
    ['C', 'Major 7', 'C E G B'], ['Eb', 'Dominant 7', 'E♭ G B♭ D♭'], ['D', 'Minor 7', 'D F A C'], ['B', 'Half-diminished', 'B D F A'], ['B', 'Diminished 7', 'B D F A♭'],
  ]) assert.equal(names(root, shape), want, `${root} ${shape}`);
});
test('step patterns', () => {
  const steps = s => stepsOf(spell('C', degrees(s))).join('');
  for (const [s, want] of [['Major', '2212221'], ['Natural minor', '2122122'], ['Dorian', '2122212'], ['Phrygian', '1222122'], ['Lydian', '2221221'], ['Mixolydian', '2212212'], ['Locrian', '1221222'],
    ['Harmonic minor', '2122131'], ['Melodic minor', '2122221'], ['Major pentatonic', '22323'], ['Minor pentatonic', '32232'], ['Blues', '321132'], ['Diminished 7', '3333'], ['Augmented triad', '444'], ['Half-diminished', '3342']]) assert.equal(steps(s), want, s);
});
test('no scale or chord is spelled with a double flat unless its formula has one', () => {
  for (const r of ROOTS) for (const s of SHAPES) if (!/Blues|Diminished|Half|Locrian/.test(s.name)) assert.ok(!/♭♭/.test(names(r, s.name)), `${r} ${s.name}: ${names(r, s.name)}`);
});
test('strings are B0 E1 A1 D2 G2, a fourth apart', () => {
  assert.deepEqual(STRINGS.map(m => `${noteName(m)}${Math.floor(m / 12) - 1}`), ['B0', 'E1', 'A1', 'D2', 'G2']);
  assert.ok(STRINGS.slice(1).every((m, i) => m - STRINGS[i] === 5));
});
test('a box holds each pitch once and runs start and end on the root', () => {
  for (const root of ROOTS) for (const shape of SHAPES) for (let f = 0; f <= 12; f++) {
    const r = properRoot(root, shape.degrees), notes = box(spell(r, shape.degrees), f), midis = notes.map(n => n.midi);
    assert.equal(new Set(midis).size, midis.length);
    assert.deepEqual(midis, [...midis].sort((a, b) => a - b));
    const run = runThrough(notes, pitchClass(root));
    assert.equal(run[0].pc, pitchClass(root));
    assert.equal(run.at(-1).pc, pitchClass(root));
    assert.ok(notes.every(n => STRINGS[n.string] + n.fret === n.midi));
  }
});
test('timing is measured against the notes being played, swung ones included', () => {
  const beats = [0, 1, 2, 3].map(t => ({ t, len: 1 })), at = (t, d, s) => Math.round(offsetFrom(beats, t, d, s)) + 0;
  assert.equal(at(1.5, 2, false), 0);
  assert.equal(at(1 + 2 / 3, 2, true), 0);
  assert.equal(at(1.7, 2, true), 33);
  assert.equal(at(1.95, 2, true), -50);
  assert.equal(at(1.02, 2, true), 20);
  assert.equal(at(1 + 1 / 3 - 0.01, 3, false), -10);
  assert.equal(at(2.27, 4, false), 20);
  assert.equal(at(0.98, 1, false), -20);
});
test('a rhythm lesson is done at its own tempo or faster, not slower', () => {
  const set = { pattern: 'Rock', division: 2, bpm: 80 }, take = { pattern: 'Rock', division: 2, bpm: 80, hits: 16, spread: 30 };
  assert.equal(takeResult(set, take), 'done');
  assert.equal(takeResult(set, { ...take, bpm: 110 }), 'done');
  assert.equal(takeResult(set, { ...take, bpm: 79 }), 'slow');
  for (const off of [{ pattern: 'Funk' }, { division: 1 }, { hits: 15 }, { spread: 31 }]) assert.equal(takeResult(set, { ...take, ...off }), '');
});
