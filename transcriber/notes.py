"""Turns note likelihoods from an isolated bass into one clean bass line."""
import numpy as np

LOW, HIGH = 23, 67  # B0 to G4
FRAME = 256 / 22050


def loudness(mono, frames):
    pad = np.pad(mono, (512, 1024))
    x = np.lib.stride_tricks.sliding_window_view(pad, 1024)[::256][:frames]
    return np.sqrt((x ** 2).mean(1) + 1e-12)


def pitch_salience(mono, frames):
    """Harmonic sum over a long window: settles which octave a low note is in."""
    size = 4096
    x = np.lib.stride_tricks.sliding_window_view(np.pad(mono, (size // 2, size)), size)[::256][:frames]
    mag = np.abs(np.fft.rfft(x * np.hanning(size), 2 * size, axis=1)).astype(np.float32)
    mag = np.log1p(mag * 20)
    out = np.zeros((len(x), HIGH - LOW + 1), np.float32)
    for k in range(HIGH - LOW + 1):
        f = 440 * 2 ** ((LOW + k - 69) / 12) * 2 * size / 22050
        for h in range(1, 9):
            c = f * h
            w = max(1, int(c * 0.012))
            a = mag[:, int(round(c)) - w:int(round(c)) + w + 1].max(1)
            # what lies halfway between harmonics counts against this pitch
            m = f * (h - 0.5)
            v = max(1, int(m * 0.012))
            b = mag[:, int(round(m)) - v:int(round(m)) + v + 1].max(1)
            out[:, k] += (a - 0.7 * b) * 0.86 ** (h - 1)
    return out / (out.max(1, keepdims=True) + 1.0)


def decode(mono, note, onset, mix_salience=0.5, stay=8.0, gate_db=-32, start=0.25, jump=1.7):
    """Most likely single line (Viterbi), then split wherever a note is struck again."""
    n = len(note)
    level = loudness(mono, n)
    gate = np.percentile(level, 95) * 10 ** (gate_db / 20)
    p = note[:, LOW - 21:HIGH - 21 + 1]
    sal = np.clip(pitch_salience(mono, n), 0, 1)
    score = np.log(np.clip(p, 0.02, 1)) + mix_salience * 4 * (sal - 1)
    k = score.shape[1]
    # last state is silence
    rest = np.where(level < gate, 0.0, np.log(0.12) - mix_salience)
    emit = np.concatenate([score, rest[:, None]], 1)
    emit[level < gate, :k] -= 4
    best, back = emit[0].copy(), np.zeros((n, k + 1), np.int16)
    for i in range(1, n):
        j = int(best.argmax())
        moved = best[j] - stay
        back[i] = np.where(best >= moved, np.arange(k + 1), j)
        best = np.maximum(best, moved) + emit[i]
    path = np.zeros(n, int)
    path[-1] = int(best.argmax())
    for i in range(n - 1, 0, -1):
        path[i - 1] = back[i, path[i]]

    # A string struck again gets louder; a ringing one only wobbles.
    smooth = np.convolve(level, np.ones(3) / 3, 'same')
    before = np.array([smooth[max(0, f - 8):f + 1].min() for f in range(n)])
    after = np.array([smooth[f:f + 7].max() for f in range(n)])
    rise = after / before
    strike = onset[:, LOW - 21:HIGH - 21 + 1]
    out, i = [], 0
    while i < n:
        s = path[i]
        e = i
        while e < n and path[e] == s:
            e += 1
        if s < k:
            cuts = [i]
            col = strike[:, s]
            for f in range(i + 5, e - 3):
                if col[f] > start and rise[f] > jump and col[f] == col[max(0, f - 3):f + 4].max() and f - cuts[-1] >= 5:
                    cuts.append(f)
            # begin on the strike itself when there is one close by
            a, b = max(0, i - 4), min(n, i + 6)
            near = a + int(col[a:b].argmax())
            if col[near] > 0.2:
                cuts[0] = near
            for c, d in zip(cuts, cuts[1:] + [e]):
                if d - c >= 4:
                    out.append((c * FRAME, d * FRAME, LOW + s, float(level[c:d].max())))
        i = e
    return out
