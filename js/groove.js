import { audio, drum, on, latency, input } from './audio.js';
import { median, spread } from './dsp.js';
import { data, save } from './store.js';
import { PATTERNS, offsetFrom, counts } from './groove-math.js';
import { rhythmTake, grooveSide } from './learn.js';

const $ = id => document.getElementById(id);
const DIVISIONS = { 1: 'quarters', 2: 'eighths', 3: 'triplets', 4: 'sixteenths' };

// The compressor on the output looks 6 ms ahead, so everything is heard that much after it's scheduled.
const OUTPUT_DELAY = 0.006;
let run = null, timer = 0, frame = 0, calibrating = null;
export const active = () => !!run && !run.calibrate;

function start(calibrate = false) {
  stop();
  const ac = audio(), g = data.groove;
  const drums = ac.createGain(), click = ac.createGain(), out = ac.createDynamicsCompressor();
  drums.connect(out); click.connect(out); out.connect(ac.destination);
  const p = calibrate ? PATTERNS['Click only'] : PATTERNS[g.pattern];
  run = {
    calibrate, p, drums, click, out, bpm: calibrate ? 80 : g.bpm, startBpm: g.bpm,
    division: calibrate ? 1 : g.division, step: 0, bar: -1, next: ac.currentTime + 0.12, beats: [], hits: [], steps: [], muted: false,
  };
  levels();
  schedule();
  timer = setInterval(schedule, 25);
  frame = requestAnimationFrame(paint);
  render();
}
export function stop() {
  if (!run) return;
  clearInterval(timer); cancelAnimationFrame(frame);
  const r = run; run = null;
  r.out.disconnect();
  if (r.calibrate) { calibrating?.(null); calibrating = null; }
  else if (r.hits.length >= 16) {
    data.takes.push({ at: Date.now(), bpm: r.bpm, division: r.division, pattern: data.groove.pattern, hits: r.hits.length, offset: Math.round(median(r.hits)), spread: Math.round(spread(r.hits)) });
    data.takes = data.takes.slice(-500);
    save();
    dispatchEvent(new Event('take'));
    rhythmTake(data.takes.at(-1));
  }
  document.querySelectorAll('#steps .now').forEach(e => e.classList.remove('now'));
  render();
}
export const toggle = () => {
  if (run) return stop();
  grooveSide(false); start();
  document.querySelector('.ends').scrollIntoView({ block: 'nearest' }); // on a small phone, your result may be below the screen
};

function levels() {
  if (!run) return;
  run.drums.gain.value = data.groove.drums;
  run.click.gain.value = run.calibrate ? 0.8 : data.groove.click;
}

function schedule() {
  const ac = audio(), r = run, g = data.groove;
  // A hidden tab only wakes once a second, so queue further ahead there.
  const ahead = ac.currentTime + (document.hidden ? 1.6 : 0.4);
  if (r.next < ac.currentTime - 10) r.next = ac.currentTime + 0.05; // computer was asleep
  while (r.next < ahead) {
    const perBeat = r.p.steps / r.p.beats, t = r.next;
    const heard = t >= ac.currentTime; // after a long stall, skip what was missed and stay on the grid
    if (r.step === 0 && !r.calibrate && r.bar >= 0) {
      const [play, rest] = g.gap.split('/').map(Number);
      r.muted = rest > 0 && r.bar % (play + rest) >= play;
      if (g.rampBy && r.bar && r.bar % g.rampEvery === 0) r.bpm = Math.max(r.bpm, Math.min(Math.max(g.rampTo, r.startBpm), r.bpm + g.rampBy));
    }
    const beatLen = 60 / r.bpm, countIn = r.bar < 0;
    if (r.step % perBeat === 0) {
      r.beats.push({ t: t + OUTPUT_DELAY, len: beatLen, countIn });
      if (r.beats.length > 32) r.beats.shift();
      if (!r.muted && heard) drum.click(countIn && !data.groove.click ? r.out : r.click, t, r.step === 0);
    }
    if (!countIn && !r.muted && heard) for (const k of ['k', 's', 'h']) if (r.p[k]?.[r.step] === 'x') drum[k](r.drums, t);
    r.steps.push({ t: t + OUTPUT_DELAY, step: r.step, bar: r.bar, bpm: r.bpm, muted: r.muted });
    r.next += beatLen / perBeat;
    if (++r.step === r.p.steps) { r.step = 0; r.bar++; }
  }
}

