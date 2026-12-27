// The theory lessons: a list, one step at a time, and a check on what you play.
import { on, input, playNote } from './audio.js';
import { mark, onTap, ring, lead } from './neck.js';
import { data, save } from './store.js';
import { spell, noteName, pitchClass } from './theory.js';
import { ruler } from './ruler.js';
import { NECK, RHYTHM, ALL } from './lessons.js';
import { takeResult } from './groove-math.js';

const $ = id => document.getElementById(id);
const make = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const done = id => !!data.lessons.done[id];
export const nextLesson = () => ALL.find(l => !done(l.id));
export function finish(id) {
  if (!done(id)) { data.lessons.done[id] = Date.now(); save(); }
  dispatchEvent(new Event('take'));
}
const CHECK = '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M4 10.5 8.5 15 16 5.5" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
// Lessons under group headings. With folds, only the current group starts open, and the rest stay as you left them until you change lesson.
export function list(box, lessons, current, open, folds) {
  const moved = box.dataset.current !== current, wasOpen = new Set([...box.querySelectorAll('details[open]')].map(d => d.dataset.group));
  box.dataset.current = current || '';
  box.replaceChildren(...[...new Set(lessons.map(l => l.group))].map(name => {
    const own = lessons.filter(l => l.group === name), count = make('span', { textContent: `${own.filter(l => done(l.id)).length} of ${own.length}` });
    const items = make('ol', {}, ...own.map(l => {
      const b = make('button', { onclick: () => open(l.id) }, make('span', { textContent: l.title }));
      if (l.id === current) b.setAttribute('aria-current', 'true');
      if (done(l.id)) { b.insertAdjacentHTML('beforeend', CHECK); b.append(make('span', { className: 'sr', textContent: 'done' })); }
      return make('li', {}, b);
    }));
    if (!folds) return make('li', {}, make('h3', {}, make('span', { textContent: name }), count), items);
    const d = make('details', { open: moved ? own.some(l => l.id === current) : wasOpen.has(name) }, make('summary', {}, make('span', { textContent: name }), count), items);
    d.dataset.group = name;
    return make('li', {}, d);
  }));
}

// ---- Playing examples
let timers = [];
export function hush() { timers.forEach(clearTimeout); timers = []; }
export function hear(notes, gap = 420) {
  hush();
  notes.forEach((n, i) => timers.push(setTimeout(() => {
    if (Array.isArray(n)) n.forEach(m => playNote(m, 0.11));
    else { playNote(n); ring(n, gap - 40); }
  }, i * gap)));
}

