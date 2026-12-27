import { Decimator, detectPitch, OnsetDetector, hzToMidi, midiToHz } from './dsp.js';
import { data } from './store.js';

// Events: pitch {midi, cents, clarity} | null, note {midi}, onset {time, level}, state, level
export const bus = new EventTarget();
export const on = (type, fn) => bus.addEventListener(type, e => fn(e.detail));
const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));

let ctx;
export function audio() {
  ctx ??= new AudioContext({ latencyHint: 'interactive' });
  if (ctx.state !== 'running') ctx.resume().catch(() => {}); // iPhones also pause it, for a call or a locked screen
  return ctx;
}
// On an iPhone, sound made in the page follows the silent switch unless it says it is playback. The microphone needs the default.
const session = type => { if (navigator.audioSession) navigator.audioSession.type = type; };
session('playback');

export const input = { live: false, error: '', label: '' };
let stream, nodes = [], ticket = 0;

export async function listen() {
  stopListening();
  const mine = ++ticket;
  const ac = audio();
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'InsecureError');
    session('auto');
    const want = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    const id = data.settings.device;
    let got;
    try {
      got = await navigator.mediaDevices.getUserMedia({ audio: id ? { ...want, deviceId: { exact: id } } : want });
    } catch (e) {
      if (!id || e.name === 'NotAllowedError') throw e;
      got = await navigator.mediaDevices.getUserMedia({ audio: want }); // the saved input is unplugged
    }
    await (listen.ready ??= ac.audioWorklet.addModule(new URL('./capture-worklet.js', import.meta.url)));
    if (mine !== ticket) { got.getTracks().forEach(t => t.stop()); return false; }
    stream = got;
  } catch (e) {
    if (mine !== ticket) return false;
    listen.ready = undefined;
    session('playback');
    input.error = {
      NotAllowedError: 'The browser blocked the input. Allow the microphone for this page, then try again.',
      NotFoundError: 'No input found. Plug in a microphone or audio interface, then try again.',
      NotReadableError: 'Another program is using the input. Close it, then try again.',
      InsecureError: 'This address can’t use a microphone. Open the page at http://localhost:5173.',
    }[e.name] || `The input didn’t start (${e.message || e.name}).`;
    emit('state');
    return false;
  }
  const track = stream.getAudioTracks()[0];
  const source = ac.createMediaStreamSource(stream);
  const capture = new AudioWorkletNode(ac, 'capture', { numberOfInputs: 1, numberOfOutputs: 1 });
  const mute = ac.createGain();
  mute.gain.value = 0; // keeps the node running without sending the bass to the speakers
  source.connect(capture).connect(mute).connect(ac.destination);
  nodes = [source, capture, mute];
  capture.port.onmessage = analyser(ac.sampleRate);
  track.onended = () => { stopListening(); input.error = 'The input was disconnected.'; emit('state'); };
  Object.assign(input, { live: true, error: '', label: track.label });
  emit('state');
  return true;
}

export function stopListening() {
  ticket++;
  stream?.getTracks().forEach(t => { t.onended = null; t.stop(); });
  nodes.forEach(n => n.disconnect());
  if (nodes[1]) nodes[1].port.onmessage = null;
  stream = null; nodes = [];
  session('playback');
  Object.assign(input, { live: false, error: '', label: '' });
  emit('pitch', null); emit('level', 0); emit('state');
}

// 1 needs hard playing, 10 picks up a whisper.
const floorFor = s => 0.03 * 10 ** (-(s - 1) / 5);

function analyser(rate) {
  const thin = new Decimator(rate), onsets = new OnsetDetector(rate);
  let low = [], steady = 0, last = null, sent = null, quiet = 0;
  return ({ data: { time, block } }) => {
    onsets.floor = floorFor(data.settings.sensitivity);
    for (const hit of onsets.push(block, time)) { sent = null; steady = 0; emit('onset', hit); }
    thin.push(block, low);
    if (low.length > 1024) low = low.slice(-1024);
    if (low.length < 1024) return;
    let sum = 0;
    for (const v of low) sum += v * v;
    const rms = Math.sqrt(sum / low.length);
    emit('level', rms);
    const p = rms > floorFor(data.settings.sensitivity) * 0.6 ? detectPitch(Float32Array.from(low), rate / 4) : null;
    if (!p) { if (++quiet === 6) { last = sent = null; steady = 0; emit('pitch', null); } return; }
    quiet = 0;
    const exact = hzToMidi(p.hz, data.settings.a4), midi = Math.round(exact);
    steady = midi === last ? steady + 1 : 1;
    last = midi;
    if (steady < 3) return; // ignore the blur between two notes
    emit('pitch', { midi, cents: (exact - midi) * 100, clarity: p.clarity });
    if (midi !== sent && performance.now() > ownSound) { sent = midi; emit('note', { midi }); }
  };
}

// How late a pluck is stamped compared with the click it was aimed at.
export function latency() {
  if (data.settings.latency != null) return data.settings.latency;
  const track = stream?.getAudioTracks()[0]?.getSettings?.().latency || 0.01;
  return (ctx?.outputLatency || ctx?.baseLatency || 0.02) + track;
}

// ---- Sounds ----
let noise;
function noiseBuffer(ac) {
  if (noise) return noise;
  noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return noise;
}
function tone(out, t, { from, to = from, sweep = 0.05, length, level, type = 'sine' }) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  if (to !== from) o.frequency.exponentialRampToValueAtTime(to, t + sweep);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(level, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + length);
  o.connect(g).connect(out);
  o.start(t); o.stop(t + length + 0.02);
}
function hiss(out, t, { type, freq, length, level }) {
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noiseBuffer(ctx);
  f.type = type; f.frequency.value = freq;
  g.gain.setValueAtTime(level, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + length);
  s.connect(f).connect(g).connect(out);
  s.start(t, Math.random() * 0.5, length + 0.02);
}
export const drum = {
  k: (out, t) => { tone(out, t, { from: 150, to: 48, length: 0.28, level: 0.9 }); hiss(out, t, { type: 'lowpass', freq: 2500, length: 0.012, level: 0.4 }); },
  s: (out, t) => { tone(out, t, { from: 210, to: 160, length: 0.13, level: 0.35, type: 'triangle' }); hiss(out, t, { type: 'highpass', freq: 1400, length: 0.17, level: 0.42 }); },
  h: (out, t) => hiss(out, t, { type: 'highpass', freq: 7500, length: 0.045, level: 0.22 }),
  click: (out, t, accent) => tone(out, t, { from: accent ? 1760 : 1175, length: 0.045, level: accent ? 0.6 : 0.4, type: 'triangle' }),
};
let ownSound = 0; // while the app plays a note, the microphone hears it too
export function playNote(midi, level = 0.35) {
  ownSound = performance.now() + 650;
  const ac = audio(), t = ac.currentTime + 0.01, f = ac.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(1600, t);
  f.frequency.exponentialRampToValueAtTime(260, t + 0.5);
  f.connect(ac.destination);
  tone(f, t, { from: midiToHz(midi, data.settings.a4), length: 1.1, level, type: 'sawtooth' });
}
