"""Bars, fingering and the finished tab."""
import numpy as np

STRINGS = [23, 28, 33, 38, 43]  # B E A D G
NAMES = ["c", "c#", "d", "d#", "e", "f", "f#", "g", "g#", "a", "a#", "b"]


def bar_lines(beats, downbeats, length):
    """Fill in the beat grid and settle on one number of beats per bar."""
    beats = np.asarray(beats, float)
    if len(beats) < 8:
        raise ValueError("No steady beat found in this recording.")
    # mend gaps where the tracker lost the beat
    step = np.median(np.diff(beats))
    grid = [beats[0]]
    for b in beats[1:]:
        gap = b - grid[-1]
        if gap < 0.5 * step:
            continue
        local = np.median(np.diff(grid[-8:])) if len(grid) > 4 else step
        k = max(1, int(round(gap / local)))
        prev = grid[-1]
        grid += [prev + gap * (i + 1) / k for i in range(k)]
    grid = np.array(grid)
    while grid[0] - step > -0.05:
        grid = np.insert(grid, 0, grid[0] - step)
    while grid[-1] < length:
        grid = np.append(grid, grid[-1] + step)
    marks = [int(np.abs(grid - d).argmin()) for d in downbeats]
    gaps = np.diff(marks)
    votes = {k: int((gaps == k).sum()) for k in (3, 4)}
    per = 3 if votes[3] > 1.5 * votes[4] else 4
    # The phase may slip where a song has an odd bar, so follow the downbeats.
    phase = np.bincount([m % per for m in marks], minlength=per).argmax() if marks else 0
    return grid, per, int(phase)


def quantise(notes, grid, per, phase):
    """Place notes on sixteenths, or on triplets in beats that swing. Returns (start, end, midi) in 48ths of a bar beat (12 per beat)."""
    if not notes:
        return []
    def beat_of(t):
        i = int(np.clip(np.searchsorted(grid, t) - 1, 0, len(grid) - 2))
        return i + (t - grid[i]) / (grid[i + 1] - grid[i])
    at = np.array([beat_of(n[0]) for n in notes])
    stop = np.array([beat_of(min(n[1], grid[-1])) for n in notes])
    # Detected starts sit slightly to one side of the beat: remove that lean.
    lean = at * 4 - np.round(at * 4)
    at = at - np.median(lean) / 4
    # Swing or straight, decided for the whole song and then beat by beat.
    err4 = np.abs(at * 4 - np.round(at * 4)) / 4
    err3 = np.abs(at * 3 - np.round(at * 3)) / 3
    off = err4 + err3 > 0.02
    swung = off.sum() > 8 and err3[off].mean() < 0.6 * err4[off].mean()
    out = []
    for a, b, (_, _, midi, loud) in zip(at, stop, notes):
        unit = 4 if swung else 3
        start = int(round(a * 12 / unit)) * unit
        end = max(start + unit, int(round(b * 12 / unit)) * unit)
        if out and start <= out[-1][0]:  # two on one step: keep the longer
            if end - start > out[-1][1] - out[-1][0]:
                out[-1] = [start, end, midi]
            continue
        if out and out[-1][1] > start:
            out[-1][1] = start
        out.append([start, end, midi])
    # A tiny gap before the next note is just the finger lifting.
    for n, m in zip(out, out[1:]):
        if 0 < m[0] - n[1] <= 3 and m[0] - n[0] <= 12:
            n[1] = m[0]
    return [tuple(n) for n in out], swung


