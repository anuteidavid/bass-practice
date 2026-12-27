"""Writes the tabs that come with the app: python library/build.py  (needs mido)

Everything here is free to share: tunes whose copyright has ended with bass lines arranged for
this app, original style studies, and Bach from public-domain Mutopia Project scores."""
import itertools
import json
import re
from pathlib import Path

import mido

HERE = Path(__file__).parent
OUT = HERE.parent / "tabs"
STRINGS = [23, 28, 33, 38, 43]
BEAT = 24  # ticks
S = BEAT // 4  # a sixteenth
SEMI = dict(c=0, d=2, e=4, f=5, g=7, a=9, b=11)
STEP = {"R": 0, "2": 2, "b3": 3, "3": 4, "4": 5, "5": 7, "6": 9, "b7": 10, "8": 12}
KIND = {"": (0, 4, 7), "m": (0, 3, 7), "7": (0, 4, 7, 10), "m7": (0, 3, 7, 10), "5": (0, 7, 12), "m7b5": (0, 3, 6, 10)}


def pitch(name):
    m = re.fullmatch(r"([a-g])(#|b)?(\d)", name)
    return SEMI[m[1]] + {"#": 1, "b": -1, None: 0}[m[2]] + 12 * (int(m[3]) + 1)


def chord(name):
    m = re.fullmatch(r"([A-G])([#b]?)(m7b5|m7|m|7|5|)", name)
    pc = (SEMI[m[1].lower()] + {"#": 1, "b": -1, "": 0}[m[2]]) % 12
    return dict(name=name, root=next(n for n in range(26, 38) if n % 12 == pc), kind=KIND[m[3]])


def melody(text, bar, what):
    """[(start, end, [midi])], checked bar by bar."""
    out, at, size = [], 0, 2
    for i, part in enumerate(text.split("|")):
        used = 0
        for word in part.split():
            note, _, length = word.partition("/")
            size = float(length) if length else size
            ticks = round(size * BEAT / 2)
            if note != "-":
                out.append((at + used, at + used + ticks, [pitch(note)]))
            used += ticks
        assert used == bar, f"{what}: bar {i + 1} has {used / BEAT} beats"
        at += bar
    return out, at // bar