on('onset', ({ time }) => {
  if (!run) return;
  const at = time - (run.calibrate ? 0 : latency());
  if (run.calibrate) {
    const beat = run.beats.findLast(b => b.t <= at);
    if (beat && !beat.countIn && at - beat.t < 0.5) { run.hits.push((at - beat.t) * 1000); calibrating?.(run.hits); }
    return;
  }
  const ms = offsetFrom(run.beats, at, run.division, run.p.swung);
  if (ms == null) return;
  run.hits.push(ms);
  render();
});

export function calibrate(progress) {
  start(true);
  calibrating = hits => {
    progress(hits);
    if (hits && hits.length >= 12) { calibrating = null; stop(); }
  };
}
export const stopCalibrating = () => { if (run?.calibrate) { calibrating = null; stop(); } };

function paint() {
  if (!run) return;
  const now = audio().currentTime - (audio().outputLatency || 0);
  let cur;
  while (run.steps.length && run.steps[0].t <= now) cur = run.steps.shift();
  if (cur && !run.calibrate) {
    document.querySelectorAll('#steps .now').forEach(e => e.classList.remove('now'));
    document.querySelectorAll(`#steps [data-step="${cur.step}"]`).forEach(e => e.classList.add('now'));
    $('steps').classList.toggle('muted', cur.muted);
    $('bar').textContent = cur.bar < 0 ? 'Count-in' : cur.muted ? `Bar ${cur.bar + 1}, keep going` : `Bar ${cur.bar + 1}`;
    if (+$('bpm').textContent !== cur.bpm) showBpm(cur.bpm);
  }
  frame = requestAnimationFrame(paint);
}