def finger(midis, tuning=STRINGS):
    """Choose strings and frets that keep the hand still (dynamic programming)."""
    options = [[(s, m - o) for s, o in enumerate(tuning) if 0 <= m - o <= 17] or [(0, max(0, m - tuning[0]))] for m in midis]
    if not options:
        return []
    def own(c):
        return c[1] * 0.12 + (2.0 if c[1] > 12 else 0) + (0.5 if c[0] == 0 and c[1] >= 5 else 0)
    # state keeps the hand position: the last fretted fret
    cost = [{c: (own(c), None, c[1] or 2) for c in options[0]}]
    for opts in options[1:]:
        row = {}
        for c in opts:
            best = None
            for q, (v, _, hand) in cost[-1].items():
                reach = 0 if c[1] == 0 else max(0, abs(c[1] - hand) - 1) * 0.5
                total = v + own(c) + reach + 0.15 * abs(c[0] - q[0])
                if best is None or total < best[0]:
                    best = (total, q, c[1] or hand)
            row[c] = best
        cost.append(row)
    c = min(cost[-1], key=lambda k: cost[-1][k][0])
    path = [c]
    for i in range(len(cost) - 1, 0, -1):
        c = cost[i][c][1]
        path.append(c)
    return path[::-1]


LENGTHS = {
    False: [(48, "1", ""), (36, "2", "d"), (24, "2", ""), (18, "4", "d"), (12, "4", ""), (9, "8", "d"), (6, "8", ""), (3, "16", "")],
    True: [(48, "1", ""), (36, "2", "d"), (24, "2", ""), (12, "4", ""), (8, "4", "tu 3"), (4, "8", "tu 3")],
}


def pieces(start, end, swung):
    """Split a length so that it reads well: never across the middle of a beat."""
    out = []
    while start < end:
        inside = start % 12
        room = end - start if inside == 0 else min(end - start, 12 - inside)
        size = next(x for x in LENGTHS[swung] if x[0] <= room)
        out.append(size)
        start += size[0]
    return out


def write(notes, swung, grid, per, phase, title, artist):
    """alphaTex plus the time of every bar line in the recording."""
    bar = per * 12
    shift = (per - phase) % per  # beats missing from the first bar
    first = -shift  # grid index of the first bar line
    notes = [(a - first * 12, b - first * 12, m) for a, b, m in notes]
    last = max((b for _, b, _ in notes), default=bar)
    count = int(np.ceil(last / bar))
    start_bar = min((a for a, _, _ in notes), default=0) // bar  # leave out a silent intro
    frets = finger([m for _, _, m in notes])
    bars = [[] for _ in range(count)]
    for (a, b, m), (s, f) in zip(notes, frets):
        tied = False
        while a < b:
            k = a // bar
            if k >= count:
                break
            e = min(b, (k + 1) * bar)
            bars[k].append((a - k * bar, e - k * bar, s, f, tied))
            a, tied = e, True
    fx = lambda t: f"{{{t}}}" if t else ""
    text = []
    for row in bars[start_bar:]:
        at, words = 0, []
        for a, b, s, f, tied in row:
            if a > at:
                words += [f"r.{d}{fx(t)}" for _, d, t in pieces(at, a, swung)]
            for i, (_, d, t) in enumerate(pieces(a, b, swung)):
                words.append(f"{'-' if tied or i else f}.{5 - s}.{d}{fx(t)}")
            at = b
        if at < bar:
            words += [f"r.{d}{fx(t)}" for _, d, t in pieces(at, bar, swung)]
        text.append(" ".join(words))
    step = np.median(np.diff(grid))
    def when(i):
        if i < 0:
            return grid[0] + i * step
        if i >= len(grid):
            return grid[-1] + (i - len(grid) + 1) * step
        return grid[i]
    times = [round(float(when(first + k * per)), 4) for k in range(start_bar, count + 1)]
    if times[0] < 0:
        times[0] = 0.0
    bpm = 60 / step
    clean = lambda s: '"' + " ".join(str(s).replace("\\", "").replace('"', "'").split()) + '"'
    tex = "\n".join([f"\\title {clean(title)}", f"\\artist {clean(artist)}", f"\\tempo {round(bpm)}", '\\track "Bass"', "\\staff {tabs}",
                     "\\tuning (g2 d2 a1 e1 b0)", "\\instrument 33", f"\\ts ({per} 4)", " |\n".join(text)])
    return tex, times
