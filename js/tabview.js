// Draws a tab and moves its cursor. Plays it too when there is no recording.
import { textToTex } from './tabtext.js';

const BASE = new URL('../vendor/alphatab/', import.meta.url).href;
let lib;
export const engine = () => lib ??= import(`${BASE}alphaTab.min.mjs`).catch(e => { lib = null; throw e; });

// Accepts Guitar Pro 3 to 8, MusicXML, Capella, alphaTex and plain text tabs.
export async function readScore(blob, name = '') {
  const at = await engine();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const text = () => new TextDecoder().decode(bytes);
  const tex = t => { const i = new at.importer.AlphaTexImporter(); i.initFromString(t, new at.Settings()); return i.readScore(); };
  if (/\.(alphatex|atex|tex)$/i.test(name)) return tex(text());
  if (/\.(txt|tab|btab)$/i.test(name)) return tex(textToTex(text()));
  try { return at.importer.ScoreLoader.loadScoreFromBytes(bytes, new at.Settings()); }
  catch { throw new Error('That file isn’t a tab this app can read. Use Guitar Pro (.gp, .gpx, .gp3 to .gp5), MusicXML, or a text tab.'); }
}

let probe;
function hex(name) { // the tab engine needs plain colours
  probe ??= document.body.appendChild(Object.assign(document.createElement('i'), { hidden: true }));
  probe.style.color = `var(${name})`;
  const [r, g, b] = getComputedStyle(probe).color.match(/[\d.]+/g).map(Number);
  return '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
}

export async function mountTab({ box, scroller, score, track, recording, notation, onBeat, onFinish, onReady, onError }) {
  const at = await engine();
  const ink = hex('--ink'), line = hex('--soft'), muted = hex('--muted'), off = {};
  for (const k of ['ScoreTitle', 'ScoreSubTitle', 'ScoreArtist', 'ScoreAlbum', 'ScoreWords', 'ScoreMusic', 'ScoreWordsAndMusic', 'ScoreCopyright', 'TrackNames']) off[k] = false;
  const api = new at.AlphaTabApi(box, {
    core: { fontDirectory: BASE, engine: 'svg', enableLazyLoading: false },
    display: {
      layoutMode: 'Page', staveProfile: notation ? 'ScoreTab' : 'Tab', scale: box.clientWidth < 600 ? 0.85 : 1.05,
      resources: { mainGlyphColor: ink, secondaryGlyphColor: muted, staffLineColor: line, barSeparatorColor: line, barNumberColor: muted, scoreInfoColor: ink },
    },
    notation: { rhythmMode: 'ShowWithBars', elements: off },
    player: {
      playerMode: recording ? 'EnabledExternalMedia' : 'EnabledSynthesizer', soundFont: `${BASE}sonivox.sf3`,
      enableCursor: true, enableAnimatedBeatCursor: true, enableSeekToClick: false, enablePlaybackRangeSelection: false, scrollElement: scroller, scrollMode: 'Continuous', scrollOffsetY: -20,
    },
  });
  api.error.on(e => onError(e));
  api.scoreLoaded.on(() => { if (recording && api.player) attach(); });
  // The recording is in charge; the engine only follows it.
  const attach = () => {
    const out = api.player?.output;
    if (out && 'handler' in out && !out.handler) out.handler = { get backingTrackDuration() { return recording.seconds() * 1000; }, playbackRate: 1, masterVolume: 1, seekTo() {}, play() {}, pause() {} };
    return out;
  };
  api.playerReady.on(() => { attach(); onReady(); });
  api.playerFinished.on(() => { if (!recording) onFinish(); });
  let from = null, to = null;
  api.beatMouseDown.on(b => { from = to = b; });
  api.beatMouseMove.on(b => { if (from) { to = b; if (b !== from) api.highlightPlaybackRange(from, b); } });
  api.beatMouseUp.on(b => { if (from) onBeat(from, b || to); from = to = null; });
  api.renderScore(score, [track]);
  return {
    api,
    follow: ms => attach()?.updatePosition?.(ms),
    sync(bars, times) {
      const pts = bars.map((b, i) => ({ barIndex: b.index, barOccurence: b.occurrence, barPosition: 0, millisecondOffset: times[i] * 1000 }));
      const z = bars.at(-1);
      pts.push({ barIndex: z.index, barOccurence: z.occurrence, barPosition: 1, millisecondOffset: times.at(-1) * 1000 });
      score.applyFlatSyncPoints(pts);
      api.updateSyncPoints();
    },
    destroy() { api.destroy(); box.replaceChildren(); },
  };
}
