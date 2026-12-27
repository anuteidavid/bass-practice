// Lines a tab up with a recording. Compares which notes sound when (dynamic time
// warping over pitch classes), then fine-tunes each bar on the attacks.
export const RATE = 11025;

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, step = -2 * Math.PI / len;
    for (let k = 0; k < half; k++) {
      const c = Math.cos(step * k), s = Math.sin(step * k);
      for (let i = k; i < n; i += len) {
        const j = i + half, xr = re[j] * c - im[j] * s, xi = re[j] * s + im[j] * c;
        re[j] = re[i] - xr; im[j] = im[i] - xi; re[i] += xr; im[i] += xi;
      }
    }
  }
}
// Calls fn(frame, magnitudes) with frames centred on frame * hop.
function spectra(pcm, size, hop, fn) {
  const win = Float32Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / size));
  const re = new Float32Array(size), im = new Float32Array(size), mag = new Float32Array(size / 2);
  const frames = Math.floor(pcm.length / hop) + 1;
  for (let f = 0; f < frames; f++) {
    const start = f * hop - size / 2;
    for (let i = 0; i < size; i++) { re[i] = (pcm[start + i] || 0) * win[i]; im[i] = 0; }
    fft(re, im);
    for (let i = 0; i < size / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
    fn(f, mag);
  }
  return frames;
}

const DIM = 24; // 12 low pitch classes, then 12 for the whole band
function normalise(v, at, floor) {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += v[at + i] ** 2;
  const n = Math.sqrt(sum);
  for (let i = 0; i < 12; i++) v[at + i] = n > floor ? v[at + i] / n : 0;
}
function audioFeatures(pcm, hop) {
  const size = 4096, count = Math.floor(pcm.length / hop) + 1, out = new Float32Array(count * DIM);
  const pc = i => { const m = 69 + 12 * Math.log2(i * RATE / size / 440); return ((Math.round(m) % 12) + 12) % 12; };
  const lo = [Math.ceil(55 * size / RATE), Math.floor(260 * size / RATE)], hi = Math.floor(2000 * size / RATE);
  const map = Array.from({ length: hi + 1 }, (_, i) => i ? pc(i) : 0);
  spectra(pcm, size, hop, (f, mag) => {
    // Peaks only, so a loud note doesn't leak into its neighbours.
    for (let i = lo[0]; i <= hi; i++) if (mag[i] > mag[i - 1] && mag[i] >= mag[i + 1]) {
      const v = Math.log1p(mag[i]);
      if (i <= lo[1]) out[f * DIM + map[i]] += v;
      if (i > lo[1] * 0.75) out[f * DIM + 12 + map[i]] += v;
    }
    normalise(out, f * DIM, 0.8); normalise(out, f * DIM + 12, 0.8);
  });
  return { data: out, count };
}
function scoreFeatures(bass, others, length, step) {
  const count = Math.max(2, Math.round(length / step)), out = new Float32Array(count * DIM);
  const add = (n, at, w) => {
    for (let f = Math.max(0, Math.round(n.from / step)); f <= Math.min(count - 1, Math.round(n.to / step) - 1 || 0); f++) {
      const fade = w * Math.exp(-(f * step - n.from) * 0.8);
      out[f * DIM + at + n.midi % 12] += fade;
      out[f * DIM + at + (n.midi + 7) % 12] += fade * 0.25; // third harmonic
    }
  };
  for (const n of bass) { add(n, 0, 1); if (others.length) add(n, 12, 0.6); }
  for (const n of others) { add(n, 12, 1); if (n.midi < 60) add(n, 0, 0.3); }
  for (let f = 0; f < count; f++) { normalise(out, f * DIM, 1e-3); normalise(out, f * DIM + 12, 1e-3); }
  return { data: out, count };
}

