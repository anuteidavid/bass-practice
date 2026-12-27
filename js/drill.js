import { on, input } from './audio.js';
import { mark, onTap, visibleFrets, lead } from './neck.js';
import { data, save } from './store.js';
import * as learn from './learn.js';
import { ruler } from './ruler.js';
import { STRINGS, STRING_NAMES, ROOTS, SHAPES, spell, box, runThrough, noteName, pretty, pitchClass, properRoot, rootLabel } from './theory.js';

const $ = id => document.getElementById(id);
let visible = false, find = null, run = null;
const learning = () => data.neck.mode === 'learn';
export const active = () => !!find || !!run || learn.active();
const drilling = () => !!find || !!run;

// ---- Find notes ----
const ROUND = 20;
function nextFind() {
  const top = Math.min(data.neck.maxFret, visibleFrets()), last = find.target;
  let string, fret;
  do {
    string = Math.floor(Math.random() * 5);
    fret = 1 + Math.floor(Math.random() * top);
  } while (last && last.string === string && last.fret === fret);
  const midi = STRINGS[string] + fret;
  find.target = { string, fret, midi, name: noteName(midi, Math.random() < 0.5) };
  find.shown = false; find.wrong = ''; find.since = performance.now();
  render();
}
function answer(midi, string) {
  if (find) {
    const t = find.target;
    if (midi === t.midi && (string == null || string === t.string)) {
      find.times.push((performance.now() - find.since) / 1000);
      if (find.shown) find.helped++;
      if (find.times.length === ROUND) return finish();
      return nextFind();
    }
    find.wrong = midi === t.midi ? `Right pitch, but on the ${STRING_NAMES[string]} string.`
      : (midi - t.midi) % 12 === 0 ? `That’s the right note in another octave.` : `That was ${noteName(midi, t.name.includes('♯'))}.`;
    return render();
  }
  if (run) {
    const want = run.notes[run.at];
    if (midi === want.midi) {
      run.wrong = '';
      if (++run.at === run.notes.length) { run.laps++; run.at = 1; } // the last root is also the first of the next lap
    } else if (midi !== run.notes[run.at - 1]?.midi) run.wrong = `That was ${noteName(midi, want.name.includes('♯'))}. Play ${want.name}.`;
    render();
  }
}
function finish() {
  const avg = find.times.reduce((a, b) => a + b, 0) / find.times.length;
  data.finds.push({ at: Date.now(), seconds: +avg.toFixed(2), helped: find.helped, frets: data.neck.maxFret });
  data.finds = data.finds.slice(-500);
  save();
  const helped = find.helped;
  find = null;
  render();
  $('prompt').textContent = `${avg.toFixed(1)} seconds per note`;
  $('prompt-sub').textContent = `${ROUND} notes found${helped ? `, ${helped} with help` : ' without help'}.`;
  dispatchEvent(new Event('take'));
}

// ---- Scales and arpeggios ----
const shape = () => SHAPES.find(s => s.name === data.neck.shape) || SHAPES[0];
const rootName = () => properRoot(data.neck.root, shape().degrees);
function boxNotes() {
  return box(spell(rootName(), shape().degrees), data.neck.fret);
}
export function stop() { find = run = null; render(); }

