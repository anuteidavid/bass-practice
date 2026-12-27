import { offerUndo } from './undo.js';
import { audio, input, latency, on } from './audio.js';
import { data } from './store.js';
import { allSongs, saveSong, getFile, saveFile, removeSong, searchCatalogue, searchFiles, fetchFile, stock, stockTab, LOCAL } from './library.js';
import { textToTex } from './tabtext.js';
import { engine, readScore, mountTab } from './tabview.js';
import { buildTimeline, bassTrack, nominalTimes, tickToTime, timeToTick, barAtTick } from './timeline.js';
import { mark } from './neck.js';
import { noteName } from './theory.js';
import { RATE } from './align.js';

const $ = id => document.getElementById(id), player = $('player'), canvas = $('wave');
const AUDIO = /\.(mp3|wav|ogg|oga|opus|flac|m4a|aac|webm)$/i;
const isAudio = f => /^(audio|video)\//.test(f.type) || AUDIO.test(f.name);
const clock = s => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;
const phone = matchMedia('(max-width: 860px)');
const say = text => { $('song-note').textContent = text; };

let song = null, score = null, tl = null, view = null, viewReady = false, shown = false;
let url = '', eq = null, laps = 0, drag = null, ticket = 0, playingTab = false, tapping = null, matching = null, waiting = false;
let loading = false; // its tab is on the way
let job = null, helper = true, backingUrl = '', sourceUrl = '';
let marks = null, nextNote = 0, lastPos = 0;

const usesRecording = () => !!song?.audio && (song.sound !== 'tab' || !score);
const playing = () => usesRecording() ? !player.paused : playingTab;
export const active = () => !!song && playing();
let saving;
const keep = () => { clearTimeout(saving); const s = song; saving = setTimeout(() => s && saveSong(s).catch(() => say('This browser won’t save songs here. Private windows often block it.')), 200); };

// ---- Time ----
const times = () => usesRecording() && song.sync ? song.sync : nominalTimes(tl);
const duration = () => usesRecording() ? player.duration || 0 : tl?.length || 0;
const position = () => usesRecording() ? player.currentTime : tl && viewReady ? tickToTime(tl, times(), view.api.tickPosition) : 0;
function seek(s) {
  s = Math.max(0, Math.min(duration(), s));
  if (usesRecording()) player.currentTime = s;
  else if (viewReady) view.api.tickPosition = timeToTick(tl, times(), s);
  restartPass(s);
}
function loop() { // in seconds, whatever it was set in
  const l = song?.loop;
  if (!l) return null;
  if (tl) { const t = times(); return l.from != null && l.to < tl.bars.length ? { a: t[l.from], b: t[l.to + 1] } : null; }
  return l.a != null && l.b > l.a ? l : null;
}
function setLoop(a, b) {
  if (tl) {
    const t = times(), at = s => barAtTick(tl, timeToTick(tl, t, s));
    const from = at(a + 0.05), to = Math.max(from, at(b - 0.15));
    song.loop = { from, to };
  } else song.loop = { a, b };
  looped();
}
function looped() {
  laps = 0; song.loopOn = true;
  const l = loop();
  if (l) seek(l.a);
  applyLoop(); keep(); render();
}
function applyLoop() {
  if (!view || !viewReady) return;
  const l = song.loop, bars = l && tl.bars.slice(l.from, l.to + 1);
  if (!usesRecording()) {
    view.api.playbackRange = bars?.length && song.loopOn ? { startTick: bars[0].start, endTick: bars.at(-1).end } : null;
    view.api.isLooping = !!(bars?.length && song.loopOn);
  }
  view.api.clearPlaybackRangeHighlight();
  if (!bars?.length) return;
  const beats = i => score.tracks[song.track].staves[0].bars[i].voices[0].beats;
  view.api.highlightPlaybackRange(beats(bars[0].index)[0], beats(bars.at(-1).index).at(-1));
}

// ---- Playing ----
function wire() {
  const ac = audio(); // also wakes it after a call or a locked screen
  if (eq) return;
  eq = ac.createBiquadFilter();
  eq.type = 'lowpass';
  ac.createMediaElementSource(player).connect(eq).connect(ac.destination);
}
function apply() {
  if (!song) return;
  player.preservesPitch = true;
  player.playbackRate = player.defaultPlaybackRate = song.speed;
  if (eq) eq.frequency.value = $('bass-only').checked ? 260 : 20000;
  if (view && viewReady) {
    view.api.playbackSpeed = song.speed;
    if (!usesRecording()) view.api.changeTrackMute([score.tracks[song.track]], $('mute-part').checked);
  }
}
export function toggle() {
  if (!song || (!song.audio && !score)) return;
  if (playing()) return stop();
  const l = loop();
  if (l && song.loopOn && (position() < l.a - 0.05 || position() >= l.b - 0.05)) seek(l.a);
  else if (position() >= duration() - 0.1) seek(0);
  else restartPass(position());
  if (score && phone.matches) $('tab-box').scrollIntoView({ block: 'nearest' }); // it may be below the screen
  if (usesRecording()) {
    wire(); apply();
    player.play().catch(() => say('The browser can’t play this recording. Try an MP3, WAV, OGG or FLAC.'));
  } else if (viewReady) { audio(); apply(); playingTab = true; view.api.play(); }
  else { waiting = !waiting; say(waiting ? 'Loading the tab sounds. It starts by itself.' : ''); }
  render();
}
export function stop() {
  player.pause();
  if (playingTab) { playingTab = false; view?.api.pause(); }
  if (tapping) endTapping();
  if (song) render();
}
function lapDone() {
  if (song.ramp && ++laps % 4 === 0 && song.speed < 1) { song.speed = Math.min(1, +(song.speed + 0.05).toFixed(2)); apply(); keep(); render(); }
}
function watch() {
  const l = loop();
  if (l && song.loopOn && !player.paused && !drag && !tapping && usesRecording() && player.currentTime >= l.b) { seek(l.a); lapDone(); }
}