// The tab may start and end anywhere inside the recording.
function warp(tab, audio, full) {
  const n = tab.count, m = audio.count, A = tab.data, B = audio.data;
  const back = new Uint8Array(n * m);
  const cost = (i, j) => {
    let low = 0, all = 0, a = 0, b = 0;
    for (let k = 0, x = i * DIM, y = j * DIM; k < 12; k++) {
      low += A[x + k] * B[y + k]; a += A[x + k]; b += B[y + k];
      if (full) all += A[x + 12 + k] * B[y + 12 + k];
    }
    const c = a === 0 ? (b === 0 ? 0.1 : 0.45) : b === 0 ? 0.7 : 1 - low;
    return full ? 0.5 * c + 0.5 * (1 - all) : c;
  };
  let p2 = new Float32Array(m), p1 = new Float32Array(m), cur = new Float32Array(m), sum = 0, cells = 0;
  for (let j = 0; j < m; j++) p1[j] = cost(0, j);
  p2.fill(Infinity);
  for (let i = 1; i < n; i++) {
    for (let j = 0; j < m; j++) {
      const c = cost(i, j);
      sum += c; cells++;
      const a = j > 0 ? p1[j - 1] + c : Infinity;
      const b = j > 1 ? p1[j - 2] + c + 0.03 : Infinity;
      const d = j > 0 ? p2[j - 1] + 2 * c + 0.03 : Infinity;
      if (a <= b && a <= d) { cur[j] = a; back[i * m + j] = 1; }
      else if (b <= d) { cur[j] = b; back[i * m + j] = 2; }
      else { cur[j] = d; back[i * m + j] = 3; }
    }
    [p2, p1, cur] = [p1, cur, p2];
  }
  let j = 0;
  for (let k = 1; k < m; k++) if (p1[k] < p1[j]) j = k;
  const total = p1[j] / n, path = [];
  if (!Number.isFinite(total)) return null;
  for (let i = n - 1; i > 0;) {
    path.push([i, j]);
    const s = back[i * m + j];
    if (s === 1) { i--; j--; } else if (s === 2) { i--; j -= 2; } else { i -= 2; j--; }
    if (i <= 0) path.push([0, j]);
  }
  return { path: path.reverse(), better: sum / cells - total };
}

function fit(points, x) { // weighted straight line, evaluated at x
  let w = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [px, py] of points) {
    const d = (px - x) / 1.6;
    if (Math.abs(d) > 1) continue;
    const k = (1 - Math.abs(d) ** 3) ** 3;
    w += k; sx += k * (px - x); sy += k * py; sxx += k * (px - x) ** 2; sxy += k * (px - x) * py;
  }
  const den = w * sxx - sx * sx;
  return Math.abs(den) < 1e-9 ? (w ? sy / w : null) : (sxx * sy - sx * sxy) / den;
}

function attacks(pcm) {
  const size = 512, hop = 128, env = new Float32Array(Math.floor(pcm.length / hop) + 1);
  let before = new Float32Array(size / 2);
  spectra(pcm, size, hop, (f, mag) => {
    let s = 0;
    for (let i = 2; i < size / 2; i++) { const v = Math.log1p(8 * mag[i]); if (v > before[i]) s += v - before[i]; before[i] = v; }
    env[f] = s;
  });
  // Remove the local average so only sharp rises count.
  const out = new Float32Array(env.length), r = 17;
  let run = 0;
  for (let i = -r; i < env.length; i++) {
    run += env[i + r] || 0; run -= env[i - r - 1] || 0;
    if (i >= 0) out[i] = Math.max(0, env[i] - run / (2 * r + 1));
  }
  const top = Float32Array.from(out).sort()[Math.floor(out.length * 0.98)] || 1;
  return t => { const x = (t - 0.006) * RATE / hop, i = Math.floor(x); return Math.min(1, ((out[i] || 0) * (1 - x + i) + (out[i + 1] || 0) * (x - i)) / top); };
}

// Tempo drifts but doesn't jitter, so pull each bar onto a curve through its neighbours.
function smooth(times, bars) {
  return times.map((t, i) => {
    if (i < 2 || i > times.length - 4) return t; // a curve is unreliable at its ends
    const a = Math.max(0, Math.min(times.length - 7, i - 3)), xs = [], ys = [];
    for (let k = Math.max(0, a); k < Math.min(times.length - 1, a + 7); k++) { xs.push(bars[k] - bars[i]); ys.push(times[k]); }
    if (xs.length < 5) return t;
    let w = xs.map(() => 1), at = t;
    for (let round = 0; round < 3; round++) {
      const S = p => xs.reduce((s, x, k) => s + w[k] * x ** p, 0), Y = p => xs.reduce((s, x, k) => s + w[k] * ys[k] * x ** p, 0);
      const [s0, s1, s2, s3, s4] = [0, 1, 2, 3, 4].map(S), [y0, y1, y2] = [0, 1, 2].map(Y);
      const det = (a, b, c, d, e, f, g, h, i) => a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
      const D = det(s0, s1, s2, s1, s2, s3, s2, s3, s4);
      if (Math.abs(D) < 1e-9) return t;
      const c0 = det(y0, s1, s2, y1, s2, s3, y2, s3, s4) / D, c1 = det(s0, y0, s2, s1, y1, s3, s2, y2, s4) / D, c2 = det(s0, s1, y0, s1, s2, y1, s2, s3, y2) / D;
      at = c0;
      w = xs.map((x, k) => 1 / (1 + ((ys[k] - c0 - c1 * x - c2 * x * x) / 0.02) ** 2)); // ignore bars that landed badly
    }
    return at;
  });
}

