// Turns a plain-text tab into alphaTex, which the tab engine can draw and play.
// Text tabs carry no exact rhythm, so note lengths are read from the spacing.

const DEFAULTS = { 4: [43, 38, 33, 28], 5: [43, 38, 33, 28, 23], 6: [48, 43, 38, 33, 28, 23] }; // high to low
const PC = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const NAMES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
const LINE = /^\s*([A-Ga-g][#b]?)?\s*([|:\-].*)$/;

function readLine(raw) {
  const m = raw.replace(/[–—−]/g, '-').replace(/[│¦]/g, '|').match(LINE);
  if (!m) return null;
  const body = m[2].replace(/^[:]/, '|');
  if ((body.match(/-/g) || []).length < 4) return null;
  const end = Math.max(body.lastIndexOf('|'), body.lastIndexOf('-'));
  // Anything but tab symbols means this is prose or a heading.
  if (/[^\-|0-9xXhpbrsSPHBR/\\~()<>*.:=^tTvg\s]/.test(body.slice(0, end + 1))) return null;
  const times = body.slice(end + 1).match(/x\s*(\d+)/i);
  return { label: m[1] || '', body: body.slice(0, end + 1), times: times ? Math.min(16, +times[1]) : 1 };
}

export function tuningFor(labels) {
  const base = DEFAULTS[labels.length];
  return base.map((midi, i) => {
    const l = labels[i];
    if (!l) return midi;
    const pc = PC[l[0].toLowerCase()] + (l[1] === '#' ? 1 : l[1] === 'b' ? -1 : 0);
    return midi + ((pc - midi) % 12 + 18) % 12 - 6; // nearest string pitch with that name
  });
}

function notesIn(cells) {
  const notes = [];
  cells.forEach((cell, row) => {
    for (const m of cell.matchAll(/\d+|[xX]/g)) {
      // "1210" is two notes, not fret 1210
      const parts = m[0].length > 2 ? m[0].match(/\d{1,2}/g) : [m[0]];
      let col = m.index;
      for (const p of parts) {
        const big = +p > 24 ? [...p] : [p];
        for (const f of big) { notes.push({ col, string: row + 1, fret: /x/i.test(f) ? 'x' : +f, hammer: /[hp]$/i.test(cell.slice(0, col)) }); col += f.length; }
      }
    }
  });
  return notes.sort((a, b) => a.col - b.col || a.string - b.string);
}

// Finds the grid that puts the columns closest to whole steps.
function quantise(notes, width, beats) {
  const pads = [1, 0, 2].filter(p => width - p >= beats && notes.every(n => n.col >= p));
  if (!pads.length) pads.push(0);
  let best;
  for (const steps of [4, 8, 3]) for (const pad of pads) {
    const units = beats * steps, scale = units / (width - pad);
    let error = steps === 8 ? 0.6 : steps === 3 ? 0.8 : 0, last = -1, lastCol = -1;
    for (const n of notes) {
      const at = (n.col - pad) * scale, u = Math.round(at);
      error += Math.abs(at - u);
      if (n.col !== lastCol && u === last) error += 3; // two notes on one step
      last = u; lastCol = n.col;
    }
    if (!best || error < best.error - 1e-6) best = { error, steps, units, pad, scale };
  }
  const slots = new Map();
  for (const n of notes) {
    const u = Math.min(best.units - 1, Math.max(0, Math.round((n.col - best.pad) * best.scale)));
    const slot = slots.get(u) || [];
    if (!slot.some(x => x.string === n.string)) slot.push(n);
    slots.set(u, slot);
  }
  return { steps: best.steps, units: best.units, slots: [...slots].sort((a, b) => a[0] - b[0]) };
}

const LENGTHS = {
  4: [[16, '1'], [12, '2', 'd'], [8, '2'], [6, '4', 'd'], [4, '4'], [3, '8', 'd'], [2, '8'], [1, '16']],
  8: [[32, '1'], [24, '2', 'd'], [16, '2'], [12, '4', 'd'], [8, '4'], [6, '8', 'd'], [4, '8'], [3, '16', 'd'], [2, '16'], [1, '32']],
  3: [[12, '1'], [9, '2', 'd'], [6, '2'], [3, '4'], [2, '4', 'tu 3'], [1, '8', 'tu 3']],
};
function lengths(units, steps) {
  const out = [];
  while (units > 0) { const l = LENGTHS[steps].find(x => x[0] <= units); out.push(l); units -= l[0]; }
  return out;
}
function barTex({ steps, units, slots }) {
  const out = [];
  const rest = n => lengths(n, steps).forEach(([, d, fx]) => out.push(`r.${d}${fx ? `{${fx}}` : ''}`));
  if (!slots.length) return units === 16 || units === 32 ? 'r.1' : (rest(units), out.join(' '));
  if (slots[0][0]) rest(slots[0][0]);
  slots.forEach(([at, notes], i) => {
    const next = slots[i + 1]?.[0] ?? units;
    lengths(next - at, steps).forEach(([, d, fx], k) => {
      const chord = notes.map(n => `${k ? '-' : n.fret}.${n.string}`);
      out.push(`${chord.length > 1 ? `(${chord.join(' ')})` : chord[0]}.${d}${fx ? `{${fx}}` : ''}`);
    });
  });
  return out.join(' ');
}

const quote = s => `"${String(s).replace(/[\\"]/g, "'").replace(/\s+/g, ' ')}"`;

export function textToTex(text, { title = 'Untitled', artist = '', bpm = 100, beats = 4 } = {}) {
  const systems = [];
  let group = [];
  const flush = () => { if (DEFAULTS[group.length]) systems.push(group); group = []; };
  for (const raw of text.split(/\r?\n/)) {
    const line = readLine(raw);
    if (!line) { flush(); continue; }
    group.push(line);
  }
  flush();
  if (!systems.length) throw new Error('No tab found in that text. It needs four to six lines per row, one for each string.');
  const strings = Math.max(...systems.map(s => s.length));
  const rows = systems.filter(s => s.length === strings);
  const bars = [];
  for (const sys of rows) {
    const width = Math.max(...sys.map(l => l.body.length));
    const lines = sys.map(l => l.body.padEnd(width, '-'));
    // A bar line is a column where most strings have one, which forgives typos.
    const cuts = [];
    for (let c = 0; c < width; c++) if (lines.filter(l => l[c] === '|').length > strings / 2) cuts.push(c);
    if (cuts[0] !== 0) cuts.unshift(-1);
    if (cuts.at(-1) < width - 1) cuts.push(width);
    const found = [];
    for (let i = 0; i + 1 < cuts.length; i++) {
      const cells = lines.map(l => l.slice(cuts[i] + 1, cuts[i + 1]));
      if (cells[0].length < 3) continue; // double bar lines and repeat dots
      found.push(barTex(quantise(notesIn(cells), cells[0].length, beats)));
    }
    const times = Math.max(...sys.map(l => l.times));
    for (let t = 0; t < times; t++) bars.push(...found);
  }
  const tuning = tuningFor(rows[0].map(l => l.label));
  const names = tuning.map(m => NAMES[m % 12] + (Math.floor(m / 12) - 1));
  return `\\title ${quote(title)}\n\\artist ${quote(artist)}\n\\tempo ${Math.round(bpm)}\n\\track "Bass"\n\\staff {tabs}\n\\tuning (${names.join(' ')})\n\\instrument 33\n\\ts (${beats} 4)\n${bars.join(' |\n')}`;
}
