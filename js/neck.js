import { STRINGS, STRING_NAMES, noteName } from './theory.js';
import { on, playNote } from './audio.js';

const svg = document.getElementById('fretboard'), NS = 'http://www.w3.org/2000/svg';
let H = 212, TOP = 24, GAP = 36, FOOT = 24, K = 1; // the stylesheet sets the height; a compact neck has closer strings and smaller marks
let NUT = 200; // the headstock is to its left
let width = 0, frets = 12, marks = [], heard = null;
let at = { string: 1, fret: 0 }, keys = false; // the keyboard's place on the neck
const listeners = new Set();
export const onTap = fn => listeners.add(fn);

const el = (name, attrs, text) => {
  const e = document.createElementNS(NS, name);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  return e;
};
const yOf = string => TOP + (4 - string) * GAP; // G on top, B at the bottom, as in tab
const lineX = f => {
  const scale = (width - NUT - 6) / (1 - 2 ** (-frets / 12)); // true fret spacing
  return NUT + scale * (1 - 2 ** (-f / 12));
};
// Where the drawing is on the screen now: its nut, its middle string, the length of a whole string, the space between two and where it ends.
export function drawnNeck() {
  const r = svg.getBoundingClientRect();
  return { nut: r.left + NUT, y: r.top + yOf(2), long: (width - NUT - 6) / (1 - 2 ** (-frets / 12)), gap: GAP, end: r.bottom };
}
const pegX = s => NUT > 100 ? NUT - 62 - s * 25 : 20; // staggered along the headstock
const xOf = f => f === 0 ? NUT - 19 : (lineX(f - 1) + lineX(f)) / 2;