function render() {
  const n = data.neck, finding = n.mode === 'find';
  $('mode-learn').setAttribute('aria-pressed', learning());
  $('practice').hidden = learning();
  learn.show(visible && learning());
  $('mode-find').setAttribute('aria-pressed', finding);
  $('mode-shapes').setAttribute('aria-pressed', n.mode === 'shapes');
  $('find-options').hidden = !finding; $('shape-options').hidden = n.mode !== 'shapes';
  if (learning()) return;
  $('drill-start').textContent = drilling() ? 'Stop' : finding ? 'Start 20 notes' : 'Play it through';
  $('show-me').hidden = !find;
  $('fret-label').textContent = n.fret ? `Frets ${n.fret} to ${n.fret + 4}` : 'Open to fret 4';
  $('fret-down').disabled = n.fret === 0; $('fret-up').disabled = n.fret + 4 >= visibleFrets();
  let marks = [];
  $('shape-more').hidden = finding; $('shape-hear').hidden = finding;
  if (finding) {
    if (find) {
      const t = find.target;
      $('prompt').textContent = `${t.name} on the ${STRING_NAMES[t.string]} string`;
      $('prompt-sub').textContent = find.wrong || `Note ${find.times.length + 1} of ${ROUND}. ${input.live ? 'Play it, or press it on the neck.' : 'Press it on the neck, or turn on Listen and play it.'}`;
      if (find.shown) marks = [{ ...t, label: t.name, kind: 'root' }];
    } else {
      $('prompt').textContent = 'Learn where every note is';
      $('prompt-sub').textContent = 'You get a note and a string. Play it, or press it on the neck. The microphone checks the pitch but can’t tell which string you used.';
    }
  } else {
    const notes = boxNotes(), rootPc = pitchClass(n.root), next = run?.notes[run.at];
    marks = notes.map(t => ({ ...t, label: n.labels === 'name' ? t.name : t.degree, kind: next ? (t.midi === next.midi ? 'next' : 'dim') : t.pc === rootPc ? 'root' : '' }));
    const tones = spell(rootName(), shape().degrees);
    ruler($('shape-ruler'), rootName(), shape().degrees);
    $('shape-about').textContent = shape().about;
    $('prompt').textContent = run ? `Play ${next.name}` : `${pretty(rootName())} ${/ian$/.test(shape().name) ? shape().name : shape().name.toLowerCase()}`;
    $('prompt-sub').textContent = run ? run.wrong || `Note ${run.at + 1} of ${run.notes.length}${run.laps ? `, ${run.laps} time${run.laps > 1 ? 's' : ''} through` : ''}. ${input.live ? '' : 'Press the notes on the neck, or turn on Listen and play them.'}`
      : `${tones.map(t => t.name).join('  ')}`;
  }
  if (visible) mark(marks);
}
export function show(is) { visible = is; if (!is) { find = run = null; learn.hush(); mark([]); } render(); }
export function refresh() {
  const n = data.neck;
  if (!ROOTS.includes(n.root)) n.root = 'E'; // from a backup of another version
  $('root').value = n.root; $('shape').value = n.shape; $('labels').value = n.labels; $('max-fret').value = n.maxFret;
  render();
}
const set = (k, v) => { data.neck[k] = v; save(); run = find = null; refresh(); };
export const toggle = () => {
  if (learning()) return learn.toggle();
  if (drilling()) return stop();
  setTimeout(() => lead($('prompt'))); // what to play may be below the screen
  if (data.neck.mode === 'find') { find = { times: [], helped: 0, target: null }; nextFind(); }
  else { run = { notes: runThrough(boxNotes(), pitchClass(data.neck.root)), at: 0, laps: 0, wrong: '' }; render(); }
};
export function init() {
  $('root').innerHTML = ROOTS.map(r => `<option value="${r}">${rootLabel(r)}</option>`).join('');
  $('shape').innerHTML = ['Scales', 'Arpeggios'].map(g => `<optgroup label="${g}">${SHAPES.filter(s => s.group === g).map(s => `<option>${s.name}</option>`).join('')}</optgroup>`).join('');
  $('mode-learn').onclick = () => set('mode', 'learn');
  $('shape-hear').onclick = () => { const all = runThrough(boxNotes(), pitchClass(data.neck.root)); learn.hear(all.slice(0, (all.length + 1) / 2).map(x => x.midi), 300); };
  $('mode-find').onclick = () => set('mode', 'find');
  $('mode-shapes').onclick = () => set('mode', 'shapes');
  $('root').onchange = e => set('root', e.target.value);
  $('shape').onchange = e => set('shape', e.target.value);
  $('labels').onchange = e => { data.neck.labels = e.target.value; save(); render(); };
  $('max-fret').onchange = e => set('maxFret', +e.target.value);
  $('fret-down').onclick = () => set('fret', Math.max(0, data.neck.fret - 1));
  $('fret-up').onclick = () => set('fret', data.neck.fret + 1);
  $('drill-start').onclick = toggle;
  $('show-me').onclick = () => { find.shown = true; render(); };
  on('note', n => { if (visible) answer(n.midi); });
  onTap(n => { if (visible) answer(n.midi, n.string); });
  on('state', render);
  refresh();
}
