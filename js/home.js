// The first page: the bass, where you are in your practice, and what each part of the app does.
import { data, dayKey, secondsOn, streak } from './store.js';
import { nextLesson } from './learn.js';
import { ALL } from './lessons.js';
import { allSongs } from './library.js';
import { STRINGS, STRING_NAMES, noteName } from './theory.js';
import { on, input, playNote } from './audio.js';
import * as songs from './songs.js';

const $ = id => document.getElementById(id), home = $('home'), canvas = $('bass3d');
const still = matchMedia('(prefers-reduced-motion: reduce)');
let shown = false, bass = null, loading = null, openTool;
export const active = () => false;

// ---- Where you are
const press = id => () => $(id).click(); // the same button, on its own screen
function rows(song) {
  const l = nextLesson(), had = ALL.filter(x => data.lessons.done[x.id]).length, t = data.takes.at(-1), f = data.finds.at(-1);
  return [
    l ? ['Next lesson', l.title, `${had} of ${ALL.length} done`, press('open-lesson')] : ['Lessons', 'All of them done', `${ALL.length} of ${ALL.length}`, () => openTool('neck', { mode: 'learn' })],
    song ? ['Last song', song.title, song.speed === 1 ? 'full speed' : `at ${Math.round(song.speed * 100)}% speed`, () => { openTool('songs'); songs.open(song.id); }] : ['Songs', 'Pick your first tab', '', () => openTool('songs')],
    t ? ['Timing', Math.abs(t.offset) <= 5 ? 'On the beat' : `${Math.abs(t.offset)} ms ${t.offset < 0 ? 'early' : 'late'}`, `at ${+t.bpm} BPM`, () => openTool('groove')] : ['Timing', 'Not measured yet', '', () => openTool('groove')],
    f ? ['Finding notes', `${+f.seconds} seconds a note`, f.helped ? `${+f.helped} with help` : 'without help', () => openTool('neck', { mode: 'find' })] : ['Finding notes', 'Not tried yet', '', () => openTool('neck', { mode: 'find' })],
  ];
}
function draw(song) {
  const mins = Math.floor(secondsOn(dayKey()) / 60), plan = data.routine.reduce((n, s) => n + s.minutes, 0), run = streak();
  $('home-now').textContent = !plan ? `${mins} minutes today` : mins >= plan ? `${mins} minutes today. That’s all of it.` : `${mins} of ${plan} minutes today`;
  $('home-streak').textContent = run > 1 ? `${run} days in a row.` : mins ? 'Good start.' : 'Nothing played yet today.';
  $('home-fill').setAttribute('aria-label', $('home-now').textContent);
  $('home-fill').style.setProperty('--part', plan ? Math.min(1, mins / plan) : 0);
  $('home-start').disabled = $('home-start-2').disabled = !data.routine.length;
  $('home-rows').replaceChildren(...rows(song).map(([what, main, more, go]) => {
    const li = document.createElement('li'), b = document.createElement('button');
    for (const [cls, text] of [['what', what], ['main-line', main], ['more', more]]) { const s = document.createElement('span'); s.className = cls; s.textContent = text; b.append(s, ' '); }
    b.onclick = go; li.append(b);
    return li;
  }));
}
export function refresh() {
  draw(null);
  allSongs().then(([s]) => { if (shown && s) draw(s); }).catch(() => {}); // storage can be blocked
}

// ---- The bass follows the page
const stops = [...home.querySelectorAll('.stop')];
function follow() {
  if (!shown || !bass) return;
  const mid = innerHeight / 2, at = stops.map(s => { const r = s.getBoundingClientRect(); return r.top + r.height / 2 - mid; });
  let i = at.findLastIndex(y => y <= 0);
  if (i < 0) return bass.go(stops[0].dataset.stop, stops[0].dataset.stop, 0);
  if (i === stops.length - 1) return bass.go(stops[i].dataset.stop, stops[i].dataset.stop, 0);
  // Hold still while a card is read, and move between cards.
  const part = Math.max(0, Math.min(1, (-at[i] / (at[i + 1] - at[i]) - 0.18) / 0.64));
  bass.go(stops[i].dataset.stop, stops[i + 1].dataset.stop, part);
}
function plain() { $('bass-still').hidden = false; canvas.hidden = true; }
// Without a graphics card the browser would draw it on the processor and slow everything down.
function fast() {
  const g = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
  g?.getExtension('WEBGL_lose_context')?.loseContext();
  return !!g;
}
function load() {
  if (loading) return;
  if (navigator.connection?.saveData || !fast()) { loading = true; return plain(); }
  loading = import('./bass3d.js').then(m => m.mount(canvas, { still: () => still.matches, onPluck: ({ string, fret }) => playNote(STRINGS[string] + fret) })).then(b => {
    bass = b; follow(); bass.run(shown && !document.hidden); canvas.classList.add('ready');
  }).catch(e => { console.warn(e); plain(); }); // no WebGL: a picture of it instead
}
const near = midi => { let s = -1; STRINGS.forEach((o, i) => { if (o <= midi) s = i; }); return s; };
on('note', ({ midi }) => { const s = near(midi); if (shown && s >= 0) bass?.pluck(s, midi - STRINGS[s]); });
on('pitch', p => {
  if (!shown || !input.live) return;
  if (!p) return bass?.turn(-1, 0);
  const s = STRINGS.indexOf(p.midi), c = Math.round(p.cents);
  if (s < 0) { $('home-tune').textContent = `That’s ${noteName(p.midi)}. Play an open string to tune it.`; return; }
  bass?.turn(s, c / 25);
  $('home-tune').textContent = Math.abs(c) <= 4 ? `The ${STRING_NAMES[s]} string is in tune.` : `The ${STRING_NAMES[s]} string is ${Math.abs(c)} cents ${c < 0 ? 'flat. Tighten it.' : 'sharp. Loosen it.'}`;
});
function listening() {
  $('home-listen').textContent = input.live ? 'Stop listening' : 'Listen';
  $('home-tune').textContent = input.error || (input.live ? 'Play an open string.' : 'Turn on Listen and play a string. The app names it and says how far off it is.');
}

export function show(is) {
  shown = is;
  if (is) { refresh(); (window.requestIdleCallback || setTimeout)(load); requestAnimationFrame(follow); }
  bass?.run(is && !document.hidden);
}
export function init(open) {
  openTool = open;
  $('home-start').onclick = $('home-start-2').onclick = press('begin');
  $('home-more').onclick = () => $('where').scrollIntoView({ behavior: still.matches ? 'auto' : 'smooth' });
  $('home-listen').onclick = press('listen');
  $('home-strings').append(...STRING_NAMES.map((name, s) => {
    const b = document.createElement('button');
    b.textContent = name; b.setAttribute('aria-label', `Play the open ${name} string`);
    b.onclick = () => { playNote(STRINGS[s]); bass?.pluck(s); };
    return b;
  }));
  on('state', listening);
  addEventListener('scroll', follow, { passive: true }); addEventListener('resize', follow);
  document.addEventListener('visibilitychange', () => bass?.run(shown && !document.hidden));
  const seen = new IntersectionObserver(list => list.forEach(e => e.target.classList.toggle('in', e.isIntersecting)), { threshold: 0.25 });
  stops.forEach(s => seen.observe(s));
}