// ---- Checking what you play ----
const needed = () => tl.notes.filter(n => !n.dead);
function restartPass(from) {
  lastPos = from; nextNote = 0;
  if (!tl) return;
  const t = times();
  for (const n of tl.notes) { n.time = tickToTime(tl, t, n.tick); n.until = tickToTime(tl, t, Math.min(n.end, tl.bars.at(-1).end)); n.hit = false; n.judged = n.time < from - 0.05; }
}
function heard(midi) {
  if (!shown || !tl || !playing() || tapping) return;
  // Finding a pitch takes about a tenth of a second after the pluck.
  const now = position() - (latency() + 0.09) * song.speed, reach = 0.22 * song.speed;
  let best = null;
  for (const n of tl.notes) if (!n.hit && !n.judged && !n.dead && (n.midi - midi) % 12 === 0) {
    const off = Math.abs(n.time - now);
    if (off < reach && (!best || off < Math.abs(best.time - now))) best = n;
  }
  if (best) best.hit = true;
}
on('note', n => heard(n.midi));
function judge(now) {
  if (!input.live || !tl) return;
  const late = now - (latency() + 0.4) * song.speed;
  let changed = false;
  for (const n of tl.notes) {
    if (n.time > late) break;
    if (n.judged) continue;
    n.judged = true;
    if (n.dead) continue;
    marks ??= {};
    const m = marks[n.bar] ??= { hit: 0, total: 0, size: 0 };
    if (!m.size) m.size = needed().filter(x => x.bar === n.bar).length;
    if (m.total === m.size) m.hit = m.total = 0; // a new time through this bar
    m.total++; if (n.hit) m.hit++;
    changed = true;
  }
  if (changed) { song.marks = marks; keep(); drawMarks(); }
}
function drawMarks() {
  const has = marks && Object.keys(marks).length;
  $('bars-box').hidden = !has || !tl;
  $('song-score').textContent = '';
  if (!has || !tl) return;
  let hit = 0, total = 0;
  $('bars').replaceChildren(...Object.keys(marks).map(Number).filter(b => tl.bars[b]).sort((a, b) => a - b).map(b => {
    const m = marks[b], part = m.total ? m.hit / m.total : 0, e = document.createElement('button');
    hit += m.hit; total += m.total;
    e.textContent = tl.bars[b].index + 1;
    e.style.setProperty('--hit', `${part * 100}%`);
    e.className = part > 0.5 ? 'full' : 'weak';
    e.setAttribute('aria-label', `Bar ${tl.bars[b].index + 1}, ${m.hit} of ${m.total} notes. Loop it`);
    e.onclick = () => { song.loop = { from: b, to: b }; looped(); };
    return e;
  }));
  if (total) $('song-score').textContent = `${hit} of ${total} notes hit`;
}

// ---- Every frame ----
let neckKey = '';
function drawNeck(now) {
  if (!shown) return;
  let list = [], key = '';
  if (tl) {
    if (now < lastPos) nextNote = 0;
    while (nextNote < tl.notes.length && tl.notes[nextNote].until <= now + 0.02) nextNote++;
    const first = tl.notes[nextNote], label = n => n.dead ? 'x' : noteName(n.midi);
    if (first) {
      const same = tl.notes.slice(nextNote, nextNote + 6).filter(n => n.tick === first.tick), on = first.time <= now + 0.02;
      const then = tl.notes.find((n, i) => i > nextNote && n.tick > first.tick);
      if (then && !same.some(s => s.string === then.string && s.fret === then.fret)) list.push({ ...then, label: label(then), kind: 'dim' });
      list.push(...same.map(n => ({ ...n, label: label(n), kind: on && playing() ? 'next' : 'root' })));
    }
    key = list.map(m => `${m.string}.${m.fret}.${m.kind}`).join();
  }
  if (key !== neckKey) { neckKey = key; mark(list); }
}
let drawn = '', framing = 0;
const animate = () => { framing ||= requestAnimationFrame(frame); };
function frame() {
  framing = 0;
  if (shown && song) {
    watch();
    const now = position();
    if (view && viewReady && usesRecording()) view.follow(now * 1000);
    if (!usesRecording() && playingTab && now < lastPos - 0.3 && loop()) { restartPass(loop().a); lapDone(); }
    drawNeck(now);
    if (playing()) judge(now);
    lastPos = now;
    const key = `${now.toFixed(2)}|${canvas.clientWidth}|${drag}|${duration()}`;
    if (key !== drawn) { drawn = key; draw(now); }
    animate();
  }
}
function color(name) { // canvas can't read light-dark(), so let the browser resolve it
  canvas.style.color = `var(${name})`;
  return getComputedStyle(canvas).color;
}
function draw(now = position()) {
  const d = duration();
  $('time').textContent = `${clock(now)} / ${clock(d)}`;
  const w = canvas.clientWidth, h = canvas.clientHeight, r = devicePixelRatio || 1;
  if (!w || !d || !song.audio) return;
  if (canvas.width !== Math.round(w * r)) { canvas.width = Math.round(w * r); canvas.height = Math.round(h * r); }
  const c = canvas.getContext('2d'), l = drag ? { a: Math.min(...drag), b: Math.max(...drag) } : loop();
  c.setTransform(r, 0, 0, r, 0, 0);
  c.clearRect(0, 0, w, h);
  if (l) { c.fillStyle = color('--sound'); c.fillRect(l.a / d * w, 0, (l.b - l.a) / d * w, h); }
  if (tl && song.sync && tl.bars.length < w / 5) { c.fillStyle = color('--wood-line'); for (const t of song.sync) c.fillRect(t / d * w, 0, 1, h); }
  const plain = color('--wood-dim'), dark = color('--on-sound');
  if (song.peaks) for (let x = 0; x < w; x += 3) {
    const p = song.peaks[Math.floor(x / w * song.peaks.length)], t = x / w * d;
    c.fillStyle = l && t >= l.a && t <= l.b ? dark : plain;
    c.fillRect(x, h / 2 - p * h * 0.46, 2, Math.max(1, p * h * 0.92));
  }
  c.fillStyle = color('--pearl');
  c.fillRect(now / d * w - 1, 0, 3, h);
}

