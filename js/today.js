import { nextLesson, open as openLesson, openRhythm } from './learn.js';
import { ALL } from './lessons.js';
import { offerUndo } from './undo.js';
import { mark } from './neck.js';
import { SHAPES, spell, box, properRoot, pitchClass } from './theory.js';
import { data, save, secondsOn, dayKey, daysAgo, streak, restore } from './store.js';

const $ = id => document.getElementById(id);
const TOOLS = { groove: 'Groove', neck: 'Neck', songs: 'Songs' };
const DIV = { 1: 'quarters', 2: 'eighths', 3: 'triplets', 4: 'sixteenths' };
let openTool, session = null;
const lessonTool = l => l.tool === 'neck' ? { mode: 'learn' } : l.set;
const mins = s => `${Math.round(s / 60)} min`;
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// ---- Session clock ----
function begin(i = 0) {
  const step = data.routine[i];
  if (!step) {
    session = null;
    $('session').hidden = true;
    openTool('today');
    $('today-title').textContent = 'That’s the whole routine';
    return;
  }
  mark([]);
  session = { i, end: performance.now() + step.minutes * 60000, left: null };
  $('session').hidden = false;
  openTool(step.tool, step.set);
  tick();
}
function tick() {
  if (!session) return;
  const step = data.routine[session.i];
  if (!step) return begin(session.i);
  const left = session.left ?? (session.end - performance.now()) / 1000;
  if (left <= 0) return begin(session.i + 1);
  $('session-name').textContent = step.name;
  $('session-left').textContent = clock(Math.ceil(left));
  const next = data.routine[session.i + 1];
  $('session-next').textContent = next ? `Next: ${next.name}` : 'Last one';
  $('session-pause').textContent = session.left == null ? 'Pause' : 'Resume';
}
export const running = () => !!session && session.left == null;
const quit = () => { session = null; $('session').hidden = true; };

// ---- Routine ----
// Pointing at a step that has notes shows them on the neck.
function preview(i) {
  const set = data.routine[i]?.set, shape = set?.mode === 'shapes' && SHAPES.find(x => x.name === set.shape);
  if (!shape) return mark([]);
  const tones = spell(properRoot(set.root, shape.degrees), shape.degrees);
  mark(box(tones, set.fret || 0).map(t => ({ ...t, label: t.name, kind: t.pc === pitchClass(set.root) ? 'root' : '' })));
}
const hush = () => { if (!$('today').hidden) mark([]); };
function drawRoutine() {
  const editing = $('routine').classList.contains('editing');
  $('routine-edit').textContent = editing ? 'Done' : 'Edit routine';
  $('add-step').hidden = !editing;
  $('begin').disabled = !data.routine.length;
  $('today-title').textContent = data.routine.length ? `${data.routine.reduce((n, s) => n + s.minutes, 0)} minutes today` : 'Your routine is empty';
  $('routine').replaceChildren(...data.routine.map((s, i) => {
    const li = document.createElement('li');
    const button = (text, label, fn, off) => { const b = document.createElement('button'); b.textContent = text; b.className = 'quiet'; b.disabled = !!off; b.setAttribute('aria-label', `${label} ${s.name}`); b.onclick = fn; return b; };
    const name = document.createElement('span'); name.className = 'step-name'; name.textContent = s.name;
    if (!editing) {
      const m = document.createElement('span'); m.className = 'step-min'; m.textContent = `${s.minutes} min`;
      const go = document.createElement('button'), start = document.createElement('span');
      go.className = 'step'; start.className = 'sr'; start.textContent = 'Start at ';
      go.append(start, m, ' ', name);
      go.onclick = () => begin(i);
      go.onpointerenter = e => { if (e.pointerType === 'mouse') preview(i); };
      go.onpointerleave = hush;
      go.onfocus = () => { if (go.matches(':focus-visible')) preview(i); };
      go.onblur = hush;
      li.append(go);
      return li;
    }
    const m = document.createElement('input');
    Object.assign(m, { type: 'number', min: 1, max: 60, value: s.minutes, id: `min-${s.id}` });
    m.setAttribute('aria-label', `Minutes for ${s.name}`);
    m.onchange = () => { s.minutes = Math.max(1, Math.min(60, Math.round(+m.value) || 1)); save(); drawRoutine(); };
    const move = by => () => { const [x] = data.routine.splice(i, 1); data.routine.splice(i + by, 0, x); save(); drawRoutine(); };
    li.append(m, name, button('Up', 'Move up', move(-1), i === 0), button('Down', 'Move down', move(1), i === data.routine.length - 1),
      button('Remove', 'Remove', () => { data.routine.splice(i, 1); save(); drawRoutine(); offerUndo(s.name, () => { data.routine.splice(i, 0, s); save(); drawRoutine(); }); }));
    return li;
  }));
}

