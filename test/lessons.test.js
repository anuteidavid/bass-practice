// The lessons make musical claims. Check the ones a computer can check.
import test from 'node:test';
import assert from 'node:assert/strict';
import { NECK, RHYTHM, ALL, place } from '../js/lessons.js';
import { pitchClass, spell, stepsOf, SHAPES, STRINGS } from '../js/theory.js';
import { PATTERNS } from '../js/groove-math.js';

const plain = s => s.replace(/♭/g, 'b').replace(/♯/g, '#');
const steps = NECK.flatMap(l => l.steps.map((s, i) => ({ ...s, where: `${l.id} step ${i + 1}` })));
const lesson = id => NECK.find(l => l.id === id);
const pcs = notes => notes.map(n => n.midi % 12);

test('every note name is what that fret really gives', () => {
  for (const s of steps) for (const n of [...s.play || [], ...s.show || [], ...s.find ? [s.find] : []]) {
    assert.equal(STRINGS[n.string] + n.fret, n.midi);
    if (/^[A-G]/.test(n.label)) assert.equal(pitchClass(plain(n.label)), n.midi % 12, `${s.where}: ${n.label}`);
  }
});
test('every step can be done on the neck', () => {
  for (const s of steps) for (const n of [...s.play || [], ...s.find ? [s.find] : []]) assert.ok(n.fret <= 12, s.where);
});
test('played scales and arpeggios match the ladder above them', () => {
  for (const s of steps) if (s.ladder && s.play && !/walking/.test(s.where)) {
    const want = spell(s.ladder[0], s.ladder[1].split(' '));
    for (const [i, n] of s.play.entries()) { assert.equal(n.midi % 12, want[i % want.length].pc, s.where); assert.equal(n.label, want[i % want.length].name, s.where); }
  }
});
test('chord sounds match the notes before them', () => {
  for (const s of steps) for (const row of [s.hear, ...(s.ear || []).map(e => e[1])]) if (row?.length > 2 && Array.isArray(row.at(-1)) && row.filter(Array.isArray).length === 1)
    assert.deepEqual(row.at(-1).map(m => m % 12), row.slice(0, -1).map(m => m % 12), s.where);
});
test('single facts', () => {
  assert.equal(stepsOf(spell('G', '1 2 3 4 5 6 7'.split(' '))).join(''), '2212221');
  assert.equal(stepsOf(spell('E', '1 2 b3 4 5 b6 b7'.split(' '))).join(''), '2122122');
  assert.deepEqual(new Set(spell('E', '1 2 b3 4 5 b6 b7'.split(' ')).map(t => t.name)), new Set(spell('G', '1 2 3 4 5 6 7'.split(' ')).map(t => t.name)));
  const up = (a, b) => place(b).midi - place(a).midi;
  assert.equal(up('E3:G', 'A5:D'), 7); assert.equal(up('E3:G', 'A2:B'), 4); assert.equal(up('E5:A', 'A5:D'), 5); assert.equal(up('E3:G', 'D5:G'), 12);
  assert.equal(up('E3:G', 'A3:C'), 5); assert.equal(up('A3:C', 'E3:G'), -5);
  assert.equal(up('A3:C', 'E5:A'), -3); assert.equal(up('A2:B', 'D3:F'), 6); assert.equal(up('E5:A', 'D4:F♯'), 9);
  const eq = lesson('fourths').steps[0].play;
  for (let i = 0; i < eq.length; i += 2) assert.equal(eq[i].midi, eq[i + 1].midi);
  assert.equal(new Set(lesson('fourths').steps[1].show.map(n => n.midi)).size, 1);
  const walk = lesson('walking').steps[2].play;
  assert.equal(walk[3].midi - walk[4].midi, 1); assert.equal(walk[7].midi - walk[8].midi, 1);
});
test('chords of G major', () => {
  const scale = spell('G', '1 2 3 4 5 6 7'.split(' ')), kinds = scale.map((_, i) => {
    const [a, b, c] = [0, 2, 4].map(k => scale[(i + k) % 7].pc);
    return `${(b - a + 12) % 12}${(c - a + 12) % 12}`;
  });
  assert.deepEqual(kinds, ['47', '37', '37', '47', '47', '37', '36']);
  const [, names] = lesson('keys').steps[0].table;
  assert.deepEqual(names.map(n => n.replace(/[m°]$/, '')), scale.map(t => t.name));
  assert.deepEqual(names.map(n => /m$/.test(n) ? '37' : /°$/.test(n) ? '36' : '47'), kinds);
});
test('the twelve-bar form', () => {
  const t = lesson('blues').steps[0].table;
  assert.equal(t.flat().length, 12);
  const changes = t.flat().filter((c, i, a) => c !== a[i - 1]).map(c => pitchClass(c[0]));
  assert.deepEqual(pcs(lesson('blues').steps[0].play), changes);
});
test('rhythm lessons use settings that exist, and the kick is where the text says', () => {
  for (const l of RHYTHM) assert.ok(PATTERNS[l.set.pattern], l.id);
  assert.deepEqual([...PATTERNS.Rock.k].flatMap((c, i) => c === 'x' ? [i] : []), [0, 8, 10]);
  assert.equal(PATTERNS.Rock.steps, 16); assert.equal(PATTERNS.Waltz.beats, 3);
  assert.equal(new Set(ALL.map(l => l.id)).size, ALL.length);
});