function render() {
  if (!song) return;
  const rec = !!song.audio, tab = !!score, both = rec && tab, l = loop();
  $('song-title').textContent = song.title; $('song-artist').textContent = song.artist;
  if (document.activeElement !== $('edit-title')) $('edit-title').value = song.title;
  if (document.activeElement !== $('edit-artist')) $('edit-artist').value = song.artist;
  const again = job?.song === song.id;
  $('needs').hidden = (tab || loading) && !again; $('need-audio').hidden = rec || again; $('need-tab').hidden = !rec && !again; $('own-tab').hidden = tab || again;
  progress();
  $('no-bass-pick').hidden = !usesRecording() || !song.backing; $('no-bass').checked = !!song.noBass;
  $('write-again').hidden = !tab || !!job || !!song.stock;
  $('transport').hidden = !rec && !tab;
  $('song-play').textContent = playing() ? 'Pause' : 'Play';
  $('speed').value = Math.round(song.speed * 100); $('speed-label').textContent = `${Math.round(song.speed * 100)}%`;
  $('sound-pick').hidden = !both; $('sound').value = usesRecording() ? 'recording' : 'tab';
  $('track-pick').hidden = !tab || score.tracks.length < 2;
  $('tab-box').hidden = !tab; canvas.hidden = !usesRecording();
  $('bass-only-pick').hidden = !usesRecording(); $('mute-pick').hidden = usesRecording(); $('notation-pick').hidden = !tab;
  $('loop-on').checked = song.loopOn; $('loop-ramp').checked = song.ramp; $('notation').checked = !!song.notation;
  $('loop-label').textContent = l ? tl ? barsName(song.loop) : `Loop ${clock(l.a)} to ${clock(l.b)}` : '';
  $('loop-clear').hidden = !song.loop; $('loop-save').disabled = !l;
  $('match').hidden = !both || !usesRecording();
  $('match-auto').disabled = !!matching; $('match-tap').textContent = tapping ? 'Stop tapping' : 'Tap it in'; $('tap-bar').hidden = !tapping;
  $('nudge-back').disabled = $('nudge-on').disabled = !song.sync || !!tapping;
  document.querySelectorAll('.saved, #song-open .options, .keys').forEach(e => { e.hidden = !rec && !tab; });
  $('loops').replaceChildren(...song.loops.map((x, i) => {
    const li = document.createElement('li'), go = document.createElement('button'), del = document.createElement('button');
    go.textContent = `${x.name}, ${x.from != null ? barsName(x).replace('Loop ', '') : `${clock(x.a)} to ${clock(x.b)}`}`;
    go.disabled = (x.from != null) !== !!tl;
    go.onclick = () => { song.loop = x.from != null ? { from: x.from, to: x.to } : { a: x.a, b: x.b }; song.speed = x.speed; apply(); looped(); };
    del.textContent = 'Remove'; del.className = 'quiet'; del.setAttribute('aria-label', `Remove ${x.name}`);
    del.onclick = () => { const from = song; song.loops.splice(i, 1); keep(); render(); offerUndo(x.name, () => { if (song !== from) return; song.loops.splice(i, 0, x); keep(); render(); }); };
    li.append(go, del);
    return li;
  }));
  drawn = '';
}
function barsName({ from, to }) {
  const n = i => (tl?.bars[i]?.index ?? i) + 1;
  return from === to ? `Loop bar ${n(from)}` : `Loop bars ${n(from)} to ${n(to)}`;
}

// ---- Matching ----
const matchSay = text => { $('match-note').textContent = text; };
async function match() {
  if (matching || !song.audio || !tl) return;
  const id = ticket, target = song;
  const worker = matching = new Worker(new URL('./align-worker.js', import.meta.url), { type: 'module' });
  render(); matchSay('Listening to the recording to find each bar. This takes a few seconds.');
  try {
    const file = await getFile(`${song.id}/audio`), bytes = await file.arrayBuffer();
    const buf = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes);
    if (id !== ticket) return;
    const pcm = new Float32Array(buf.length);
    for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < pcm.length; i++) pcm[i] += d[i] / buf.numberOfChannels; }
    const plain = nominalTimes(tl);
    const pack = list => list.filter(n => !n.drum && !n.dead).map(n => {
      const b = tl.bars[n.bar];
      return { midi: n.midi, bar: n.bar, part: Math.min(0.999, (n.tick - b.start) / (b.end - b.start)), from: tickToTime(tl, plain, n.tick), to: tickToTime(tl, plain, Math.min(n.end, tl.bars.at(-1).end)) };
    });
    const tab = { bars: plain, bass: pack(tl.notes), others: pack(tl.others) };
    const reply = await new Promise((ok, no) => { worker.onmessage = e => ok(e.data); worker.onerror = () => no(new Error('stopped')); worker.postMessage({ pcm, tab }, [pcm.buffer]); });
    if (id !== ticket) return;
    if (!reply.result) throw new Error(reply.error || 'no fit');
    target.sync = reply.result.times;
    synced();
    matchSay(reply.result.confidence > (tab.others.length ? 0.18 : 0.25)
      ? 'Matched. Play a bit from the start and from the middle to check it.'
      : 'This is a weak match, so check it. The tab may be a different version, in another key, or only part of the song. Tapping it in may work better.');
  } catch {
    if (id === ticket) matchSay('The tab couldn’t be matched to this recording. Tap it in instead.');
  } finally {
    worker.terminate();
    if (matching === worker) matching = null;
    if (id === ticket) render();
  }
}
function synced() {
  if (view && viewReady && usesRecording()) view.sync(tl.bars, times());
  restartPass(position()); keep(); render(); applyLoop();
}
function startTapping() {
  stop();
  tapping = [];
  seek(0); wire(); apply();
  player.play();
  matchSay('Press Tap, or T on a keyboard, on the first beat of every bar. Start at bar 1 of the tab.');
  render();
  $('tap-bar').scrollIntoView({ block: 'nearest' });
}
function tap() {
  if (!tapping) return;
  tapping.push(player.currentTime - (audio().outputLatency || 0) * song.speed);
  matchSay(`${tapping.length} of ${tl.bars.length} bars tapped. Stop whenever you like, and the rest is filled in.`);
  if (tapping.length === tl.bars.length) { stop(); }
}
function endTapping() {
  const taps = tapping, plain = nominalTimes(tl);
  tapping = null;
  if (taps.length < 3) { matchSay('That needs at least three taps.'); return; }
  const z = taps.length - 1, rate = (taps[z] - taps[0]) / (plain[z] - plain[0]);
  song.sync = plain.map((p, i) => i <= z ? taps[i] : taps[z] + (p - plain[z]) * rate);
  synced();
  matchSay(`Matched from ${taps.length} taps.`);
}
function nudge(s) { song.sync = song.sync.map(t => t + s); synced(); matchSay(`Moved ${s < 0 ? 'earlier' : 'later'}.`); }

