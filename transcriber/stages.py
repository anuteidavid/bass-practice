"""The slow stages: isolate the bass, track the beat, score every possible note."""
import subprocess
from pathlib import Path

import numpy as np

RATE = 44100
NOTE_RATE = 22050
FRAME = 256 / NOTE_RATE  # seconds per note frame
HERE = Path(__file__).parent


def load(path, rate=RATE, channels=2):
    """Decode any audio file with ffmpeg into (channels, samples)."""
    run = subprocess.run(
        ["ffmpeg", "-v", "error", "-nostdin", "-protocol_whitelist", "file,pipe", "-i", f"file:{path}", "-map", "0:a:0", "-f", "f32le", "-ac", str(channels), "-ar", str(rate), "-"],
        capture_output=True)
    if run.returncode or not run.stdout:
        raise ValueError("This recording can't be read.")
    return np.frombuffer(run.stdout, np.float32).reshape(-1, channels).T.copy()


def isolate_bass(mix, progress=lambda f: None):
    """Demucs, one short window at a time to keep memory low."""
    import torch
    from demucs.pretrained import get_model
    model = get_model("htdemucs").models[0].eval()
    size = int(model.segment * RATE)
    step = int(size * 0.85)
    x = torch.from_numpy(mix)
    mean, std = x.mean(), x.std() + 1e-8
    x = (x - mean) / std
    n = x.shape[1]
    fade = torch.ones(size)
    edge = size - step
    fade[:edge] = torch.linspace(1e-3, 1, edge)
    fade[-edge:] = torch.linspace(1, 1e-3, edge)
    out, weight = torch.zeros(2, n), torch.zeros(n)
    which = model.sources.index("bass")
    starts = list(range(0, max(1, n - edge), step))
    with torch.inference_mode():
        for k, s in enumerate(starts):
            part = x[:, s:s + size]
            length = part.shape[1]
            part = torch.nn.functional.pad(part, (0, size - length))
            bass = model(part[None])[0, which]
            out[:, s:s + length] += (bass * fade)[:, :length]
            weight[s:s + length] += fade[:length]
            progress((k + 1) / len(starts))
    return (out / weight * std).numpy()


def track_beats(mix):
    """Beat and downbeat times in seconds."""
    from beat_this.inference import Audio2Beats
    beats, downbeats = Audio2Beats(checkpoint_path="final0", device="cpu", dbn=False)(mix.mean(0), RATE)
    return np.asarray(beats, float), np.asarray(downbeats, float)


def note_scores(mono):
    """Basic Pitch: (frames, 88) likelihoods that a note sounds, and that one starts."""
    import onnxruntime
    session = onnxruntime.InferenceSession(str(HERE / "nmp.onnx"), providers=["CPUExecutionProvider"])
    window, overlap = 43844, 30 * 256
    hop = window - overlap
    x = np.concatenate([np.zeros(overlap // 2, np.float32), mono.astype(np.float32)])
    frames = int(len(mono) / 256)
    notes, onsets = np.zeros((frames, 88), np.float32), np.zeros((frames, 88), np.float32)
    for s in range(0, len(x), hop):
        part = x[s:s + window]
        part = np.pad(part, (0, window - len(part)))[None, :, None]
        out = {o.name: v for o, v in zip(session.get_outputs(), session.run(None, {session.get_inputs()[0].name: part}))}
        a, b = out["StatefulPartitionedCall:1"][0], out["StatefulPartitionedCall:2"][0]
        # A window isn't a whole number of frames, so place each by its true time or they drift.
        at = np.round((s - overlap // 2) / 256 + np.arange(15, len(a) - 15)).astype(int)
        ok = (at >= 0) & (at < frames)
        notes[at[ok]], onsets[at[ok]] = a[15:-15][ok], b[15:-15][ok]
    return notes, onsets