test('key signatures', () => {
  const [up, down] = lesson('circle').steps;
  const marks = (root, sign) => spell(plain(root), '1 2 3 4 5 6 7'.split(' ')).filter(t => plain(t.name).endsWith(sign) && t.name.length > 1).length;
  up.table[0].forEach((k, i) => { assert.equal(marks(k, '#'), i); assert.equal(up.table[1][i], i ? `${i}♯` : '0'); });
  down.table[0].forEach((k, i) => { assert.equal(marks(k, 'b'), i); assert.equal(down.table[1][i], i ? `${i}♭` : '0'); });
});
test('chords of A minor', () => {
  const scale = spell('A', '1 2 b3 4 5 b6 b7'.split(' ')), names = lesson('minor-keys').steps[0].table[1];
  names.forEach((n, i) => {
    const [a, b, c] = [0, 2, 4].map(k => scale[(i + k) % 7].pc), kind = `${(b - a + 12) % 12}${(c - a + 12) % 12}`;
    assert.equal(n.replace(/[m°]$/, ''), scale[i].name); assert.equal(kind, /m$/.test(n) ? '37' : /°$/.test(n) ? '36' : '47');
  });
});
test('ear training plays what its button says', () => {
  const size = { 'Half step': 1, 'Whole step': 2, 'Minor third': 3, 'Major third': 4, Fourth: 5, Fifth: 7, 'Minor 7th': 10, 'Major 7th': 11, Octave: 12, 'Fourth down': -5, 'Fifth down': -7, 'Octave down': -12 };
  const shape = { Major: '4,7', Minor: '3,7', Diminished: '3,6', Augmented: '4,8', Sus4: '5,7', 'Major 7': '4,7,11', 'Dominant 7': '4,7,10', 'Minor 7': '3,7,10' };
  const triads = { I: [0, 4, 7], IV: [5, 9, 0], V: [7, 11, 2], vi: [9, 0, 4] };
  for (const s of steps) for (const [name, row] of s.ear || []) {
    if (name in size) assert.equal(row[1] - row[0], size[name], s.where);
    else if (name in shape) assert.equal(row.at(-1).slice(1).map(m => m - row.at(-1)[0]).join(), shape[name], `${s.where} ${name}`);
    else if (/^I /.test(name)) {
      const want = name.split(' '), bass = row.filter(n => !Array.isArray(n)), chords = row.filter(Array.isArray);
      assert.deepEqual(bass.map(m => m % 12), want.map(w => triads[w][0]));
      chords.forEach((c, i) => assert.deepEqual(new Set(c.map(m => m % 12)), new Set(triads[want[i]])));
    } else assert.match(name, /^(Home on I|Waiting on V)$/);
  }
});
test('half-step approaches, enclosures and tenths', () => {
  const up = (a, b) => place(b).midi - place(a).midi;
  const e = lesson('enclosures').steps;
  assert.deepEqual(e[0].play.map(n => n.midi - e[0].play[2].midi), [1, -1, 0]);
  assert.deepEqual(e[2].table[1], e[2].play.map(n => n.label));
  assert.equal(up('A4:D♭', 'A3:C'), -1); assert.equal(up('E3:G', 'G4:B'), 16); assert.equal(up('E5:A', 'G5:C'), 15); assert.equal(up('E5:A', 'G6:C♯'), 16);
  const m = lesson('minor-two-five').steps; for (const s of [m[1], m[2]]) assert.equal(s.play[3].midi - s.play[4].midi, 1);
  assert.equal(up('E0:E', 'E4:G♯'), 4); assert.equal(up('A7:E', 'D6:G♯'), 4); assert.equal(up('E8:C', 'A8:F'), 5); assert.equal(up('A5:D', 'D5:G'), 5);
});
test('the minor blues form', () => {
  const t = lesson('minor-blues').steps[0]; assert.equal(t.table.flat().length, 12);
  assert.deepEqual(pcs(t.play), t.table.flat().filter((c, i, a) => c !== a[i - 1]).map(c => pitchClass(c[0])));
});
test('each mode lowers one note of the mode before it', () => {
  const of = n => SHAPES.find(s => s.name === n).degrees, names = lesson('bright-dark').steps[3].table.map(r => r[0]);
  names.slice(1).forEach((n, i) => {
    const a = spell('C', of(names[i])).map(t => t.pc), b = spell('C', of(n)).map(t => t.pc), diff = b.flatMap((x, k) => x === a[k] ? [] : [k]);
    assert.equal(diff.length, 1, n); assert.equal(a[diff[0]] - b[diff[0]], 1, n);
    if (i) assert.equal(plain(lesson('bright-dark').steps[3].table[i + 1][1]), of(n)[diff[0]]);
  });
});
test('drum parts are where the rhythm lessons say', () => {
  const hits = s => [...s].flatMap((c, i) => c === 'x' ? [i] : []);
  assert.deepEqual(hits(PATTERNS.Disco.k), [0, 4, 8, 12]); assert.deepEqual(hits(PATTERNS.Disco.h), [2, 6, 10, 14]);
  assert.deepEqual(hits(PATTERNS.Bossa.k), [0, 3, 4, 7, 8, 11, 12, 15]);
});
test('Today suggests every lesson once', () => assert.equal(ALL.length, NECK.length + RHYTHM.length));
