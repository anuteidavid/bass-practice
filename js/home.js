// The home page: what the app does, shown on a bass you can turn and pluck, and where your practice stands today.
import { on, audio, drum, input, playNote } from './audio.js';
import { data, dayKey, daysAgo, secondsOn, streak } from './store.js';
import { STRINGS, STRING_NAMES, SHAPES, box, noteName, pitchClass, pretty, spell } from './theory.js';
import { PATTERNS, counts } from './groove-math.js';
import { ALL, NECK } from './lessons.js';
import { nextLesson } from './learn.js';

const $ = id => document.getElementById(id);
const make = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const still = matchMedia('(prefers-reduced-motion: reduce)');
let visible = false, bass = null, asked = false;

// ---- Where you are
const DIV = { 1: 'quarters', 2: 'eighths', 3: 'triplets', 4: 'sixteenths' };
const minutes = () => data.routine.reduce((n, s) => n + s.minutes, 0);
function lastPlayed() {
  for (let i = 0; i < 60; i++) if (secondsOn(dayKey(daysAgo(i))) >= 60) return i;
  return -1;
}
function refresh() {
  const today = Math.round(secondsOn(dayKey()) / 60), whole = minutes(), run = streak(), last = lastPlayed();
  const lesson = nextLesson(), had = ALL.filter(l => data.lessons.done[l.id]).length, take = data.takes.at(-1);
  const fresh = last < 0 && !had && !take;
  $('now-title').textContent = fresh ? 'Where you start' : 'Where you are';
  const rows = [
    ['#today', 'Today', whole ? `${today} of ${whole} minutes` : `${today} minutes`, whole && Math.min(1, today / whole)],
    ['#today', 'Streak', run > 1 ? `${run} days in a row` : last === 0 ? 'First day' : last > 0 ? `Last played ${last === 1 ? 'yesterday' : `${last} days ago`}` : 'Starts with your first minute'],
    ['#neck', 'Next lesson', lesson ? lesson.title : 'All finished'],
    ['#groove', 'Timing', take ? `${Math.abs(take.offset) <= 5 ? 'On the beat' : `${Math.abs(take.offset)} ms ${take.offset < 0 ? 'early' : 'late'}`}, ${DIV[take.division]} at ${+take.bpm}` : 'Not measured yet'],
  ];
  if (lesson?.tool === 'groove') rows[2][0] = '#groove';
  $('now-list').replaceChildren(...rows.map(([href, name, says, part]) => {
    const a = make('a', { href }, make('span', { textContent: name }), ' ', make('b', { textContent: says }));
    if (typeof part === 'number') { const i = make('i'); i.style.setProperty('--part', part); a.append(i); }
    return make('li', {}, a);
  }));
  $('home-start').hidden = $('plan-start').hidden = !data.routine.length;
  $('plan-title').textContent = whole ? `Today’s routine, ${whole} minutes` : 'Your routine is empty';
  $('plan').replaceChildren(...data.routine.map(s => make('li', {}, make('span', { textContent: `${s.minutes} min` }), ' ', make('b', { textContent: s.name }))));
}

// ---- A string sounds: on the bass, in the title, and out loud when you pressed it
let settle;
function sing(string, fret, midi, aloud) {
  if (aloud) playNote(midi);
  bass?.ring(string, fret);
  const word = $('hears'); // low notes are set wide and high ones narrow, as in the tuner
  word.style.setProperty('--wide', `${Math.max(62, Math.min(150, 150 - (midi - 23) * 2.6))}%`);
  clearTimeout(settle);
  settle = setTimeout(() => word.style.removeProperty('--wide'), 700);
}
on('note', ({ midi }) => {
  if (!visible) return;
  const s = STRINGS.findLastIndex(open => midi >= open && midi - open <= 21);
  if (s >= 0) sing(s, midi - STRINGS[s], midi);
});
on('pitch', p => {
  if (!visible) return;
  bass?.peg(p ? p.midi + p.cents / 100 : null);
  if (!p) return;
  const c = Math.round(p.cents);
  $('home-heard').textContent = `${noteName(p.midi)}, ${Math.abs(c) <= 4 ? 'in tune' : `${Math.abs(c)} cents ${c < 0 ? 'flat' : 'sharp'}`}`;
});
on('state', () => {
  $('home-listen').textContent = input.live ? 'Stop listening' : 'Listen to my bass';
  $('home-heard').textContent = input.error || (input.live ? 'Listening. Play a string.' : 'No bass at hand? Press a string here, or on the bass itself.');
});

