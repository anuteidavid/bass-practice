// Strings run low to high: B E A D G.
export const STRINGS = [23, 28, 33, 38, 43];
export const STRING_NAMES = ['B', 'E', 'A', 'D', 'G'];
export const ROOTS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const LETTERS = 'CDEFGAB', NATURAL = [0, 2, 4, 5, 7, 9, 11];

// name, scale steps, and what a bass player uses it for
export const SHAPES = [
  ['Scales', 'Major', '1 2 3 4 5 6 7', 'The scale every other one is compared with. It fits major and major 7 chords.'],
  ['Scales', 'Natural minor', '1 2 b3 4 5 b6 b7', 'Major with a lowered 3rd, 6th and 7th. It has the same notes as the major scale three half steps higher.'],
  ['Scales', 'Major pentatonic', '1 2 3 5 6', 'Major without the 4th and 7th. It has no half steps, so nothing clashes over a major chord.'],
  ['Scales', 'Minor pentatonic', '1 b3 4 5 b7', 'Natural minor without the 2nd and lowered 6th. The most used scale for rock and funk fills.'],
  ['Scales', 'Blues', '1 b3 4 b5 5 b7', 'Minor pentatonic plus the lowered 5th. Pass through that note instead of resting on it.'],
  ['Scales', 'Dorian', '1 2 b3 4 5 6 b7', 'Natural minor with a raised 6th. Common over minor 7 chords in funk and jazz.'],
  ['Scales', 'Mixolydian', '1 2 3 4 5 6 b7', 'Major with a lowered 7th. It fits dominant 7 chords, so it suits blues and funk.'],
  ['Scales', 'Phrygian', '1 b2 b3 4 5 b6 b7', 'Natural minor with a lowered 2nd. That half step above the root gives metal and flamenco their tension.'],
  ['Scales', 'Lydian', '1 2 3 #4 5 6 7', 'Major with a raised 4th. A bright colour over major 7 chords.'],
  ['Scales', 'Locrian', '1 b2 b3 4 b5 b6 b7', 'The only mode of the major scale with a lowered 5th. It goes with half-diminished chords.'],
  ['Scales', 'Harmonic minor', '1 2 b3 4 5 b6 7', 'Natural minor with a raised 7th, which pulls up to the root. Used over the V chord in minor keys.'],
  ['Scales', 'Melodic minor', '1 2 b3 4 5 6 7', 'Major with a lowered 3rd. Classical music uses it going up and natural minor coming down. Jazz uses it both ways.'],
  ['Arpeggios', 'Major triad', '1 3 5', 'Root, major 3rd and 5th: the notes of a major chord, one at a time.'],
  ['Arpeggios', 'Minor triad', '1 b3 5', 'Only the 3rd differs from the major triad, by one half step.'],
  ['Arpeggios', 'Diminished triad', '1 b3 b5', 'Two minor 3rds stacked. It is the chord on the 7th step of a major key.'],
  ['Arpeggios', 'Augmented triad', '1 3 #5', 'Two major 3rds stacked. The raised 5th wants to move up a half step.'],
  ['Arpeggios', 'Major 7', '1 3 5 7', 'A major triad with a major 7th, a half step below the octave. The I and IV chords of a major key.'],
  ['Arpeggios', 'Dominant 7', '1 3 5 b7', 'A major triad with a minor 7th. The V chord, which leads back to I. In a blues, I, IV and V are all this type.'],
  ['Arpeggios', 'Minor 7', '1 b3 5 b7', 'A minor triad with a minor 7th. The ii, iii and vi chords of a major key.'],
  ['Arpeggios', 'Half-diminished', '1 b3 b5 b7', 'Also written m7♭5. The ii chord in a minor key.'],
  ['Arpeggios', 'Diminished 7', '1 b3 b5 bb7', 'Minor 3rds all the way up. The double-flat 7th sounds the same as a 6th.'],
].map(([group, name, degrees, about]) => ({ group, name, degrees: degrees.split(' '), about }));

const mod = (n, m) => ((n % m) + m) % m;
export const pretty = s => s.replace(/b/g, '♭').replace(/#/g, '♯');
const accidental = s => [...s].reduce((n, c) => n + (c === '#' ? 1 : c === 'b' ? -1 : 0), 0);
export const pitchClass = name => mod(NATURAL[LETTERS.indexOf(name[0])] + accidental(name.slice(1)), 12);

// Spells each degree by letter, so F minor gives A♭ and never G♯.
export function spell(root, degrees) {
  const base = LETTERS.indexOf(root[0]), pc = pitchClass(root);
  return degrees.map(deg => {
    const n = +deg.replace(/\D/g, '') - 1;
    const target = mod(pc + NATURAL[n] + accidental(deg), 12);
    const letter = mod(base + n, 7);
    const off = mod(target - NATURAL[letter] + 6, 12) - 6;
    return { degree: pretty(deg), pc: target, name: LETTERS[letter] + (off > 0 ? '♯'.repeat(off) : '♭'.repeat(-off)) };
  });
}

// A black key has two names. Pick the one musicians write for this scale or chord:
// C♯ minor instead of D♭ minor, but D♭ major instead of C♯ major.
const OTHER = { Db: 'C#', Eb: 'D#', 'F#': 'Gb', Ab: 'G#' };
const NATURAL_MINOR = SHAPES.find(s => s.name === 'Natural minor').degrees;
export function properRoot(root, degrees) {
  const other = OTHER[root];
  if (!other) return root;
  const minor = degrees.includes('b3') && degrees.includes('5') && !degrees.includes('b2');
  const cost = r => spell(r, minor ? NATURAL_MINOR : degrees).reduce((n, t) => n + t.name.length - 1, 0);
  return cost(other) < cost(root) ? other : root;
}
export const rootLabel = r => OTHER[r] ? [r, OTHER[r]].sort((a, b) => a.includes('b') - b.includes('b')).map(pretty).join(' / ') : r === 'Bb' ? 'A♯ / B♭' : r;
// Half steps between neighbours, up to the octave: 2 2 1 2 2 2 1 for major.
export const stepsOf = tones => tones.map((t, i) => mod((tones[i + 1] ?? tones[0]).pc - t.pc, 12) || 12);

const USUAL = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const FLATS = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
const SHARPS = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
// Without a key to go by, use the name seen most often.
export const noteName = (midi, sharp) => (sharp == null ? USUAL : sharp ? SHARPS : FLATS)[mod(Math.round(midi), 12)];
export const pcOf = midi => mod(Math.round(midi), 12);

// Every tone of the shape inside a five-fret box. The strings are five semitones
// apart, so a five-fret box holds each pitch exactly once.
export function box(tones, fret) {
  const out = [];
  STRINGS.forEach((open, string) => {
    for (let f = fret; f < fret + 5; f++) {
      const tone = tones.find(t => t.pc === pcOf(open + f));
      if (tone) out.push({ string, fret: f, midi: open + f, ...tone });
    }
  });
  return out;
}

// Up from the lowest root to the top of the box and back down.
export function runThrough(notes, rootPc) {
  const from = notes.findIndex(n => n.pc === rootPc);
  const up = notes.slice(Math.max(0, from));
  return [...up, ...up.slice(0, -1).reverse()];
}