// ---- Progress ----
export function refresh() {
  const days = Array.from({ length: 14 }, (_, i) => { const d = daysAgo(13 - i); return { d, s: secondsOn(dayKey(d)) }; });
  const played = data.takes.length + data.finds.length > 0;
  const max = Math.max(1200, ...days.map(x => x.s)), total = days.reduce((n, x) => n + x.s, 0), run = streak();
  $('progress-title').textContent = total < 60 ? played ? 'Your last results' : 'Your practice will show up here' : `${mins(total)} in the last two weeks`;
  $('progress-empty').hidden = total >= 60 || played;
  const weekday = (new Date().getDay() + 6) % 7;
  $('week').innerHTML = [...'MTWTFSS'].map((d, i) => `<li${i === weekday ? ' class="today"' : ''}>${d}</li>`).join('');
  $('streak').textContent = run > 1 ? `${run} days in a row` : '';
  $('days').hidden = total < 60;
  $('days').innerHTML = days.map(({ d, s }, i) => {
    const day = d.toLocaleDateString('en', { weekday: 'short' });
    return `<li class="${i === 13 ? 'today' : ''}"><b>${s >= 60 ? Math.round(s / 60) : ''}</b><i style="height:${s / max * 100}%"></i><span aria-hidden="true">${day[0]}</span><span class="sr">${day} ${d.getDate()}: ${mins(s)}</span></li>`;
  }).join('');
  const when = t => new Date(t).toLocaleDateString('en', { month: 'short', day: 'numeric' });
  const rows = [
    ...data.takes.slice(-8).map(t => [t.at, `${+t.bpm} BPM ${DIV[t.division] || ''}`, Math.abs(t.offset) <= 5 ? 'on the beat' : `${Math.abs(t.offset)} ms ${t.offset < 0 ? 'early' : 'late'}`, `varies ${+t.spread} ms`]),
    ...data.finds.slice(-8).map(f => [f.at, 'Found 20 notes', `${+f.seconds} s each`, f.helped ? `${+f.helped} with help` : 'no help']),
  ].sort((a, b) => b[0] - a[0]).slice(0, 6);
  $('results').hidden = !rows.length;
  $('results-body').replaceChildren(...rows.map(r => { const tr = document.createElement('tr'); [when(r[0]), ...r.slice(1)].forEach(v => { const td = document.createElement('td'); td.textContent = v; tr.append(td); }); return tr; }));
  // Highest tempo per note value where the hits stayed within 20 ms.
  const best = Object.entries(DIV).map(([d, name]) => {
    const ok = data.takes.filter(t => t.division == d && t.spread <= 20);
    return ok.length && `${name} at ${Math.max(...ok.map(t => +t.bpm))} BPM`;
  }).filter(Boolean);
  $('best').textContent = best.length ? `Fastest you’ve played steadily: ${best.join(', ')}.` : '';
  const l = nextLesson(), had = ALL.filter(x => data.lessons.done[x.id]).length;
  $('next-lesson').textContent = l ? l.title : 'You’ve finished every lesson';
  $('lesson-progress').textContent = had ? `${had} of ${ALL.length} lessons done` : `${ALL.length} short lessons on your own neck, from half steps to walking lines.`;
  $('open-lesson').hidden = !l;
  drawRoutine();
}

export function init(open) {
  openTool = open;
  $('begin').onclick = () => begin(0);
  $('open-lesson').onclick = () => {
    const l = nextLesson();
    openTool(l.tool, lessonTool(l));
    l.tool === 'neck' ? openLesson(l.id) : openRhythm(l.id);
  };
  $('session-skip').onclick = () => begin(session.i + 1);
  $('session-end').onclick = quit;
  $('session-pause').onclick = () => {
    if (session.left == null) session.left = (session.end - performance.now()) / 1000;
    else { session.end = performance.now() + session.left * 1000; session.left = null; }
    tick();
  };
  $('routine-edit').onclick = () => { $('routine').classList.toggle('editing'); if (session) quit(); drawRoutine(); };
  $('add-step').onsubmit = e => {
    e.preventDefault();
    const tool = $('new-tool').value;
    // Keeps the tool's current settings, so the step opens the way it is set up now.
    const set = tool === 'songs' ? {} : structuredClone(data[tool]);
    data.routine.push({ id: Date.now(), name: $('new-name').value.trim() || TOOLS[tool], minutes: Math.max(1, Math.min(60, +$('new-min').value || 5)), tool, set });
    save(); $('new-name').value = ''; drawRoutine();
  };
  $('backup').onclick = () => {
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.href = url; a.download = `bass-practice-${dayKey()}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  $('restore').onchange = async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try { restore(await file.text()); location.reload(); }
    catch { $('backup-note').textContent = 'That file isn’t a practice backup. Nothing was changed.'; }
  };
  setInterval(tick, 250);
  addEventListener('take', refresh);
  refresh();
}