// Fixed pseudo-random, so the grain is the same on every draw.
function grain(x0, x1, y0, y1, count, seed) {
  let r = seed * 7919;
  const rnd = () => (r = (r * 48271) % 2147483647) / 2147483647;
  let d = '';
  for (let i = 0; i < count; i++) {
    const y = y0 + rnd() * (y1 - y0), from = x0 + rnd() * (x1 - x0) * 0.8, len = (x1 - x0) * (0.08 + rnd() * 0.3), end = Math.min(x1, from + len), b = (rnd() - 0.5) * 5;
    d += `M${from.toFixed(1)} ${y.toFixed(1)}Q${((from + end) / 2).toFixed(1)} ${(y + b).toFixed(1)} ${end.toFixed(1)} ${y.toFixed(1)}`;
  }
  return d;
}
function defs() {
  const d = el('defs', {}), fade = (id, across, stops) => {
    const g = el('linearGradient', { id, x1: 0, y1: 0, x2: across ? 1 : 0, y2: across ? 0 : 1 });
    stops.forEach(([o, c]) => g.append(el('stop', { offset: o, 'stop-color': c })));
    d.append(g);
  };
  fade('maple', false, [[0, '#efcb90'], [0.55, '#e0b373'], [1, '#c8935a']]);
  fade('rosewood', false, [[0, '#49302a'], [0.5, '#3b2621'], [1, '#2c1b17']]);
  fade('pearl', true, [[0, '#c4d3cf'], [0.35, '#eef3ee'], [0.6, '#d3dcdd'], [1, '#e4e3da']]);
  fade('fret', true, [[0, '#8f8b80'], [0.4, '#f4f1e8'], [1, '#938f84']]);
  fade('bone', true, [[0, '#d9d2bd'], [0.4, '#fbf8ee'], [1, '#cfc7b0']]);
  fade('steel', false, [[0, '#f3f0e8'], [0.4, '#c3bfb3'], [1, '#77736a']]);
  const w = el('pattern', { id: 'wound', width: 3, height: 8, patternUnits: 'userSpaceOnUse' });
  w.append(el('path', { d: 'M0.5 0V8', stroke: '#2f2b26', 'stroke-opacity': 0.38 }));
  d.append(w, el('clipPath', { id: 'head-clip' }));
  return d;
}
function draw() {
  width = svg.clientWidth;
  if (!width) return;
  H = svg.clientHeight;
  const compact = H < 180;
  [TOP, GAP, FOOT, K] = compact ? [11, 23, 17, 0.75] : [24, 36, 24, 1];
  svg.classList.toggle('compact', compact);
  frets = width > 980 ? 20 : 12;
  NUT = width > 980 ? 200 : 80;
  svg.setAttribute('viewBox', `0 0 ${width} ${H}`);
  const wood = el('g', {}), bottom = H - FOOT, wide = NUT > 100;
  const head = wide ? `M${NUT} 4 C${NUT - 26} 4 ${NUT - 30} -8 ${NUT - 60} -8 H-8 V${bottom - 34} C22 ${bottom + 2} 66 ${bottom + 12} 104 ${bottom + 8} C${NUT - 50} ${bottom + 4} ${NUT - 24} ${bottom - 4} ${NUT} ${bottom - 4} Z` : `M-4 -4 H${NUT} V${bottom - 4} H-4 Z`;
  wood.append(defs(), el('path', { class: 'head', d: head, fill: 'url(#maple)' }), el('path', { class: 'grain light', d: grain(0, NUT, 5, bottom - 8, 9, 1), 'clip-path': wide ? 'url(#head-clip)' : 'none' }));
  wood.querySelector('#head-clip').append(el('path', { d: head }));
  wood.append(el('rect', { class: 'board', x: NUT, y: 0, width: width - NUT, height: bottom, fill: 'url(#rosewood)' }));
  wood.append(el('path', { class: 'grain', d: grain(NUT, width, 3, bottom - 8, 46, 7) }));
  wood.append(el('rect', { class: 'binding', x: NUT, y: bottom - 4, width: width - NUT, height: 4 }));
  for (const f of [3, 5, 7, 9, 12, 15, 17, 19]) if (f <= frets) { // pearl blocks between the outer strings
    const w = Math.min(34, (lineX(f) - lineX(f - 1)) * 0.5);
    wood.append(el('rect', { class: 'inlay', x: xOf(f) - w / 2, y: TOP + 10, width: w, height: 4 * GAP - 20, rx: 1.5, fill: 'url(#pearl)' }));
  }
  for (let f = 1; f <= frets; f++) {
    wood.append(el('rect', { class: 'under', x: lineX(f) + 1.5, y: 0, width: 3, height: bottom - 4 }), el('rect', { x: lineX(f) - 2, y: 0, width: 4, height: bottom - 4, fill: 'url(#fret)' }));
    if ([3, 5, 7, 9, 12, 15, 17, 19].includes(f)) wood.append(el('text', { class: 'num', x: xOf(f), y: H - (compact ? 3 : 5) }, f));
  }
  wood.append(el('rect', { class: 'under', x: NUT + 2, y: 0, width: 4, height: bottom - 4 }), el('rect', { x: NUT - 6, y: 0, width: 8, height: bottom - 4, rx: 1, fill: 'url(#bone)' }));
  STRINGS.forEach((_, s) => {
    const thick = (6 - s * 0.85) * K, at = { x: pegX(s), width: width - pegX(s), height: thick };
    wood.append(el('rect', { class: 'under', ...at, y: yOf(s) - thick / 2 + 4 }), el('rect', { ...at, y: yOf(s) - thick / 2, fill: 'url(#steel)' }), el('rect', { ...at, y: yOf(s) - thick / 2, fill: 'url(#wound)' }));
  });
  const pegs = el('g', {});
  STRING_NAMES.forEach((name, s) => {
    const g = el('g', { class: 'peg', transform: `translate(${pegX(s)} ${yOf(s)}) scale(${K})` });
    g.append(el('ellipse', { class: 'under', cx: 1, cy: 4, rx: 15, ry: 14 }), el('path', { class: 'key', d: 'M-23 -6 Q-17 -9 -11 -4 H11 Q17 -9 23 -6 V6 Q17 9 11 4 H-11 Q-17 9 -23 6 Z' }), el('circle', { class: 'post', r: 13 }), el('text', { y: 5.5 }, name));
    pegs.append(g);
  });
  pegs.id = 'pegs';
  svg.replaceChildren(wood, pegs, el('path', { class: 'ring', id: 'ring' }), el('g', { id: 'marks' }), el('g', { id: 'heard' }), el('g', { id: 'cursor' }));
  drawMarks(); drawHeard(); drawCursor();
}
function drawMarks() {
  const g = svg.querySelector('#marks');
  if (!g) return;
  g.replaceChildren(...marks.filter(m => m.fret <= frets).map(m => {
    const n = el('g', { class: `mark ${m.kind || ''}`, transform: `translate(${xOf(m.fret)} ${yOf(m.string)}) scale(${K})` });
    n.append(el('circle', { class: 'under', r: 15, cy: 3 }), el('circle', { class: 'dot', r: 15 }), el('text', { y: 5 }, m.label ?? ''));
    return n;
  }));
}
function drawCursor() {
  svg.querySelector('#cursor')?.replaceChildren(...(keys ? [el('circle', { r: 21 * K, cx: xOf(Math.min(at.fret, frets)), cy: yOf(at.string) })] : []));
}
function drawHeard() {
  const g = svg.querySelector('#heard');
  if (!g) return;
  // One pitch sits in several places and sound alone can't say which, so show them all.
  g.replaceChildren(...(heard == null ? [] : STRINGS.flatMap((open, s) => {
    const f = heard - open;
    return f < 0 || f > frets ? [] : [el('circle', { class: 'heard', cx: xOf(f), cy: yOf(s), r: 18 * K })];
  })));
}
// The peg lines up with its string when that string is in tune.
export function turnPeg(pitch) {
  svg.querySelectorAll('.peg').forEach((peg, s) => {
    const off = pitch == null ? 9 : pitch - STRINGS[s], on = Math.abs(off) < 1;
    peg.classList.toggle('on', on);
    peg.querySelector('.key').style.transform = on ? `rotate(${Math.max(-80, Math.min(80, off * 160))}deg)` : '';
  });
}
// A plucked string shakes and settles.
const still = matchMedia('(prefers-reduced-motion: reduce)');
let shaking = 0;
function pluck(string, fret) {
  cancelAnimationFrame(shaking);
  const from = fret ? lineX(fret) : NUT, y = yOf(string), start = performance.now(), path = svg.querySelector('#ring');
  const step = now => {
    const t = (now - start) / 700, a = still.matches ? 0 : 7 * (1 - t) ** 2 * Math.cos(t * 60);
    path.setAttribute('d', t >= 1 ? '' : `M${from} ${y} Q${(from + width) / 2} ${y + 2 * a} ${width} ${y}`);
    if (t < 1) shaking = requestAnimationFrame(step);
  };
  shaking = requestAnimationFrame(step);
}
on('note', ({ midi }) => {
  const at = STRINGS.map((o, s) => ({ string: s, fret: midi - o })).filter(p => p.fret >= 0 && p.fret <= frets);
  // Only when it's clear which string it was: one place on the neck, or one that is marked.
  const sure = at.length === 1 ? at[0] : at.find(p => marks.some(m => m.string === p.string && m.fret === p.fret));
  if (sure) pluck(sure.string, sure.fret);
});
export function mark(list) { marks = list; drawMarks(); reveal(); }
// On a narrow screen the neck scrolls sideways, so bring the next note into view.
function reveal() {
  const aim = marks.find(m => m.kind === 'next' && m.fret <= frets);
  if (aim) bring(aim.fret);
}
function bring(fret) {
  const box = svg.parentElement, x = xOf(fret);
  if (box.scrollWidth <= box.clientWidth) return;
  if (x < box.scrollLeft + 40 || x > box.scrollLeft + box.clientWidth - 40) box.scrollTo({ left: x - box.clientWidth / 2, behavior: still.matches ? 'auto' : 'smooth' });
}
export const visibleFrets = () => frets;
// Bring a title out from behind the neck. On a phone it goes right under it, which leaves the most room above the floating buttons.
export const lead = el => el.scrollIntoView({ block: matchMedia('(max-width: 860px)').matches ? 'start' : 'nearest' });