// ---- The open lesson
let visible = false, step = 0, at = 0, solved = false, helped = false, message = '', wrong = false, quiz = null;
const played = {}; // steps solved since the page opened, by lesson. A lesson is done once all of its tasks are.
const lesson = () => NECK.find(l => l.id === data.lessons.at) || NECK.find(l => !done(l.id)) || NECK[0];
const now = () => lesson().steps[step];
const isTask = s => !!(s.play || s.find || s.ear);
const solve = () => { solved = true; (played[lesson().id] ??= new Set()).add(step); };
const unplayed = l => l.steps.flatMap((s, i) => isTask(s) && !played[l.id]?.has(i) ? [i] : []);
export const active = () => visible;
// Start reading at the title, which may be behind the neck or above the list you pressed.
const arrive = stay => { if (!visible) return; const t = $('lesson-title'); t.focus({ preventScroll: true }); stay ? t.scrollIntoView({ block: 'nearest' }) : lead(t); };
export function open(id) { data.lessons.at = id; save(); step = 0; begin(); arrive(true); }
function begin() {
  hush();
  at = 0; helped = false; message = ''; wrong = false; quiz = null;
  const s = now();
  solved = !isTask(s);
  if (s.ear) ask();
  render();
}
function ask() {
  const last = quiz?.pick, choices = now().ear;
  quiz = { right: quiz?.right || 0, pick: Math.floor(Math.random() * choices.length) };
  if (quiz.pick === last) quiz.pick = (quiz.pick + 1) % choices.length;
}
function guess(i) {
  const [name, sound] = now().ear[quiz.pick];
  if (i !== quiz.pick) { message = 'Not that one. Listen again.'; wrong = true; render(); hear(sound); return; }
  quiz.right++; wrong = false;
  message = quiz.right >= 4 ? `${name}. That’s four right.` : `Yes, ${/^[A-Z][a-z]/.test(name) ? name[0].toLowerCase() + name.slice(1) : name}. Here’s another.`;
  if (quiz.right >= 4) solve();
  ask(); render();
  if (!solved) timers.push(setTimeout(() => hear(now().ear[quiz.pick][1]), 900));
}
function answer(midi) {
  if (!visible || solved) return;
  const s = now(), name = n => noteName(midi, n.label.includes('♯') ? true : n.label.includes('♭') ? false : undefined);
  if (s.play) {
    const want = s.play[at];
    if (midi === want.midi) { message = ''; wrong = false; if (++at === s.play.length) { solve(); message = 'That’s it.'; } }
    else if (midi !== s.play[at - 1]?.midi) { message = `That was ${name(want)}. Play ${want.label}.`; wrong = true; }
  } else if (s.find) {
    if (midi === s.find.midi) { solve(); message = `Yes, ${s.find.label}.`; }
    else if ((midi - s.find.midi) % 12 === 0) { message = 'Right note, but in another octave.'; wrong = false; }
    else { message = `That was ${name(s.find)}. Try again.`; wrong = true; }
  }
  render();
}
function next() {
  if (step < lesson().steps.length - 1) { step++; begin(); arrive(); return; }
  const l = lesson();
  if (!unplayed(l).length) finish(l.id);
  const after = NECK[NECK.indexOf(l) + 1];
  if (after) open(after.id); else { step = 0; begin(); arrive(); }
}
const sound = s => s.hear || s.play?.map(n => n.midi) || (s.ladder && spell(s.ladder[0], s.ladder[1].split(' ')).map(t => 36 + (t.pc - pitchClass(s.ladder[0]) + 12) % 12));

function render() {
  if (!visible) return;
  const l = lesson(), s = now(), last = step === l.steps.length - 1, left = unplayed(l), ready = !left.includes(step);
  const earlier = last && !done(l.id) ? left.filter(i => i !== step).map(i => i + 1) : [];
  list($('lesson-list'), NECK, l.id, open, true);
  $('lesson-title').textContent = l.title;
  $('lesson-count').textContent = `Step ${step + 1} of ${l.steps.length}${earlier.length ? `. Still to play: step${earlier.length > 1 ? 's' : ''} ${earlier.join(', ')}` : ''}`;
  $('lesson-text').textContent = s.text;
  $('lesson-ruler').hidden = !s.ladder;
  if (s.ladder) ruler($('lesson-ruler'), s.ladder[0], s.ladder[1].split(' '));
  $('lesson-table').hidden = !s.table;
  if (s.table) $('lesson-table').replaceChildren(make('tbody', {}, ...s.table.map(r => make('tr', {}, ...r.map(c => make('td', { textContent: c }))))));
  const how = input.live ? 'Play it on your bass.' : 'Press it on the neck, or turn on Listen.';
  $('lesson-task').textContent = s.ask || (s.play ? solved ? `You played ${s.play.map(n => n.label).join(' ')}` : `Play ${s.play[at].label}${at ? '' : ' first'}` : s.ear ? 'What do you hear?' : '');
  $('lesson-task').hidden = !$('lesson-task').textContent;
  $('lesson-said').textContent = message || ((s.find || s.play && !at) && !solved ? how : '');
  $('lesson-said').className = solved ? 'right' : wrong ? 'wrong' : '';
  $('lesson-choices').hidden = !s.ear;
  if (s.ear) $('lesson-choices').replaceChildren(...s.ear.map(([name], i) => make('button', { textContent: name, onclick: () => guess(i), disabled: solved })));
  $('lesson-hear').hidden = !s.ear && !sound(s);
  $('lesson-hear').textContent = s.ear ? 'Play the sound' : 'Hear it';
  $('lesson-help').hidden = !s.find || solved || helped;
  $('lesson-back').disabled = step === 0;
  $('lesson-next').textContent = last ? left.length && !done(l.id) ? 'Skip lesson' : 'Finish lesson' : ready ? 'Next step' : 'Skip step';
  $('lesson-next').className = ready && !earlier.length ? 'main' : '';
  const marks = (s.show || []).map(n => ({ ...n }));
  if (s.play) marks.splice(0, marks.length, ...s.play.map((n, i) => ({ ...n, kind: solved ? n.kind : i === at ? 'next' : 'dim' })).filter((n, i, all) => all.findIndex(m => m.midi === n.midi && m.string === n.string && m.kind === 'next') < 0 || n.kind === 'next'));
  if (s.find && (solved || helped)) marks.push({ ...s.find, kind: 'next' });
  mark(marks);
}
export function show(is) {
  if (is === visible) return is && render();
  visible = is;
  $('learn').hidden = !is;
  if (is) begin(); else hush();
}
export const toggle = () => { const s = now(), n = s.ear ? s.ear[quiz.pick][1] : sound(s); if (n) hear(n); };