// ---- Shapes on the neck
const SHOWN = [['E', 'Minor pentatonic', 0], ['G', 'Major', 2], ['A', 'Blues', 5], ['C', 'Major 7', 2]];
let shape = 0, notes = [], timers = [];
const hush = () => { timers.forEach(clearTimeout); timers = []; $('shape-play').textContent = 'Hear it'; };
function drawShape(i) {
  hush();
  shape = i;
  const [root, name, fret] = SHOWN[i], kind = SHAPES.find(s => s.name === name), tones = spell(root, kind.degrees);
  notes = box(tones, fret);
  bass?.marks(notes.map(n => ({ string: n.string, fret: n.fret, label: n.name, root: n.pc === pitchClass(root) })));
  [...$('shapes').children].forEach((b, n) => b.setAttribute('aria-pressed', n === i));
  $('shape-now').textContent = `${tones.map(t => t.name).join(' ')}. ${kind.about}`;
}
function playShape() {
  if (timers.length) return hush();
  const from = Math.max(0, notes.findIndex(n => n.pc === pitchClass(SHOWN[shape][0]))), line = notes.slice(from);
  $('shape-play').textContent = 'Stop';
  timers = line.map((n, i) => setTimeout(() => sing(n.string, n.fret, n.midi, true), i * 260));
  timers.push(setTimeout(hush, line.length * 260 + 300));
}

// ---- A beat to look at and hear
let pattern = 'Rock', beat = null;
const LANES = [['h', 'Hat'], ['s', 'Snare'], ['k', 'Kick']];
function drawBeat() {
  const p = PATTERNS[pattern], n = p.steps;
  $('beat').style.setProperty('--n', n);
  $('beat').replaceChildren(...LANES.flatMap(([k, name]) => [make('span', { textContent: name }), ...[...p[k]].map((c, i) => make('i', { className: `${c === 'x' ? 'hit' : ''}${i % (n / p.beats) ? '' : ' beat'}` }))]),
    make('span'), ...counts(p).map((c, i) => make('em', { textContent: c, className: i % (n / p.beats) ? '' : 'beat' })));
  [...$('beat-names').children].forEach(b => b.setAttribute('aria-pressed', b.textContent === pattern));
}
function stopBeat() {
  if (!beat) return;
  clearInterval(beat.timer); cancelAnimationFrame(beat.raf); beat.out.gain.setTargetAtTime(0, audio().currentTime, 0.02);
  beat = null;
  $('beat-play').textContent = 'Play the beat'; $('beat-play').setAttribute('aria-pressed', false);
  $('beat').querySelectorAll('.now').forEach(e => e.classList.remove('now'));
}
function startBeat() {
  const ac = audio(), out = ac.createGain(), mine = beat = { out, step: 0, next: ac.currentTime + 0.08, shown: [] };
  out.gain.value = 0.7; out.connect(ac.destination);
  const plan = () => {
    const p = PATTERNS[pattern], len = 60 / 92 * p.beats / p.steps;
    if (mine.next < ac.currentTime) mine.next = ac.currentTime + 0.05; // the tab was asleep
    while (mine.next < ac.currentTime + 0.12) {
      const i = mine.step % p.steps;
      for (const [k] of LANES) if (p[k][i] === 'x') drum[k](out, mine.next);
      mine.shown.push({ i, n: p.steps, t: mine.next, kick: p.k[i] === 'x' });
      mine.step = i + 1; mine.next += len;
    }
  };
  const show = () => {
    if (beat !== mine) return;
    mine.raf = requestAnimationFrame(show);
    let hit;
    while (mine.shown[0]?.t <= ac.currentTime) hit = mine.shown.shift();
    if (!hit) return;
    const cells = $('beat').children;
    $('beat').querySelectorAll('.now').forEach(e => e.classList.remove('now'));
    for (let row = 0; row < 4; row++) cells[row * (hit.n + 1) + 1 + hit.i]?.classList.add('now');
    if (hit.kick) bass?.ring(1, 0, 0.8);
  };
  mine.timer = setInterval(plan, 25); plan(); show();
  $('beat-play').textContent = 'Stop'; $('beat-play').setAttribute('aria-pressed', true);
}