// ---- Tab ----
let mounting = 0;
async function mount() {
  const mine = ++mounting;
  view?.destroy(); view = null; viewReady = false; playingTab = waiting = false;
  if (!score || !shown) return;
  tl = buildTimeline(await engine(), score, song.track);
  if (mine !== mounting) return;
  if (song.sync && song.sync.length !== tl.bars.length + 1) song.sync = null;
  if (song.loop && (song.loop.from == null || song.loop.to >= tl.bars.length)) song.loop = null;
  const recording = usesRecording() ? { seconds: duration } : null;
  render();
  const made = await mountTab({
    box: $('tab'), scroller: $('tab-box'), score, track: song.track, recording, notation: song.notation,
    onReady() { if (mine !== mounting) return; queueMicrotask(() => { if (mine !== mounting || !view) return; viewReady = true; if (recording) view.sync(tl.bars, times()); apply(); applyLoop(); restartPass(position()); render(); if (waiting) { waiting = false; say(''); toggle(); } }); },
    onFinish() { if (playingTab && !view.api.isLooping) { playingTab = false; render(); } },
    onError(e) { console.warn(e); say('Something in this tab couldn’t be drawn.'); },
    onBeat(a, b) {
      const at = beat => { // the pass through a repeat that is nearest to where you are
        const here = position(), t = times();
        return tl.bars.map((x, i) => i).filter(i => tl.bars[i].index === beat.voice.bar.index).sort((x, y) => Math.abs(t[x] - here) - Math.abs(t[y] - here))[0];
      };
      const i = at(a), j = at(b);
      if (i == null || j == null) return;
      if (a === b) { seek(tickToTime(tl, times(), tl.bars[i].start + a.playbackStart)); return; }
      song.loop = { from: Math.min(i, j), to: Math.max(i, j) };
      looped();
    },
  });
  if (mine !== mounting) return made.destroy();
  view = made;
  if (made.api.isReadyForPlayback && !viewReady) { viewReady = true; if (recording) view.sync(tl.bars, times()); apply(); applyLoop(); restartPass(position()); render(); if (waiting) { waiting = false; say(''); toggle(); } }
}
async function useScore(s) {
  score = s;
  if (song.track == null || !s.tracks[song.track]) song.track = bassTrack(s);
  $('track').replaceChildren(...s.tracks.map(t => new Option(t.name || `Part ${t.index + 1}`, t.index)));
  $('track').value = song.track;
  await mount();
}

// ---- Adding and opening ----
const blank = o => ({ id: crypto.randomUUID(), title: 'Untitled', artist: '', album: '', art: '', seconds: 0, used: Date.now(), audio: null, tab: null, track: null, sync: null, peaks: null, speed: 1, loop: null, loopOn: true, ramp: false, loops: [], sound: 'recording', marks: null, notation: false, ...o });
const fromName = name => {
  const n = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/^\d{1,2}[ .-]+(?=\D)/, '').trim(), m = n.match(/^(.+?) [-–] (.+)$/);
  return m ? { artist: m[1], title: m[2] } : { title: n || 'Untitled' };
};
// A file that finished saving after you left its song.
async function saveLater(target, fields) {
  if (song?.id === target.id) { Object.assign(song, fields); await saveSong(song); return open(song.id); }
  const s = (await allSongs()).find(x => x.id === target.id);
  if (s) await saveSong({ ...s, ...fields }); else await removeSong(target.id); // deleted meanwhile
  if (!song && shown) drawList();
}
async function setAudio(file, target) {
  if (job?.song === target.id) cancelTab();
  await saveFile(`${target.id}/audio`, file);
  const fields = { backing: false, noBass: false, audio: { name: file.name, size: file.size }, sync: null, peaks: null, sound: 'recording' };
  if (song !== target) return saveLater(target, fields);
  Object.assign(song, fields);
  const old = data.songs[`${file.name}|${file.size}`]; // loops from the first version of this app
  if (old && !song.loops.length) { song.loops = old.loops || []; song.speed = old.speed || 1; }
  if (!tl) song.loop = null;
  await saveSong(song);
  await loadAudio(file);
}
async function loadAudio(file) {
  const id = ticket;
  if (url) URL.revokeObjectURL(url);
  player.src = sourceUrl = url = URL.createObjectURL(file);
  apply(); render();
  if (song.backing) { const b = await getFile(`${song.id}/backing`); if (id !== ticket) return; if (b) { backingUrl = URL.createObjectURL(b); swap(); } else song.backing = false; render(); }
  if (song.peaks) return;
  const target = song;
  try {
    const buf = await new OfflineAudioContext(1, 1, 22050).decodeAudioData(await file.arrayBuffer());
    const a = buf.getChannelData(0), n = 1200, size = Math.max(1, Math.floor(a.length / n)), jump = Math.max(1, size >> 7), peaks = [];
    for (let i = 0; i < n; i++) { let m = 0; for (let j = i * size; j < (i + 1) * size; j += jump) m = Math.max(m, Math.abs(a[j] || 0)); peaks.push(m); }
    const top = Math.max(...peaks) || 1;
    target.peaks = peaks.map(p => +(p / top).toFixed(3));
    await saveSong(target);
  } catch { if (id === ticket) say(player.error ? 'The browser can’t play this recording. Try an MP3, WAV, OGG or FLAC.' : 'No waveform for this recording, but it plays.'); }
  drawn = '';
}
// Same song with the bass taken out, at the same moment.
function swap() {
  const want = song.noBass && backingUrl ? backingUrl : sourceUrl;
  if (!want || player.src === want) return;
  const at = player.currentTime, was = !player.paused;
  player.src = want;
  player.addEventListener('loadedmetadata', () => { player.currentTime = at; if (was) player.play(); }, { once: true });
}

