// Everything you record stays in this browser's localStorage.
const KEY = 'bass-practice';
const defaults = {
  settings: { device: '', sensitivity: 5, latency: null, a4: 440 },
  groove: { bpm: 90, pattern: 'Rock', division: 2, gap: '0/0', rampBy: 0, rampEvery: 4, rampTo: 120, drums: 0.8, click: 0.5 },
  neck: { mode: 'learn', maxFret: 12, root: 'E', shape: 'Minor pentatonic', fret: 0, labels: 'name' },
  days: {},      // '2026-01-31': { groove: seconds, neck: seconds, songs: seconds }
  takes: [],     // timing results
  finds: [],     // note-finding results
  lessons: { done: {}, at: '' }, // theory lessons
  songs: {},     // loops and speed by file name and size
  routine: [
    { id: 1, name: 'Warm up on E minor pentatonic', minutes: 3, tool: 'neck', set: { mode: 'shapes', root: 'E', shape: 'Minor pentatonic' } },
    { id: 2, name: 'Find notes on the neck', minutes: 4, tool: 'neck', set: { mode: 'find' } },
    { id: 5, name: 'Next theory lesson', minutes: 5, tool: 'neck', set: { mode: 'learn' } },
    { id: 3, name: 'Eighths with the beat dropping out', minutes: 5, tool: 'groove', set: { pattern: 'Rock', division: 2, gap: '3/1' } },
    { id: 4, name: 'Work on a song section', minutes: 8, tool: 'songs', set: {} },
  ],
};

const merge = saved => {
  const out = structuredClone(defaults);
  for (const k in out) {
    const v = saved?.[k];
    if (v == null) continue;
    if (Array.isArray(out[k])) { if (Array.isArray(v)) out[k] = v; }
    else if (typeof v === 'object') out[k] = { ...out[k], ...v };
  }
  return out;
};

let saved = null;
try { saved = JSON.parse(localStorage.getItem(KEY)); } catch { /* start fresh */ }
export const data = merge(saved);

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(data)); return true; } catch { return false; }
}
export const dayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function addSeconds(tool, seconds) {
  const day = data.days[dayKey()] ??= {};
  day[tool] = (day[tool] || 0) + seconds;
  save();
}
export const secondsOn = key => Object.values(data.days[key] || {}).reduce((a, b) => a + b, 0);

export const daysAgo = n => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return d; };

// Days in a row with at least a minute. Today only counts once you have played.
export function streak() {
  let n = secondsOn(dayKey()) >= 60 ? 1 : 0;
  for (let i = 1; secondsOn(dayKey(daysAgo(i))) >= 60; i++) n++;
  return n;
}
export function restore(text) {
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || !parsed.settings || !parsed.days) throw new Error('Not a practice backup');
  Object.assign(data, merge(parsed));
  save();
}
