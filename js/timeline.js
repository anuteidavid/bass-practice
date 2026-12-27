// Flattens a score into the order it is actually played, with repeats written out.
import { STRINGS } from './theory.js';

export function bassTrack(score) {
  const rank = t => {
    const s = t.staves[0], tuning = s?.stringTuning?.tunings || [];
    if (!s || s.isPercussion) return -10;
    const program = t.playbackInfo.program;
    return (program >= 32 && program <= 39 ? 4 : 0) + (/bass/i.test(t.name) ? 3 : 0) + (tuning.length && Math.min(...tuning) <= 30 ? 3 : 0) - (tuning.length ? 0 : 2);
  };
  return score.tracks.reduce((best, t) => rank(t) > rank(best) ? t : best, score.tracks[0]).index;
}

function place(midi, open) {
  const same = STRINGS.indexOf(open);
  if (same >= 0) return { string: same, fret: midi - open };
  let string = 0;
  STRINGS.forEach((o, i) => { if (o <= midi && midi - o <= 12 && Math.abs(o - open) < Math.abs(STRINGS[string] - open)) string = i; });
  return { string, fret: midi - STRINGS[string] };
}

export function buildTimeline(at, score, trackIndex) {
  const nothing = new Proxy({}, { get: () => () => {} });
  const gen = new at.midi.MidiFileGenerator(score, null, nothing);
  gen.generate();
  const seen = {}, bars = [];
  let sec = 0;
  for (const mb of gen.tickLookup.masterBars) {
    const index = mb.masterBar.index, start = sec;
    const changes = mb.tempoChanges.length ? mb.tempoChanges : [{ tick: mb.start, tempo: 120 }];
    changes.forEach((c, i) => {
      const from = i ? c.tick : mb.start, to = changes[i + 1]?.tick ?? mb.end;
      sec += (to - from) / 960 * 60 / c.tempo;
    });
    bars.push({ index, occurrence: seen[index] = (seen[index] ?? -1) + 1, start: mb.start, end: mb.end, sec: start });
  }
  const notesOf = track => {
    const out = [];
    bars.forEach((bar, b) => {
      for (const staff of track.staves) for (const voice of staff.bars[bar.index]?.voices || []) for (const beat of voice.beats) for (const n of beat.notes) {
        const tick = bar.start + beat.playbackStart, midi = n.realValue;
        if (n.isTieDestination) { // lengthen the note it is tied to
          const from = out.findLast(o => o.midi === midi && o.tick < tick);
          if (from) from.end = tick + beat.playbackDuration;
          continue;
        }
        const open = n.isStringed ? midi - n.fret : midi;
        out.push({ bar: b, tick, end: tick + beat.playbackDuration, midi, dead: n.isDead, drum: staff.isPercussion, ...(n.isStringed ? place(midi, open) : place(midi, 28)) });
      }
    });
    return out.sort((a, b) => a.tick - b.tick || a.midi - b.midi);
  };
  return { bars, length: sec, notes: notesOf(score.tracks[trackIndex]), others: score.tracks.filter(t => t.index !== trackIndex).flatMap(notesOf) };
}

// Bar start times plus the end of the last bar.
export const nominalTimes = tl => [...tl.bars.map(b => b.sec), tl.length];

export function tickToTime(tl, times, tick) {
  const i = barAtTick(tl, tick), b = tl.bars[i];
  return times[i] + (times[i + 1] - times[i]) * (tick - b.start) / (b.end - b.start);
}
export function timeToTick(tl, times, time) {
  let i = times.findLastIndex(t => t <= time);
  i = Math.max(0, Math.min(tl.bars.length - 1, i));
  const b = tl.bars[i], f = Math.max(0, Math.min(1, (time - times[i]) / (times[i + 1] - times[i])));
  return b.start + f * (b.end - b.start);
}
export const barAtTick = (tl, tick) => Math.max(0, tl.bars.findLastIndex(b => b.start <= tick));