// ---- Writing the tab ----
async function writeTab(hear = false) {
  if (!LOCAL || !song || job || (!hear && !song.audio)) return; // on the web a recording never leaves the browser
  if (hear) stop(); // or the app would hear itself
  const mine = job = { hear, song: song.id, id: '', stage: 'Starting', part: 0, since: Date.now() };
  helper = true;
  render();
  const mineStill = () => job === mine;
  try {
    const q = new URLSearchParams({ title: song.title, artist: song.artist, seconds: song.seconds || 0 });
    const file = hear ? null : await getFile(`${song.id}/audio`);
    let r;
    try { r = await fetch(`/api/${hear ? 'listen' : 'jobs'}?${q}`, { method: 'POST', body: file }); } catch { throw new Error('offline'); }
    if (r.status === 404 || r.status === 405 || r.status === 501) throw new Error('offline');
    const made = await r.json();
    if (!r.ok) throw new Error(made.error);
    mine.id = made.id;
    if (!mineStill()) { fetch(`/api/jobs/${made.id}`, { method: 'DELETE' }); return; }
    let misses = 0;
    for (;;) {
      await new Promise(ok => setTimeout(ok, 1000));
      if (!mineStill()) return;
      let s;
      try { s = await (await fetch(`/api/jobs/${mine.id}`)).json(); misses = 0; } catch { if (++misses > 8) throw new Error('offline'); continue; }
      if (s.error) throw new Error(s.error);
      if (s.stage && s.stage !== mine.stage) mine.stage = s.stage;
      if (s.part > 0.03 && !mine.first) mine.first = { part: s.part, at: Date.now() };
      mine.heard = s.heard;
      mine.part = s.part; mine.left = mine.first && s.part > mine.first.part + 0.02 ? (Date.now() - mine.first.at) / (s.part - mine.first.part) * (1 - s.part) / 1000 : null;
      if (s.result) { await finishTab(mine, s.result); return; }
      progress();
    }
  } catch (e) {
    if (!mineStill()) return;
    helper = e.message !== 'offline';
    job = null; render();
    if (song?.id === mine.song) $('writing-note').textContent = helper ? e.message : 'The part of the app that writes tabs isn’t running. Start it with “npm start” in the bass-practice folder, then try again.';
  } finally { if (mineStill()) { job = null; if (song) render(); } }
}
async function finishTab(mine, result) {
  const backing = mine.hear ? null : await fetch(`/api/jobs/${mine.id}/backing`).then(r => r.ok ? r.blob() : null).catch(() => null);
  fetch(`/api/jobs/${mine.id}`, { method: 'DELETE' }).catch(() => {});
  if (job !== mine) return;
  job = null;
  const file = new File([result.tex], 'written.alphatex');
  const fields = { tab: { name: file.name, written: true, faint: result.faint }, track: 0, sync: mine.hear ? null : result.times, marks: null, loop: null, sound: mine.hear ? 'tab' : 'recording', backing: !!backing };
  await saveFile(`${mine.song}/tab`, file);
  if (backing) await saveFile(`${mine.song}/backing`, backing);
  if (song?.id === mine.song) {
    stop(); clearTimeout(saving);
    Object.assign(song, fields);
    await saveSong(song);
    await open(mine.song);
  } else { // you moved on to another song meanwhile
    const other = (await allSongs()).find(s => s.id === mine.song);
    if (other) await saveSong({ ...other, ...fields });
    if (!song && shown) drawList();
  }
}
function cancelTab() {
  const j = job; job = null;
  if (j?.id) fetch(`/api/jobs/${j.id}`, { method: 'DELETE' }).catch(() => {});
  if (song) render();
}
function progress() {
  if (!song) return;
  const here = job?.song === song.id, busy = !!job && !here;
  $('writing-title').textContent = here ? 'Writing the bass tab' : 'Bass tab';
  $('writing-bar').hidden = !here; $('write-stop').hidden = !here;
  const q = encodeURIComponent(`${song.artist} ${song.title}`.trim());
  $('play-youtube').href = `https://www.youtube.com/results?search_query=${q}`; $('play-spotify').href = `https://open.spotify.com/search/${q}`;
  $('play-youtube').hidden = $('play-spotify').hidden = !(here && job.stage === 'Listening');
  $('hear-done').hidden = !(here && job.stage === 'Hearing' && job.heard >= 20);
  $('write-tab').hidden = here || !song.audio || !LOCAL; $('write-tab').disabled = busy;
  if (here && job.stage === 'Listening') {
    $('writing-title').textContent = 'Press play on the song now';
    $('writing-bar').hidden = true;
    $('writing-note').textContent = 'Start it from the beginning, in any app on this computer, and keep other sounds off. The app starts when it hears something.';
  } else if (here && job.stage === 'Hearing') {
    $('writing-title').textContent = 'Hearing the song';
    $('writing-bar').hidden = !song.seconds; $('writing-bar').value = song.seconds ? Math.min(1, job.heard / song.seconds) : 0;
    $('writing-note').textContent = `${clock(job.heard)}${song.seconds ? ` of ${clock(song.seconds)}` : ''}. Let it play to the end and keep other sounds off. It stops by itself.`;
  } else if (here) {
    const m = job.left == null ? '' : job.left > 75 ? ` About ${Math.round(job.left / 60) || 1} min left.` : ' Less than a minute left.';
    $('writing-bar').value = job.part;
    $('writing-note').textContent = `${job.stage}.${m} You can use the rest of the app meanwhile, but keep this tab open.`;
  } else if (busy) $('writing-note').textContent = 'Another song’s tab is being written. You can start this one after it.';
  else if (!LOCAL) $('writing-note').textContent = 'Import a tab you have, below. The app can also write one from a recording, but only when it runs on your own computer.';
  else if (!song.audio) $('writing-note').textContent = 'Written for you once the recording is added.';
  else if (helper) $('writing-note').textContent = 'The app listens to the recording and writes the bass part. It takes a little longer than the song itself.';
}

