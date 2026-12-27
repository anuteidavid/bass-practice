// Drum patterns and timing maths, kept apart from the page so they can be tested.
// x = hit. Sixteen steps are sixteenths, twelve are triplets or 3/4 sixteenths.
export const PATTERNS = {
  'Click only': { beats: 4, steps: 4, tip: 'A bare click. The hardest and most honest way to practice time.' },
  Rock:     { beats: 4, steps: 16, h: 'x.x.x.x.x.x.x.x.', s: '....x.......x...', k: 'x.......x.x.....',
    tip: 'The snare is on 2 and 4. Put your notes with the kick: on 1, on 3 and on the “and” of 3.' },
  Funk:     { beats: 4, steps: 16, h: 'xxxxxxxxxxxxxxxx', s: '....x..x.x..x...', k: 'x..x......x..x..',
    tip: 'Hit beat 1 hard and leave space after it. The kick plays 1, the “a” of 1, the “and” of 3 and the “e” of 4.' },
  Disco:    { beats: 4, steps: 16, h: '..x...x...x...x.', s: '....x.......x...', k: 'x...x...x...x...',
    tip: 'The kick is on every beat. Try octaves: the low root on the beat, the high one on the “and”.' },
  Bossa:    { beats: 4, steps: 16, h: 'x.x.x.x.x.x.x.x.', s: 'x..x..x...x..x..', k: 'x..xx..xx..xx..x',
    tip: 'Follow the kick: a long note on each beat and a short one just before the next. Alternate root and fifth.' },
  Shuffle:  { beats: 4, steps: 12, swung: true, h: 'x.xx.xx.xx.x', s: '...x.....x..', k: 'x.....x.x...',
    tip: 'Each beat splits in three and you play the first and last part: long, short, long, short.' },
  Waltz:    { beats: 3, steps: 12, h: 'x.x.x.x.x.x.', s: '....x...x...', k: 'x...........',
    tip: 'Three beats in a bar. Play the root on 1 and lighter notes on 2 and 3.' },
};

// Where the notes fall inside a beat. In a shuffle the second eighth comes after two thirds of the beat.
export const targets = (division, swung) => swung && division === 2 ? [0, 2 / 3] : Array.from({ length: division }, (_, i) => i / division);
// Offset in ms from the nearest note you were aiming at. Negative is early.
export function offsetFrom(beats, time, division, swung) {
  const aims = [...targets(division, swung), 1];
  const beat = beats.findLast(b => b.t <= time + b.len * (1 - aims.at(-2)) / 2);
  if (!beat || beat.countIn || time > beat.t + beat.len * 1.5) return null;
  const from = time - beat.t;
  return aims.map(a => from - a * beat.len).reduce((a, b) => Math.abs(b) < Math.abs(a) ? b : a) * 1000;
}

// How a finished take did against a rhythm lesson's settings: done, steady but slow, or nothing to count.
export function takeResult(set, take) {
  if (take.pattern !== set.pattern || take.division !== set.division || take.hits < 16 || take.spread > 30) return '';
  return take.bpm >= set.bpm ? 'done' : 'slow';
}

// What you say out loud while you play each step.
export function counts({ beats, steps }) {
  const per = steps / beats, words = { 1: [''], 3: ['', '&', 'a'], 4: ['', 'e', '&', 'a'] }[per];
  return Array.from({ length: steps }, (_, i) => i % per ? words[i % per] : String(i / per + 1));
}
