import { on, input, listen, stopListening, latency } from './audio.js';
import { data, save, addSeconds } from './store.js';
import { noteName, STRINGS, STRING_NAMES } from './theory.js';
import { turnPeg } from './neck.js';
import { median, spread } from './dsp.js';
import * as groove from './groove.js';
import * as drill from './drill.js';
import * as songs from './songs.js';
import * as today from './today.js';
import * as learn from './learn.js';
import * as home from './home.js';
import * as glass from './glass.js';
import * as passage from './passage.js';

const $ = id => document.getElementById(id);
const VIEWS = { home, today, groove, neck: drill, songs };
const NAMES = { home: 'Home', today: 'Today', groove: 'Groove', neck: 'Neck', songs: 'Songs' };
let view = '';

function show(name) {
  if (!(name in VIEWS)) name = 'home';
  if (name === view) return;
  const seen = passage.look(view, name);
  view = name;
  for (const v in VIEWS) {
    $(v === 'neck' ? 'neck-view' : v).hidden = v !== name; // "neck" is the page, #fretboard the drawing
    const link = document.querySelector(`nav a[href="#${v}"]`);
    v === name ? link.setAttribute('aria-current', 'page') : link.removeAttribute('aria-current');
  }
  if (name !== 'groove') groove.stop();
  drill.show(name === 'neck');
  songs.show(name === 'songs');
  home.show(name === 'home');
  if (name === 'today') today.refresh();
  scrollTo(0, 0);
  passage.play(seen);
  document.title = name === 'home' ? 'Bass practice' : `${NAMES[name]} – Bass practice`;
}
function openTool(name, set) {
  groove.stop(); drill.stop(); songs.stop();
  if (name === 'groove') learn.grooveSide(false);
  if (set && data[name]) { Object.assign(data[name], set); save(); VIEWS[name].refresh?.(); }
  if (location.hash !== `#${name}`) location.hash = name;
  show(name);
}
addEventListener('hashchange', () => show(location.hash.slice(1)));

// ---- Tuner ----
on('pitch', p => {
  $('tuner').classList.toggle('silent', !p);
  if (!p) { turnPeg(null); $('note').textContent = '–'; $('cents').textContent = input.live ? 'Play a string' : ''; return; }
  const c = Math.round(p.cents), good = Math.abs(c) <= 4, open = STRINGS.indexOf(p.midi);
  $('note').textContent = noteName(p.midi);
  $('cents').textContent = (open >= 0 ? `${STRING_NAMES[open]} string, ` : '') + (good ? 'in tune' : `${Math.abs(c)} cents ${c < 0 ? 'flat' : 'sharp'}`);
  $('note').style.setProperty('--wide', `${Math.max(50, Math.min(150, 150 - (p.midi - 23) * 2.6))}%`);
  turnPeg(p.midi + p.cents / 100);
});
on('level', v => $('level').style.setProperty('--level', Math.min(1, Math.sqrt(v) * 1.8)));
function inputState() {
  $('listen').textContent = input.live ? 'Stop listening' : 'Listen';
  $('listen').setAttribute('aria-pressed', input.live);
  $('tuner').hidden = !input.live;
  $('input-error').hidden = !input.error; $('input-error').textContent = input.error;
  $('input-name').textContent = input.live ? `Using ${input.label || 'the default input'}.` : 'Press Listen first to see your inputs by name.';
  if ($('setup').open) fillDevices();
}
on('state', inputState);
$('listen').onclick = () => input.live ? stopListening() : listen();

// ---- Input settings ----
async function fillDevices() {
  const list = (await navigator.mediaDevices?.enumerateDevices?.() || []).filter(d => d.kind === 'audioinput' && d.deviceId);
  $('device').replaceChildren(new Option('Default input', ''), ...list.filter(d => d.deviceId !== 'default').map((d, i) => new Option(d.label || `Input ${i + 1}`, d.deviceId)));
  $('device').value = data.settings.device;
  if ($('device').selectedIndex < 0) $('device').value = '';
}
function drawSetup() {
  $('sensitivity').value = data.settings.sensitivity;
  $('a4').value = data.settings.a4;
  $('delay').value = Math.round(latency() * 1000);
  $('delay-note').textContent = data.settings.latency == null ? 'This is an estimate. Measure it to trust “early” and “late”.' : 'Measured or set by you.';
}
$('open-setup').onclick = () => { drawSetup(); fillDevices(); $('setup').showModal(); };
$('setup-close').onclick = () => $('setup').close();
$('setup').onclose = () => { groove.stopCalibrating(); $('measure').textContent = 'Measure'; };
$('device').onchange = e => { data.settings.device = e.target.value; save(); if (input.live) listen(); };
$('sensitivity').oninput = e => { data.settings.sensitivity = +e.target.value; save(); };
$('a4').onchange = e => { data.settings.a4 = Math.max(400, Math.min(480, +e.target.value || 440)); save(); drawSetup(); };
$('delay').onchange = e => { data.settings.latency = Math.max(0, Math.min(500, +e.target.value || 0)) / 1000; save(); drawSetup(); };
$('measure').onclick = async () => {
  if ($('measure').textContent === 'Cancel') { groove.stopCalibrating(); $('measure').textContent = 'Measure'; drawSetup(); return; }
  if (!input.live && !await listen()) { $('delay-note').textContent = input.error; return; }
  $('measure').textContent = 'Cancel';
  $('delay-note').textContent = 'After four clicks, play one muted note on every click.';
  groove.calibrate(hits => {
    if (!hits) return;
    if (hits.length < 12) { $('delay-note').textContent = `${hits.length} of 12`; return; }
    $('measure').textContent = 'Measure';
    const vary = spread(hits);
    if (vary > 35) { $('delay-note').textContent = 'Those hits were too uneven to use. Try again, and keep the clicks out of the microphone.'; return; }
    data.settings.latency = Math.round(median(hits)) / 1000;
    save(); drawSetup();
  });
};

// ---- Practice time and keys ----
let lastTick = performance.now();
setInterval(() => {
  const now = performance.now(), gone = Math.min(5, (now - lastTick) / 1000);
  lastTick = now;
  const active = view !== 'today' && view !== 'home' && VIEWS[view].active();
  if (active) addSeconds(view, gone);
  stayAwake(active || input.live || today.running());
}, 1000);
// Your hands are on the bass, not the phone, so keep its screen on while you practice.
let lock = null, asking = false;
async function stayAwake(want) {
  if (!navigator.wakeLock || asking || document.hidden || want === !!lock) return;
  asking = true;
  try {
    if (!want) await lock.release();
    else { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); }
  } catch { /* not allowed now, such as on low battery */ }
  asking = false;
}

addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || $('setup').open || $('paste').open || e.target.closest('input, select, textarea')) return;
  if ((e.code === 'Space' || e.key === 'Enter') && e.target.closest('button, a, summary')) return;
  if (e.code === 'Space' && VIEWS[view].toggle) { VIEWS[view].toggle(); e.preventDefault(); }
  else if (view === 'songs' && songs.keydown(e)) e.preventDefault();
});

learn.init(set => { groove.stop(); Object.assign(data.groove, set); save(); groove.refresh(); });
groove.init(); drill.init(); songs.init(); today.init(openTool); home.init(); glass.init();
inputState();
show(location.hash.slice(1) || 'home');
if (location.hostname === 'bass.anuteidavid.tech') import('./move.js').then(m => m.move()).catch(e => console.warn(e)); // tried again on the next visit