let fade;
function show(midi, forMs) {
  clearTimeout(fade);
  if (forMs) fade = setTimeout(() => show(null), forMs);
  if (midi === heard) return;
  heard = midi; drawHeard();
}
export const ring = show;
on('pitch', p => show(p ? p.midi : null));

function press(string, fret) {
  const midi = STRINGS[string] + fret;
  playNote(midi);
  pluck(string, fret);
  show(midi, 900);
  listeners.forEach(fn => fn({ midi, string, fret }));
}
svg.addEventListener('click', e => {
  const r = svg.getBoundingClientRect(), x = e.clientX - r.left, y = (e.clientY - r.top) * H / r.height;
  const string = 4 - Math.max(0, Math.min(4, Math.round((y - TOP) / GAP)));
  let fret = 0;
  while (fret < frets && x > lineX(fret)) fret++;
  at = { string, fret }; keys = false; drawCursor();
  press(string, fret);
});
// From the keyboard: arrows move a ring over the neck, Enter or Space plays that fret.
const tell = () => { document.getElementById('neck-at').textContent = `${STRING_NAMES[at.string]} string, ${at.fret ? `fret ${at.fret}` : 'open'}, ${noteName(STRINGS[at.string] + at.fret)}`; };
svg.addEventListener('focus', () => { keys = svg.matches(':focus-visible'); drawCursor(); });
svg.addEventListener('blur', () => { keys = false; drawCursor(); });
svg.addEventListener('keydown', e => {
  if (!keys || e.ctrlKey || e.metaKey || e.altKey) return;
  const by = { ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
  if (by) {
    at = { string: Math.max(0, Math.min(4, at.string + by[0])), fret: Math.max(0, Math.min(frets, at.fret + by[1])) };
    drawCursor(); bring(at.fret); tell();
  } else if (e.key === 'Enter' || e.key === ' ') { if (!e.repeat) press(at.string, at.fret); }
  else return;
  e.preventDefault(); e.stopPropagation();
});
const resize = new ResizeObserver(draw);
resize.observe(svg);