async function setTab(blob, name, target) {
  const s = await readScore(blob, name); // read first, so a bad file changes nothing
  if (job?.song === target.id) cancelTab();
  await saveFile(`${target.id}/tab`, blob);
  const fields = { tab: { name }, track: null, sync: null, marks: null, loop: null };
  if (song !== target) return saveLater(target, fields);
  stop();
  Object.assign(song, fields);
  marks = null; drawMarks();
  if (song.title === 'Untitled' && s.title) { song.title = s.title; song.artist ||= s.artist; }
  await useScore(s);
  await saveSong(song);
}
async function addFiles(files) {
  files = [...files];
  if (!files.length) return;
  const rec = files.find(isAudio), tab = files.find(f => !isAudio(f)), note = song ? say : t => { $('list-note').textContent = t; };
  note('');
  try {
    if (!song) {
      let named = fromName((rec || tab).name);
      if (tab) { const s = await readScore(tab, tab.name); if (s.title && s.title !== 'Untitled') named = { title: s.title, artist: s.artist || named.artist || '' }; }
      const made = blank(named);
      await saveSong(made);
      await open(made.id);
    }
    const id = ticket, target = song;
    if (rec) await setAudio(rec, target);
    if (tab) await setTab(tab, tab.name, target);
    if (id !== ticket) return;
    if (song.audio && !score && !tab) { writeTab(); return; }
    if (song.audio && score && !song.sync) { if (!tab) await mount(); match(); }
  } catch (e) { (song ? say : note)(e.name === 'QuotaExceededError' ? 'There isn’t enough storage left for this file.' : e.message); }
}
export async function open(id) {
  close();
  const mine = ++ticket;
  song = (await allSongs()).find(s => s.id === id) || null;
  if (!song) return drawList();
  song = { ...blank(), ...song, used: Date.now() };
  marks = song.marks;
  say(song.tab?.written ? song.tab.faint ? 'The bass is hard to hear in this song, so expect wrong notes in this tab.' : 'This tab was written by the app from what it heard. Expect some wrong notes, mostly in fast or busy parts.' : song.about || ''); matchSay(song.sync ? 'Matched. Nudge it if the cursor runs early or late.' : 'The tab isn’t lined up with the recording yet.');
  $('song-delete').textContent = 'Delete song';
  loading = !!song.tab;
  if (shown) {
    if (!$('song-list').hidden) listAt = scrollY;
    history[history.state?.song ? 'replaceState' : 'pushState']({ song: id }, ''); // so the phone's Back returns to the list
  }
  $('song-list').hidden = true; $('song-open').hidden = false;
  const slow = setTimeout(() => { if (mine === ticket && loading) $('tab-wait').hidden = false; }, 400);
  render(); drawMarks(); scrollTo(0, 0); animate();
  await saveSong(song);
  const [rec, tab] = await Promise.all([song.audio && getFile(`${id}/audio`), song.tab && getFile(`${id}/tab`)]);
  if (mine !== ticket) return;
  if (song.audio && !rec || song.tab && !tab) { say('The browser cleared some of this song’s files. Add them again.'); if (!rec) song.audio = null; if (!tab) song.tab = null; }
  if (rec) loadAudio(rec);
  if (tab) { try { const s = await readScore(tab, song.tab.name); if (mine === ticket) await useScore(s); } catch (e) { say(e.message); } }
  clearTimeout(slow);
  if (mine === ticket) { loaded(); render(); drawMarks(); }
}
function loaded() { loading = false; $('tab-wait').hidden = true; }
function close() {
  stop(); loaded();
  ticket++; mounting++;
  matching?.terminate(); matching = null;
  view?.destroy(); view = null; viewReady = false;
  if (song) { clearTimeout(saving); saveSong(song).catch(() => {}); }
  song = score = tl = marks = null; neckKey = '';
  for (const u of [sourceUrl, backingUrl]) if (u) URL.revokeObjectURL(u);
  url = sourceUrl = backingUrl = '';
  player.removeAttribute('src'); player.load();
  if (shown) mark([]);
}
let listAt = 0;
async function back() { close(); $('song-open').hidden = true; $('song-list').hidden = false; await drawList(); scrollTo(0, listAt); }
function leave() { back(); if (history.state?.song) history.back(); }