function refine(times, bars, notes, attack) {
  const at = (n, t) => t[n.bar] + (t[n.bar + 1] - t[n.bar]) * n.part;
  const byBar = times.map(() => []);
  for (const n of notes) byBar[n.bar].push(n);
  for (const [reach, span] of [[0.16, 3], [0.09, 2], [0.04, 2]]) {
    const shifts = times.map((_, b) => {
      const near = [];
      for (let k = b - span; k < b + span; k++) if (byBar[k]) near.push(...byBar[k]);
      if (near.length < 3) return 0;
      let best = 0, top = -1;
      for (let s = -reach; s <= reach + 1e-9; s += 0.005) {
        let v = 0;
        for (const n of near) v += attack(at(n, times) + s);
        v = v / near.length * Math.exp(-0.5 * (s / (reach * 0.8)) ** 2);
        if (v > top) { top = v; best = s; }
      }
      return best;
    });
    times = times.map((t, b) => {
      const w = [shifts[b - 1], shifts[b], shifts[b + 1]].filter(x => x != null).sort((x, y) => x - y);
      return t + w[w.length >> 1];
    });
    times = smooth(times, bars);
  }
  return times;
}

// bars: nominal start times plus the end. notes: { from, to, midi, bar, part }.
export function align(pcm, { bars, bass, others }) {
  let hop = 512;
  while (pcm.length / hop > 6500) hop *= 2;
  const step = hop / RATE, length = bars.at(-1), audio = audioFeatures(pcm, hop);
  let scale = 1, found;
  const stretch = (list, s) => list.map(n => ({ ...n, from: n.from * s, to: n.to * s }));
  for (let pass = 0; pass < 2; pass++) {
    // A tab longer than the recording has to be squeezed to fit at all.
    if (length * scale > audio.count * step * 1.9) scale = audio.count * step * 0.98 / length;
    const tab = scoreFeatures(stretch(bass, scale), stretch(others, scale), length * scale, step);
    const w = warp(tab, audio, others.length > 0);
    if (!w) return null;
    found = { ...w, scale };
    const a = w.path[Math.floor(w.path.length * 0.05)], b = w.path[Math.floor(w.path.length * 0.95)];
    if (b[0] > a[0]) scale *= Math.max(0.5, Math.min(2, (b[1] - a[1]) / (b[0] - a[0])));
  }
  const points = found.path.map(([i, j]) => [i * step, j * step]);
  let times = bars.map(b => fit(points, b * found.scale) ?? points.at(-1)[1]);
  times = refine(times, bars, [...bass, ...others], attacks(pcm));
  // The outer bars have neighbours on one side only, so check them against the tempo next to them.
  const steady = (i, by) => {
    const rate = (p, q) => (times[q] - times[p]) / (bars[q] - bars[p]);
    if (Math.abs(rate(i + by, i + 3 * by) / rate(i + 3 * by, i + 5 * by) - 1) > 0.012) return; // tempo is moving, so trust the attacks
    const a = i + by, b = i + 3 * by, guess = times[a] + (times[b] - times[a]) / (bars[b] - bars[a]) * (bars[i] - bars[a]);
    if (Math.abs(times[i] - guess) > 0.025) times[i] = guess;
  };
  if (times.length > 8) { steady(1, 1); steady(0, 1); steady(times.length - 3, -1); steady(times.length - 2, -1); }
  // Nothing marks where the last bar stops, so give it the length of the one before.
  const z = times.length - 1, gap = i => (times[i] - times[i - 1]) / (bars[i] - bars[i - 1]);
  if (z > 1) times[z] = times[z - 1] + gap(z - 1) * (bars[z] - bars[z - 1]);
  for (let i = 1; i < times.length; i++) times[i] = Math.max(times[i], times[i - 1] + 0.1);
  return { times: times.map(t => +t.toFixed(4)), confidence: found.better };
}