def bars_of(text, beats, what):
    out = []
    for part in text.split("|"):
        names = part.split()
        assert len(names) in (1, 2) and (len(names) == 1 or beats == 4), f"{what}: {part}"
        out.append([(chord(n), beats * BEAT // len(names)) for n in names])
    return out


def approach(now, then, scale):
    """The note before a chord change: a neighbour of the next root that belongs to the key, on the side we come from."""
    if then is None or then == now:
        return now + 7
    side = 1 if now > then else -1
    for d in (side, 2 * side, -side, -2 * side):
        if (then + d) % 12 in scale and then + d != now:
            return then + d
    return then - 1


def arrange(bars, feel, tune=()):
    """A bass line for a chord chart."""
    scale = {(c["root"] + k) % 12 for bar in bars for c, _ in bar for k in c["kind"]} | {n[0] % 12 for _, _, n in tune}
    flat = [(c, n, i) for i, bar in enumerate(bars) for c, n in bar]
    out, at = [], 0
    for k, (c, size, i) in enumerate(flat):
        nxt = flat[k + 1][0]["root"] if k + 1 < len(flat) else None
        r, five = c["root"], c["root"] + 7
        third = r + c["kind"][1]
        lead = approach(r, nxt, scale)
        q = size // BEAT
        if nxt is None:
            line = [(r, size)]
        elif feel == "slow":
            line = [(r, size)] if q < 4 else [(r, 3 * BEAT), (lead, BEAT)]
        elif feel == "waltz":
            line = [(r, 2 * BEAT), (five, BEAT)] if i % 2 == 0 else [(r, BEAT), (third, BEAT), (lead, BEAT)]
        elif feel == "two":
            line = [(r, 2 * BEAT)] if q == 2 else [(r, 2 * BEAT), (five, 2 * BEAT)] if i % 2 == 0 else [(r, 2 * BEAT), (five, BEAT), (lead, BEAT)]
        elif feel == "walk":
            line = [(r, BEAT), (lead, BEAT)] if q == 2 else [(r, BEAT), (third, BEAT), (five, BEAT), (lead, BEAT)] if i % 2 == 0 else [(r, BEAT), (five, BEAT), (r + 9 if c["kind"][1] == 4 else r + 10, BEAT), (lead, BEAT)]
        elif feel == "octave":
            half = [r, r + 12] * q
            line = [(n, BEAT // 2) for n in half[:-1]] + [(lead, BEAT // 2)]
        else:
            line = [(r, BEAT // 2)] * (2 * q - 2) + [(five, BEAT // 2), (lead, BEAT // 2)]
        for n, d in line:
            out.append((at, at + d, [n]))
            at += d
    return out


def patterns(bars, text, what, low=False):
    rows, out, at = [p.split() for p in text.split(";")], [], 0
    flat = [c for bar in bars for c, _ in bar]
    if low:  # start from the open B string
        for c in flat:
            c["root"] = next(n for n in range(23, 35) if n % 12 == c["root"] % 12)
    k = 0
    for i, bar in enumerate(bars):
        c = bar[0][0]
        following = flat[k + len(bar)] if k + len(bar) < len(flat) else None
        k += len(bar)
        if following is None:
            out.append((at, at + 4 * BEAT, [c["root"]]))
            break
        if len(bar) == 2:  # a quick change: root and lead for each
            d = bar[1][0]
            for j, n in enumerate((c["root"], d["root"] - 1, d["root"], following["root"] - 1)):
                out.append((at + j * BEAT, at + (j + 1) * BEAT, [n]))
            at += 4 * BEAT
            continue
        used, size, minor = 0, 4, c["kind"][1] == 3
        for word in rows[i % len(rows)]:
            step, _, length = word.partition("/")
            size = int(length) if length else size
            a, b = at + used * S, at + (used + size) * S
            if step == "x":
                out.append((a, b, ["x"]))
            elif step != "-":
                if step == "<":
                    n = c["root"] + 7 if following["root"] == c["root"] else following["root"] - 1 if following["root"] > 23 else following["root"] + 2
                elif step == "t" or step == "3":
                    n = c["root"] + (3 if minor else 4)
                elif step == "5":
                    n = c["root"] + (6 if 6 in c["kind"] else 7)
                elif step == "6" and minor:
                    n = c["root"] + 10
                else:
                    n = c["root"] + STEP[step]
                out.append((a, b, [n]))
            used += size
        assert used == 16, f"{what}: a pattern has {used} sixteenths"
        at += 4 * BEAT
    return out


# ---- Fingering: a hand position for every note or chord
def shapes(notes):
    notes = sorted(notes)
    while True:
        out = []
        for strings in itertools.combinations(range(5), len(notes)):
            frets = [n - STRINGS[s] for n, s in zip(notes, strings)]
            held = [f for f in frets if f]
            if min(frets) >= 0 and max(frets) <= 17 and (not held or max(held) - min(held) <= 4):
                out.append(tuple(zip(strings, frets)))
        if out:
            return out
        assert len(notes) > 1, notes
        notes.pop(1 if len(notes) > 2 else 0)  # keep the bass note and the top note


def finger(groups):
    cost = []
    for g in groups:
        row = {}
        for sh in shapes(g):
            held = [f for _, f in sh if f]
            own = sum(f * 0.12 + (2 if f > 12 else 0) + (0.5 if s == 0 and f >= 5 else 0) for s, f in sh) / len(sh)
            if not cost:
                row[sh] = (own, None, min(held, default=2))
                continue
            best = None
            for p, (v, _, hand) in cost[-1].items():
                reach = max([max(0, abs(f - hand) - 1) * 0.5 for f in held], default=0)
                total = v + own + reach + 0.15 * abs(sh[0][0] - p[0][0])
                if best is None or total < best[0]:
                    best = (total, p, min(held, default=hand))
            row[sh] = best
        cost.append(row)
    sh = min(cost[-1], key=lambda k: cost[-1][k][0])
    path = [sh]
    for row in reversed(cost[1:]):
        sh = row[sh][1]
        path.append(sh)
    return path[::-1]


# ---- Writing alphaTex
SIZES = [(96, "1", ""), (72, "2", "d"), (48, "2", ""), (36, "4", "d"), (24, "4", ""), (18, "8", "d"), (12, "8", ""), (6, "16", ""), (3, "32", "")]


def pieces(a, b):
    out = []
    while a < b:
        room, inside = b - a, a % BEAT
        if inside and not (inside == BEAT // 2 and room in (24, 36)):
            room = min(room, BEAT - inside)
        n = next(x for x in SIZES if x[0] <= room)
        out.append(n)
        a += n[0]
    return out


def write(events, bar, count, labels=None):
    """events: (start, end, text for one beat, text for the same beat tied over)."""
    rows = [[] for _ in range(count)]
    for a, b, text, tie in events:
        first = True
        while a < b:
            k = a // bar
            if k >= count:
                break
            e = min(b, (k + 1) * bar)
            for size, d, dot in pieces(a - k * bar, e - k * bar):
                rows[k].append((a - k * bar, size, text if first else tie, d, dot))
                a, first = a + size, False
    done = []
    for k, row in enumerate(rows):
        at, words = 0, []
        def put(text, d, dot):
            fx = [dot] if dot else []
            if labels and (k, at) in labels:
                fx.append(f'ch "{labels[k, at]}"')
            words.append(f"{text}.{d}" + (f" {{{' '.join(fx)}}}" if fx else ""))
        for a, size, text, d, dot in row + [(bar, 0, None, None, None)]:
            for gap, gd, gdot in pieces(at, a):
                put("r", gd, gdot)
                at += gap
            if text:
                put(text, d, dot)
                at += size
        assert at == bar, (k, at)
        done.append(" ".join(words))
    return " |\n".join(done)


def bass(notes, bar, count, labels):
    paths = finger([n for _, _, n in notes if n != ["x"]])
    events, last, it = [], ((1, 0),), iter(paths)
    for a, b, n in notes:
        if n == ["x"]:
            events.append((a, b, f"x.{5 - last[0][0]}", "r"))
            continue
        last = next(it)
        one = [f"{f}.{5 - s}" for s, f in last]
        tie = [f"-.{5 - s}" for s, _ in last]
        wrap = lambda w: w[0] if len(w) == 1 else f"({' '.join(w)})"
        events.append((a, b, wrap(one), wrap(tie)))
    return write(events, bar, count, labels)


NOTE = ["c", "c#", "d", "d#", "e", "f", "f#", "g", "g#", "a", "a#", "b"]
named = lambda n: f"{NOTE[n % 12]}{n // 12 - 1}"


def lead(notes, bar, count):
    return write([(a, b, named(n[0]), named(n[0]) + "{t}") for a, b, n in notes], bar, count)


def keys(bars, bar, broken):
    events, at = [], 0
    for row in bars:
        for c, size in row:
            top = [55 + (c["root"] + k - 55) % 12 for k in c["kind"]]
            top = sorted(set(top))
            if broken:  # one note at a time, up and back
                walk = (top + top[-2:0:-1]) * 4
                for j in range(size // (BEAT // 2)):
                    events.append((at + j * BEAT // 2, at + (j + 1) * BEAT // 2, named(walk[j]), "r"))
            else:
                events.append((at, at + size, f"({' '.join(map(named, top))})", f"({' '.join(named(t) + '{t}' for t in top)})"))
            at += size
    return write(events, bar, len(bars))


K, SN, H, RIM = 36, 38, 42, 37
DRUMS = {  # sixteenths in a bar of four
    "rock": {K: (0, 8, 10), SN: (4, 12), H: range(0, 16, 2)}, "soul": {K: (0, 6, 8), SN: (4, 12), H: range(0, 16, 2)},
    "two": {K: (0, 8), SN: (4, 12), H: (4, 12)}, "walk": {K: (0,), RIM: (12,), H: (0, 4, 6, 8, 12, 14)},
    "slow": {K: (0, 10), RIM: (8,), H: range(0, 16, 4)}, "funk": {K: (0, 3, 10), SN: (4, 12), H: range(0, 16)},
    "disco": {K: (0, 4, 8, 12), SN: (4, 12), H: (2, 6, 10, 14)}, "octave": {K: (0, 4, 8, 12), H: (2, 6, 10, 14)},
    "reggae": {K: (8,), RIM: (8,), H: range(0, 16, 2)}, "bossa": {K: (0, 6, 8, 14), RIM: (0, 6, 12), H: range(0, 16, 2)},
    "metal": {K: (0, 2, 3, 4, 6, 7, 8, 10, 11, 12, 14, 15), SN: (4, 12), H: range(0, 16, 4)},
    "shuffle": {K: (0, 8), SN: (4, 12), H: range(0, 16, 2)}, "waltz": {K: (0,), H: (4, 8)},
}


def drums(feel, beats, count):
    kit = DRUMS[feel]
    steps = sorted({s for v in kit.values() for s in v if s < beats * 4})
    one = [(s * S, (steps + [beats * 4])[i + 1] * S, f"({' '.join(str(d) for d, v in kit.items() if s in v)})", "r") for i, s in enumerate(steps)]
    bar = beats * BEAT
    return write([(a + k * bar, b + k * bar, t, u) for k in range(count) for a, b, t, u in one], bar, count)


def tex(title, artist, bpm, beats, tracks, swing=False, count_ts=4):
    out = [f'\\title "{title}"', f'\\artist "{artist}"', f"\\tempo {bpm}"]
    for i, (name, staff, body) in enumerate(tracks):
        first = f"\\ts ({beats} {count_ts}) " + ("\\tf t8 " if swing else "")
        staff, _, volume = staff.partition("~v")
        out += [f'\\track "{name}"' + (f" {{volume {volume}}}" if volume else ""), staff, first + body]
    return "\n".join(out) + "\n"


TAB = "\\staff {tabs}\n\\tuning (g2 d2 a1 e1 b0)\n\\instrument 33"
index = []


def save(kind, title, artist, level, about, bpm, bars, text):
    key = re.sub(r"[^a-z0-9]+", "-", f"{title}".lower()).strip("-")
    assert key not in {x["id"] for x in index}, key
    (OUT / f"{key}.alphatex").write_text(text)
    index.append(dict(id=key, kind=kind, title=title, artist=artist, level=level, about=about, bpm=bpm, bars=bars))


def blocks(file):
    for block in re.split(r"^= ", (HERE / file).read_text(), flags=re.M)[1:]:
        head, *rest = block.strip().split("\n")
        yield [x.strip() for x in head.split("|")], {l.split(":")[0]: l.partition(":")[2] for l in rest if not l.startswith("#")}


def chart(bars):
    out, last = {}, None
    for k, row in enumerate(bars):
        at = 0
        for c, size in row:
            if c["name"] != last:
                out[k, at] = last = c["name"]
            at += size
    return out


def main():
    OUT.mkdir(exist_ok=True)
    for old in OUT.glob("*.alphatex"):
        old.unlink()
    for (title, artist, level, beats, bpm, feel, about), d in blocks("songs.txt"):
        beats, bar = int(beats), int(beats) * BEAT
        bars = bars_of(d["c"], beats, title)
        n = len(bars)
        tune = melody(d["m"], bar, title)[0] if "m" in d else ()
        line = arrange(bars, feel, tune)
        if "b" in d:
            line, m = melody(d["b"], bar, title + " bass")
            assert m == n, (title, m, n)
        tracks = [("Bass", TAB, bass(line, bar, n, chart(bars)))]
        if "m" in d:
            tune, m = melody(d["m"], bar, title)
            assert m == n, f"{title}: {m} bars of melody, {n} of chords"
            tracks.append(("Melody", "\\staff {score}\n\\instrument 25", lead(tune, bar, n)))
        tracks.append(("Keys", "\\staff {score}\n\\instrument 4~v10", keys(bars, bar, "m" not in d)))
        tracks.append(("Drums", "\\instrument percussion~v9", drums("waltz" if beats == 3 else feel, beats, n)))
        save("Songs", title, artist, level, about, int(bpm), n, tex(title, artist, bpm, beats, tracks, "swing" in d))
    for (title, level, bpm, feel, about), d in blocks("styles.txt"):
        bars = bars_of(d["c"], 4, title)
        n, bar = len(bars), 4 * BEAT
        tracks = [("Bass", TAB, bass(patterns(bars, d["p"], title, "low" in d), bar, n, chart(bars))),
                  ("Keys", "\\staff {score}\n\\instrument 4~v10", keys(bars, bar, False)),
                  ("Drums", "\\instrument percussion~v10", drums(feel, 4, n))]
        save("Styles", title, "Style study", level, about, int(bpm), n, tex(title, "Style study", bpm, 4, tracks, "swing" in d))
    # file, movement, beats in a bar, beats before the first bar line, tempo, level
    bach = {("bwv1007", 1, "G major"): [("", "Prelude", 4, 0, 66, "Medium"), ("-1", "Allemande", 4, .25, 66, "Hard"), ("-2", "Courante", 3, .5, 84, "Hard"), ("-3", "Sarabande", 3, 0, 48, "Hard"), ("-4", "Minuet 1", 3, 0, 108, "Medium"), ("-5", "Minuet 2", 3, 0, 108, "Medium"), ("-6", "Gigue", 6, .5, 96, "Hard")],
            ("cellosuite3", 3, "C major"): [("", "Prelude", 3, 0, 84, "Hard"), ("-1", "Allemande", 4, .75, 54, "Hard"), ("-2", "Courante", 3, .5, 120, "Hard"), ("-3", "Sarabande", 3, 0, 50, "Hard"), ("-4", "Bourrées", 4, 1, 126, "Medium"), ("-5", "Gigue", 3.8, .5, 92, "Hard")],
            ("bwv1010", 4, "E flat major"): [("", "Prelude", 4, 0, 100, "Hard"), ("-1", "Allemande", 4, .5, 84, "Hard"), ("-2", "Courante", 3, .5, 92, "Hard"), ("-3", "Sarabande", 3, 0, 60, "Hard"), ("-4", "Bourrée 1", 4, 1, 120, "Hard"), ("-5", "Bourrée 2", 4, 1, 120, "Medium"), ("-6", "Gigue", 12, .5, 110, "Hard")]}
    for (stem, number, key), rows in bach.items():
        for end, name, beats, before, bpm, level in rows:
            song = mido.MidiFile(HERE / "bach" / f"{stem}{end}.mid")
            q = song.ticks_per_beat
            count_ts, ts = 4, beats
            bar = beats * BEAT if beats < 6 else beats * BEAT // 2
            if beats == 6 or beats == 12:
                count_ts = 8
            if beats == 3.8:
                bar, ts, count_ts = 3 * BEAT // 2, 3, 8
            shift = 0 if not before else bar - round(before * BEAT)
            held, groups = {}, {}
            for t in song.tracks:
                now = 0
                for e in t:
                    now += e.time
                    if e.type == "note_on" and e.velocity:
                        held.setdefault(e.note, []).append(now)
                    elif e.type in ("note_off", "note_on") and held.get(e.note):
                        a = held[e.note].pop(0)
                        tick = lambda x: int(round(x / q * BEAT / 3)) * 3 + shift
                        g = groups.setdefault(tick(a), {})
                        g[e.note - 12] = max(g.get(e.note - 12, 0), tick(now))  # the cello part, an octave down
            at = sorted(groups)
            notes = []
            for i, a in enumerate(at):
                stop = max(groups[a].values())
                stop = max(a + 3, min(stop, at[i + 1] if i + 1 < len(at) else stop))
                notes.append((a, stop, list(groups[a])))
            n = -(-max(b for _, b, _ in notes) // bar)
            title = f"Cello Suite {number}: {name}"
            save("Bach", title, "J. S. Bach", level, f"{key}. The cello part an octave lower, where it fits a five-string.", bpm, n, tex(title, "J. S. Bach", bpm, ts, [("Bass", TAB, bass(notes, bar, n, None))], count_ts=count_ts))
    order = ["Starter", "Easy", "Medium", "Hard"]
    index.sort(key=lambda x: (["Songs", "Styles", "Bach"].index(x["kind"]), order.index(x["level"]) if x["kind"] != "Bach" else 0))
    (OUT / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=0))
    print(len(index), "tabs")


main()