// ---- Tabs
async function drawTabs() {
  try {
    const all = await (await fetch('tabs/index.json')).json(), pick = kind => all.filter(t => t.kind === kind);
    $('tabs-title').textContent = `${all.length} tabs to play along with`;
    const says = { Songs: 'songs everyone knows', Styles: 'styles', Bach: 'cello suite movements by Bach' };
    $('tabs-list').replaceChildren(...['Songs', 'Styles', 'Bach'].map(k => {
      const own = pick(k), some = [own[1], own[Math.floor(own.length / 2)], own.at(-1)].map(t => t.title.replace(/^Cello /, '')).join(', ');
      return make('li', {}, make('b', { textContent: `${own.length} ${says[k]}` }), ' ', make('span', { textContent: some }));
    }));
  } catch { $('tabs-list').replaceChildren(); }
}

// ---- The bass and the scroll
const tall = matchMedia('(max-width: 860px), (max-aspect-ratio: 19/20)');
const scenes = [...document.querySelectorAll('#home > .scene')];
function place(now) {
  if (!visible) return;
  // Each scene's middle is its stop. In between, the bass is on its way from one to the next.
  // Where the words lie under the bass, it is the end of the card instead: that is where it stops, just above the menu.
  const mid = tall.matches ? innerHeight - 90 : innerHeight / 2;
  const tops = scenes.map(s => { if (tall.matches) return s.querySelector('.slab').getBoundingClientRect().bottom; const r = s.getBoundingClientRect(); return r.top + r.height / 2; });
  let n = 0;
  while (n < tops.length - 1 && tops[n + 1] < mid) n++;
  const rest = 0.22, raw = n < tops.length - 1 ? (mid - tops[n]) / (tops[n + 1] - tops[n]) : 0;
  const at = n + Math.max(0, Math.min(1, (raw - rest) / (1 - 2 * rest)));
  bass?.go(at, scrollY / innerHeight, now === true);
  if (at > 0.4) bass?.rest();
  $('stage').classList.toggle('grab', at < 0.4); // only the hero's bass turns; further down a drag should scroll
  // Off-screen parts go quiet.
  if (beat && Math.abs(at - 3) > 0.8) stopBeat();
  if (timers.length && Math.abs(at - 2) > 0.8) hush();
}
async function load() {
  if (asked) return;
  asked = true;
  try {
    const { stage } = await import('./stage.js');
    const made = await stage($('bass'), {
      file: 'assets/bass.glb', still: still.matches,
      onPluck: ({ string, fret, midi }) => sing(string, fret, midi, true),
      onTurn: deg => { $('turn').value = ((deg + 180) % 360 + 360) % 360 - 180; },
    });
    bass = made;
    place(true); drawShape(shape);
    bass.run(visible && !document.hidden);
    $('stage').classList.add('ready');
    $('turn-pick').hidden = false;
  } catch (e) { console.warn('The 3D bass didn’t start, so its picture stays.', e); }
}

export const active = () => false;
export const the3d = () => bass;
export function show(is) {
  visible = is;
  $('home').hidden = !is;
  if (!is) { stopBeat(); hush(); bass?.run(false); return; }
  refresh(); load(); place(true);
  bass?.run(!document.hidden);
}
export function init() {
  $('home-start').onclick = $('plan-start').onclick = () => $('begin').click();
  $('home-listen').onclick = () => $('listen').click();
  $('open-strings').replaceChildren(...STRING_NAMES.map((name, s) => make('button', { textContent: name, onclick: () => sing(s, 0, STRINGS[s], true) })));
  $('shapes').replaceChildren(...SHOWN.map(([root, name], i) => make('button', { textContent: `${pretty(root)} ${name.toLowerCase()}`, onclick: () => drawShape(i) })));
  $('beat-names').replaceChildren(...['Rock', 'Funk', 'Disco', 'Bossa', 'Shuffle'].map(name => make('button', { textContent: name, onclick: () => { pattern = name; drawBeat(); } })));
  $('lesson-total').textContent = `${NECK.length} short lessons`;
  $('shape-play').onclick = playShape;
  $('beat-play').onclick = () => beat ? stopBeat() : startBeat();
  $('turn').oninput = e => bass?.turn(+e.target.value);
  drawShape(0); drawBeat(); drawTabs();
  addEventListener('scroll', place, { passive: true });
  addEventListener('resize', place);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopBeat(); bass?.run(visible && !document.hidden); });
  addEventListener('take', () => { if (visible) refresh(); });
}