export function verdict(hits) {
  if (hits.length < 8) return null;
  const m = Math.round(median(hits)), s = Math.round(spread(hits));
  return {
    main: Math.abs(m) <= 5 ? 'Right on the beat' : m < 0 ? `${-m} ms early` : `${m} ms late`,
    sub: `Your hits vary by about ${s} ms. ${s <= 12 ? 'That’s very steady.' : s <= 25 ? 'That’s steady.' : 'Try a slower tempo until that number drops.'}`,
  };
}
function showBpm(bpm) {
  $('bpm').textContent = bpm;
  $('bpm').style.setProperty('--wide', `${150 - (bpm - 40) / 2}%`); // slow is wide, fast is narrow
}
function render() {
  const playing = active(), g = data.groove;
  $('groove-play').textContent = playing ? 'Stop' : 'Play';
  $('groove-play').setAttribute('aria-pressed', playing);
  if (!playing) { $('bar').textContent = ''; showBpm(g.bpm); $('steps').classList.remove('muted'); }
  if (run?.calibrate) return;
  const hits = run ? run.hits : [];
  if (run || !render.kept) {
    const v = verdict(hits);
    $('verdict').textContent = v ? v.main : playing && input.live ? 'Play along' : 'See if you rush or drag';
    $('verdict-sub').textContent = v ? v.sub
      : !input.live ? ''
      : playing ? `Listening for ${PATTERNS[g.pattern].swung && g.division === 2 ? 'swung eighths' : DIVISIONS[g.division]}. Results appear after 8 notes.` : 'Press Play. You get one bar of clicks before the drums start.';
    // Nothing to show and nothing to hear with: offer Listen where the timing will appear.
    const deaf = !v && !input.live;
    $('lane-off').hidden = !deaf; $('verdict-sub').hidden = deaf;
    document.querySelector('.lane').hidden = deaf; document.querySelector('.ends').hidden = deaf;
    $('lane-tip').textContent = input.error || 'Use headphones, so the drums don’t reach the microphone.';
    const limit = 60, recent = hits.slice(-40);
    $('hits').replaceChildren(...recent.map((ms, i) => {
      const d = document.createElement('i');
      d.style.left = `${50 + Math.max(-limit, Math.min(limit, ms)) / limit * 50}%`;
      d.style.opacity = 0.2 + 0.8 * (i + 1) / recent.length;
      return d;
    }));
    render.kept = !!v; // leave the last result on screen after stopping
  }
}
function drawSteps() {
  const p = PATTERNS[data.groove.pattern], per = p.steps / p.beats;
  const rows = p.k ? [['h', 'Hi-hat'], ['s', 'Snare'], ['k', 'Kick']] : [['c', 'Click']];
  $('steps').style.setProperty('--n', p.steps);
  $('steps').innerHTML = rows.map(([k, name]) => `<span>${name}</span>` + Array.from({ length: p.steps }, (_, i) =>
    `<i data-step="${i}" class="${k === 'c' || p[k][i] === 'x' ? 'hit' : ''}${i % per === 0 ? ' beat' : ''}"></i>`).join('')).join('')
    + '<span>Count</span>' + counts(p).map((c, i) => `<em data-step="${i}"${i % per ? '' : ' class="beat"'}>${c}</em>`).join('');
  $('groove-tip').textContent = p.tip;
}
export function refresh() {
  const g = data.groove;
  if (!PATTERNS[g.pattern]) g.pattern = 'Rock'; // from a backup of another version
  const swung = PATTERNS[g.pattern].swung;
  if (swung && g.division === 4) g.division = 3; // straight sixteenths don't exist in a shuffle
  $('division').options[1].textContent = swung ? 'Swung eighths' : 'Eighths';
  $('division').options[3].disabled = !!swung;
  $('pattern').value = g.pattern; $('division').value = g.division; $('gap').value = g.gap;
  $('tempo').value = g.bpm; $('ramp-by').value = g.rampBy; $('ramp-every').value = g.rampEvery; $('ramp-to').value = g.rampTo;
  $('drums').value = g.drums; $('click').value = g.click;
  $('ramp-more').hidden = !g.rampBy;
  $('ramp-warning').hidden = !g.rampBy || g.rampTo > g.bpm;
  drawSteps(); render();
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(v) || lo));
function setBpm(v) {
  data.groove.bpm = clamp(v, 40, 240);
  if (active()) { run.bpm = run.startBpm = data.groove.bpm; showBpm(run.bpm); }
  save(); refresh();
}
export function init() {
  $('pattern').innerHTML = Object.keys(PATTERNS).map(p => `<option>${p}</option>`).join('');
  $('groove-play').onclick = toggle;
  $('groove-practice').onclick = () => grooveSide(false);
  $('groove-lessons').onclick = () => { stop(); grooveSide(true); };
  $('tempo').oninput = e => setBpm(+e.target.value);
  $('slower').onclick = () => setBpm(data.groove.bpm - 1);
  $('faster').onclick = () => setBpm(data.groove.bpm + 1);
  let taps = [];
  $('tap').onclick = () => {
    const now = performance.now();
    if (now - taps.at(-1) > 2000) taps = [];
    taps.push(now); taps = taps.slice(-6);
    if (taps.length > 2) setBpm(60000 * (taps.length - 1) / (taps.at(-1) - taps[0]));
  };
  $('pattern').onchange = e => { const was = active(); stop(); data.groove.pattern = e.target.value; save(); refresh(); if (was) start(); };
  $('division').onchange = e => { const was = active(); stop(); data.groove.division = +e.target.value; save(); refresh(); if (was) start(); };
  $('gap').onchange = e => { data.groove.gap = e.target.value; save(); };
  $('ramp-by').onchange = e => { data.groove.rampBy = +e.target.value; save(); refresh(); };
  $('ramp-every').onchange = e => { data.groove.rampEvery = +e.target.value; save(); };
  $('ramp-to').onchange = e => { data.groove.rampTo = clamp(+e.target.value, 40, 240); save(); refresh(); };
  for (const k of ['drums', 'click']) $(k).oninput = e => { data.groove[k] = +e.target.value; save(); levels(); };
  on('state', render);
  $('lane-listen').onclick = () => $('listen').click();
  document.addEventListener('visibilitychange', () => { if (run) schedule(); }); // queue ahead before the browser slows this tab down
  refresh();
}
