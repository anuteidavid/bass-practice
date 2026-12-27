"""Writes one tab. Run as its own process, so memory is freed and it can be stopped."""
import json
import subprocess
import sys
from pathlib import Path


def tell(**what):
    print(json.dumps(what), flush=True)


def main(source, folder, title, artist, keep="yes"):
    import numpy as np
    from scipy.signal import resample_poly
    import notes
    import stages
    import tab

    folder = Path(folder)
    tell(stage="Reading the recording", part=0.0)
    mix = stages.load(source)
    length = mix.shape[1] / stages.RATE
    if length < 8:
        raise ValueError("This recording is too short to write a tab from.")
    if length > 20 * 60:
        raise ValueError("This recording is longer than 20 minutes. Use a single song.")
    tell(stage="Isolating the bass", part=0.02)
    bass = stages.isolate_bass(mix, lambda f: tell(stage="Isolating the bass", part=0.02 + 0.83 * f))
    tell(stage="Finding the beat", part=0.86)
    beats, downbeats = stages.track_beats(mix)
    tell(stage="Writing down the notes", part=0.94)
    mono = resample_poly(bass.mean(0), 1, 2).astype(np.float32)
    share = float(np.sqrt((mono ** 2).mean()) / (np.sqrt((mix ** 2).mean()) + 1e-9))
    if share < 0.01:
        raise ValueError("No bass could be heard in this recording.")
    line = notes.decode(mono, *stages.note_scores(mono))
    if len(line) < 4:
        raise ValueError("No bass line could be heard in this recording.")
    grid, per, phase = tab.bar_lines(beats, downbeats, length)
    placed, swung = tab.quantise(line, grid, per, phase)
    tex, times = tab.write(placed, swung, grid, per, phase, title, artist)
    if keep == "yes":
        tell(stage="Making a version without bass", part=0.97)
        rest = mix - bass
        rest /= max(1.0, float(np.abs(rest).max()))
        subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-f", "f32le", "-ac", "2", "-ar", str(stages.RATE), "-i", "-",
                        "-c:a", "libopus", "-b:a", "128k", str(folder / "backing.ogg")], input=rest.T.astype(np.float32).tobytes(), check=True)
    (folder / "result.json").write_text(json.dumps({"tex": tex, "times": times, "notes": len(placed), "faint": share < 0.08}))
    tell(stage="Done", part=1.0)


if __name__ == "__main__":
    try:
        main(*sys.argv[1:6])
    except ValueError as e:
        tell(error=str(e))
    except Exception as e:  # noqa: BLE001
        print(repr(e), file=sys.stderr)
        tell(error="Something went wrong while writing the tab.")