// ---- Rhythm lessons, on the Groove screen
let rhythm = null, startRhythm;
// Groove has two sides, like Neck: the drums, and the list of lessons that set them up.
export function grooveSide(lessons) {
  $('groove-tools').hidden = lessons; $('groove-list').hidden = !lessons;
  $('groove-practice').setAttribute('aria-pressed', !lessons);
  $('groove-lessons').setAttribute('aria-pressed', lessons);
}
export function openRhythm(id) {
  grooveSide(false);
  rhythm = RHYTHM.find(l => l.id === id) || null;
  if (rhythm) startRhythm(rhythm.set);
  drawRhythm();
}
export function drawRhythm() {
  list($('rhythm-list'), RHYTHM, rhythm?.id, id => { openRhythm(id); $('rhythm-title').focus({ preventScroll: true }); $('rhythm-now').scrollIntoView({ block: 'nearest' }); });
  $('rhythm-now').hidden = !rhythm;
  if (!rhythm) return;
  $('rhythm-title').textContent = rhythm.title;
  $('rhythm-text').textContent = rhythm.text;
  $('rhythm-done').textContent = done(rhythm.id) ? (RHYTHM.at(-1) === rhythm ? 'Close lesson' : 'Next lesson') : 'Mark as done';
  $('rhythm-goal').textContent = done(rhythm.id) ? 'Done. Play it again any time.' : input.live ? `Play at least 16 notes at ${rhythm.set.bpm} BPM or faster, then stop. If they vary by 30 ms or less, the lesson is done.` : 'With Listen on, the app checks this for you.';
}
// A finished take counts when it was steady, at the lesson's tempo or faster.
export function rhythmTake(take) {
  const s = rhythm?.set;
  const result = s && takeResult(s, take);
  if (result === 'done') finish(rhythm.id);
  drawRhythm();
  if (result === 'slow' && !done(rhythm.id)) $('rhythm-goal').textContent = `Steady, but at ${take.bpm} BPM. Play it at ${s.bpm} BPM or faster to finish the lesson.`;
}

export function init(setGroove) {
  startRhythm = setGroove;
  $('lesson-next').onclick = next;
  $('lesson-back').onclick = () => { if (step) { step--; begin(); arrive(); } };
  $('lesson-hear').onclick = toggle;
  $('lesson-help').onclick = () => { helped = true; render(); };
  $('rhythm-close').onclick = () => { rhythm = null; drawRhythm(); };
  $('rhythm-done').onclick = () => {
    if (!done(rhythm.id)) { finish(rhythm.id); return drawRhythm(); }
    const after = RHYTHM[RHYTHM.indexOf(rhythm) + 1];
    openRhythm(after?.id);
  };
  on('note', n => answer(n.midi));
  onTap(n => answer(n.midi));
  on('state', () => { render(); drawRhythm(); });
  drawRhythm();
}