// ---- Search ----
let asking, wait;
function row(s, { has, action, label, plain }) {
  const li = document.createElement('li'), cover = document.createElement(s.art ? 'img' : 'i'), who = document.createElement('div'), b = document.createElement('b'), sub = document.createElement('span'), go = document.createElement('button');
  if (s.art) { cover.src = s.art; cover.alt = ''; } else cover.className = 'cover';
  who.className = 'who'; b.textContent = s.title; sub.textContent = [s.artist, s.album].filter(Boolean).join(', ');
  who.append(b, sub);
  go.textContent = label; go.setAttribute('aria-label', `${label} ${s.title}`); go.onclick = action;
  li.append(...(plain ? [who] : [cover, who]));
  if (has) { const h = document.createElement('span'); h.className = 'has'; h.textContent = has; li.append(h); }
  li.append(go);
  return li;
}
// A song you can open: the whole row is the button.
function openRow(s, has, action) {
  const li = row(s, { has, action, label: 'Open', plain: s.plain }), go = li.querySelector('button'), start = document.createElement('span');
  start.className = 'sr'; start.textContent = 'Open ';
  const who = document.createElement('span'); who.className = 'who'; who.append(...li.querySelector('.who').childNodes);
  li.querySelector('.who').replaceWith(who);
  go.className = 'open'; go.removeAttribute('aria-label');
  who.firstChild.after(' ');
  go.replaceChildren(start, ...[...li.children].filter(x => x !== go).flatMap(x => [x, ' ']));
  li.replaceChildren(go);
  return li;
}
const LEVELS = ['Starter', 'Easy', 'Medium', 'Hard'];
async function getTab(s) {
  const made = blank({ title: s.title, artist: s.artist, album: s.album, art: s.art, seconds: s.seconds });
  await saveSong(made); await open(made.id);
  // Remixes and live versions add words in brackets that file names rarely have.
  const [file] = await searchFiles(`${s.artist} ${s.title.replace(/[([].*/, '')}`);
  if (song?.id !== made.id) return;
  if (file) { say(`Found ${file.name} on this computer.`); try { return void addFiles([await fetchFile(file)]); } catch { /* listen instead */ } }
  writeTab(true);
}
async function drawLocal(text) {
  const files = text.length < 3 ? [] : await searchFiles(text);
  if (text !== $('song-search').value.trim()) return;
  $('local').hidden = !files.length;
  $('local-list').replaceChildren(...files.map(f => row({ ...fromName(f.name), album: f.folder }, { label: 'Write tab', action: async () => {
    try { const file = await fetchFile(f); $('song-search').value = ''; addFiles([file]); } catch (e) { $('list-note').textContent = e.message; }
  } })));
}
// ---- Tabs that come with the app
let chosen = null;
async function openStock(t) {
  if (chosen === t) return; // a double tap
  chosen = t;
  const id = ticket, stale = () => chosen !== t || id !== ticket;
  try {
    const had = (await allSongs()).find(s => s.stock === t.id);
    if (stale()) return;
    if (had) { chosen = null; return void await open(had.id); }
    const tab = await stockTab(t.id);
    if (stale()) return;
    const made = blank({ title: t.title, artist: t.artist, about: t.about, stock: t.id, tab: { name: tab.name } });
    await saveFile(`${made.id}/tab`, tab); await saveSong(made);
    chosen = null; await open(made.id);
  } catch (e) { if (id === ticket) $('list-note').textContent = e.message; }
  finally { if (chosen === t) chosen = null; }
}
// Some browsers never answer when storage is blocked, so don't wait for them forever.
const savedSongs = () => Promise.race([allSongs(), new Promise((_, no) => setTimeout(no, 3000))]);
function offer(action) { $('shelf-retry').hidden = !action; $('shelf-retry').textContent = action; }
async function drawStock(songs, trouble = '') {
  songs ??= await savedSongs().catch(() => []);
  let all;
  try { all = await stock(); } catch { $('list-note').textContent = 'The tab library didn’t load. Check your connection, then try again.'; offer('Try again'); return; }
  const plain = t => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''), words = plain($('song-search').value).split(/[^a-z0-9#]+/).filter(Boolean);
  const mine = new Set(songs.map(s => s.stock)), kind = $('kinds').querySelector('[aria-pressed=true]').value;
  // A search looks through everything; without one, the chosen shelf is shown.
  const found = all.filter(t => words.length ? !mine.has(t.id) && words.every(w => plain(`${t.title} ${t.artist} ${t.kind} ${t.level} ${t.about}`).includes(w)) : t.kind === kind);
  $('kinds').hidden = words.length > 0;
  $('stock').hidden = !found.length;
  const none = words.length && !found.length && $('mine').hidden;
  offer(none ? 'Clear search' : '');
  if (!LOCAL) $('list-note').textContent = none ? 'Not in the library. If you have a tab for it, use Add a file.' : trouble;
  $('stock-list').replaceChildren(...LEVELS.filter(l => found.some(t => t.level === l)).map(l => {
    const li = document.createElement('li'), h = document.createElement('h3'), list = document.createElement('ul');
    h.textContent = l; list.className = 'songs';
    list.append(...found.filter(t => t.level === l).map(t => openRow({ title: t.title, artist: t.about, plain: true }, `${t.bpm} BPM`, () => openStock(t))));
    li.append(h, list);
    return li;
  }));
}
async function drawList() {
  let songs = [], trouble = '';
  try { songs = await savedSongs(); } catch { $('list-note').textContent = trouble = 'This browser won’t save songs here. Private windows often block it.'; }
  const words = $('song-search').value.toLowerCase().split(/\s+/).filter(Boolean);
  const found = songs.filter(s => words.every(w => `${s.title} ${s.artist} ${s.album}`.toLowerCase().includes(w)));
  $('library').replaceChildren(...found.map(s => openRow(s, job?.song === s.id ? 'Writing the tab' : s.audio && s.tab ? 'Ready' : s.audio ? 'No tab yet' : s.tab ? 'Tab' : 'No tab yet', () => open(s.id))));
  $('mine').hidden = !found.length;
  await drawStock(songs, trouble);
}
function search() {
  drawList();
  clearTimeout(wait); asking?.abort();
  const text = $('song-search').value.trim();
  if (!LOCAL) return;
  $('online').hidden = text.length < 3;
  drawLocal(text);
  if (text.length < 3) { $('online-list').replaceChildren(); return; }
  $('online-note').textContent = 'Searching…';
  wait = setTimeout(async () => {
    const mine = asking = new AbortController();
    try {
      const list = await searchCatalogue(text, mine.signal);
      if (mine !== asking || mine.signal.aborted) return;
      $('online-note').textContent = list.length ? 'These need to be heard once. Pick one, play it on this computer, and the app writes the bass tab.' : 'Nothing found with that name.';
      $('online-list').replaceChildren(...list.map(s => row(s, { has: s.seconds ? clock(s.seconds) : '', label: 'Write tab', action: () => getTab(s) })));
    } catch (e) { if (e.name !== 'AbortError') { $('online-note').textContent = 'The online search didn’t answer. Your own songs still work.'; $('online-list').replaceChildren(); } }
  }, 450);
}

// Fetch the tab engine while you choose a song, so the tab is there when you open one.
let fetched = false;
function preload() {
  if (fetched || navigator.connection?.saveData) return;
  fetched = true;
  for (const f of ['alphaTab.core.min.mjs', 'alphaTab.min.mjs']) document.head.append(Object.assign(document.createElement('link'), { rel: 'modulepreload', href: `vendor/alphatab/${f}` }));
}
export function show(is) {
  if (is === shown) return;
  shown = is;
  if (!is) { stop(); neckKey = ''; return; }
  neckKey = '-';
  if (song) { mount(); animate(); } else { mark([]); drawList(); }
  preload();
}
const point = edge => {
  const now = position(), l = loop();
  if (edge === 'a') setLoop(now, l && l.b > now + 0.3 ? l.b : tl ? now + 0.2 : duration());
  else if (now > 0.3) setLoop(l && l.a < now - 0.3 ? l.a : tl ? now - 0.05 : 0, now);
};
export function keydown(e) {
  if (!song) return false;
  if (tapping && e.key.toLowerCase() === 't') { if (!e.repeat) tap(); return true; }
  if (e.key === '[') point('a');
  else if (e.key === ']') point('b');
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    const by = e.key === 'ArrowLeft' ? -1 : 1, now = position();
    if (!tl) seek(now + by * 2);
    else { const t = times(), i = barAtTick(tl, timeToTick(tl, t, now + 0.02)); seek(t[Math.max(0, Math.min(tl.bars.length - 1, by > 0 ? i + 1 : now - t[i] > 0.6 ? i : i - 1))]); }
  } else return false;
  return true;
}
export function init() {
  if (!LOCAL) { // on the web: play along with your own recording and tab
    $('hear').hidden = true; $('own-tab').open = true; $('code').hidden = false;
    $('need-audio').querySelector('h2').textContent = 'Add a recording';
    $('need-audio').querySelector('p').textContent = 'Play along with your own file. It stays in this browser and isn’t uploaded.';
  }
  $('song-search').oninput = search;
  for (const id of ['song-files', 'audio-file', 'audio-file-2', 'tab-file', 'tab-file-2']) $(id).onchange = e => { const f = [...e.target.files]; e.target.value = ''; addFiles(f); };
  const zone = $('songs');
  zone.ondragover = e => { e.preventDefault(); zone.classList.add('dropping'); };
  zone.ondragleave = e => { if (!zone.contains(e.relatedTarget)) zone.classList.remove('dropping'); };
  zone.ondrop = e => { e.preventDefault(); zone.classList.remove('dropping'); addFiles(e.dataTransfer.files); };
  for (const b of $('kinds').children) b.onclick = () => {
    for (const o of $('kinds').children) o.setAttribute('aria-pressed', o === b);
    drawStock();
  };
  $('shelf-retry').onclick = () => {
    const searching = $('song-search').value;
    $('song-search').value = ''; $('list-note').textContent = ''; offer('');
    if (searching) { search(); $('song-search').focus(); } else drawList();
  };
  $('song-back').onclick = leave;
  addEventListener('popstate', e => { if (shown && song && location.hash === '#songs' && !e.state?.song) back(); });
  $('song-play').onclick = toggle;
  $('speed').oninput = e => { song.speed = e.target.value / 100; laps = 0; apply(); keep(); render(); };
  $('sound').onchange = e => { const now = tl ? timeToTick(tl, times(), position()) : 0; stop(); song.sound = e.target.value; keep(); mount().then(() => { if (usesRecording() && tl) seek(tickToTime(tl, times(), now)); }); };
  $('track').onchange = e => { stop(); song.track = +e.target.value; marks = song.marks = null; drawMarks(); keep(); mount(); };
  $('notation').onchange = e => { stop(); song.notation = e.target.checked; keep(); mount(); };
  $('no-bass').onchange = e => { song.noBass = e.target.checked; keep(); swap(); };
  $('write-tab').onclick = $('write-again').onclick = () => { stop(); writeTab(!song.audio); };
  $('hear').onclick = () => writeTab(true);
  $('hear-done').onclick = () => { if (job?.id) fetch(`/api/jobs/${job.id}/finish`, { method: 'POST' }); };
  $('write-stop').onclick = cancelTab;
  $('bass-only').onchange = $('mute-part').onchange = apply;
  $('loop-on').onchange = e => { song.loopOn = e.target.checked; applyLoop(); keep(); };
  $('loop-ramp').onchange = e => { song.ramp = e.target.checked; laps = 0; keep(); };
  $('loop-clear').onclick = () => { song.loop = null; applyLoop(); keep(); render(); };
  $('set-a').onclick = () => point('a'); $('set-b').onclick = () => point('b');
  $('loop-save').onclick = () => { song.loops.push({ name: $('loop-name').value.trim() || `Section ${song.loops.length + 1}`, ...song.loop, speed: song.speed }); $('loop-name').value = ''; saveSong(song); render(); };
  $('match-auto').onclick = () => { stop(); match(); };
  $('match-tap').onclick = () => tapping ? stop() : startTapping();
  $('tap-bar').onpointerdown = tap; // when the finger lands, not when it lifts
  $('tap-bar').onclick = e => { if (!e.detail) tap(); }; // from the keyboard
  $('nudge-back').onclick = () => nudge(-0.02); $('nudge-on').onclick = () => nudge(0.02);
  $('edit-title').onchange = e => { song.title = e.target.value.trim() || 'Untitled'; keep(); render(); };
  $('edit-artist').onchange = e => { song.artist = e.target.value.trim(); keep(); render(); };
  $('song-delete').onclick = async e => {
    if (e.target.textContent === 'Delete song') { e.target.textContent = 'Delete it for good?'; return; }
    const id = song.id; stop(); clearTimeout(saving); if (job?.song === id) cancelTab(); song = null;
    await removeSong(id); leave();
  };
  const paste = () => { $('paste-error').textContent = ''; $('paste').showModal(); };
  $('paste-open').onclick = $('paste-again').onclick = paste;
  $('paste-close').onclick = () => $('paste').close();
  $('paste-form').onsubmit = async e => {
    e.preventDefault();
    try {
      const tex = textToTex($('paste-text').value, { title: song.title, artist: song.artist, bpm: Math.max(40, Math.min(240, +$('paste-bpm').value || 100)), beats: +$('paste-beats').value });
      const file = new File([tex], 'pasted.alphatex');
      await readScore(file, file.name);
      $('paste').close(); $('paste-text').value = '';
      addFiles([file]);
    } catch (err) { $('paste-error').textContent = err.message; }
  };
  const at = e => { const r = canvas.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration(); };
  canvas.onpointerdown = e => { if (!duration()) return; canvas.setPointerCapture(e.pointerId); const t = at(e); drag = [t, t]; };
  canvas.onpointermove = e => { if (drag) drag[1] = at(e); };
  canvas.onpointercancel = () => { drag = null; };
  canvas.onpointerup = () => {
    if (!drag) return;
    const a = Math.min(...drag), b = Math.max(...drag);
    drag = null;
    if (b - a >= 0.4) setLoop(a, b); else seek(a);
    render();
  };
  player.addEventListener('play', () => { if (view && viewReady && usesRecording()) view.api.play(); render(); });
  player.addEventListener('pause', () => { if (view && viewReady && usesRecording()) view.api.pause(); render(); });
  player.addEventListener('loadedmetadata', () => { apply(); render(); });
  player.addEventListener('timeupdate', () => { if (song) watch(); }); // keeps the loop going in a hidden tab
  player.addEventListener('ended', () => { if (tapping) endTapping(); else if (loop() && song.loopOn) { seek(loop().a); player.play(); lapDone(); } render(); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { drawn = ''; if (view) mount(); });
}
