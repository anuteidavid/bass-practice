"""Serves the app and writes tabs. Listens on this computer only."""
import array
import hashlib
import json
import math
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import wave
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 5173
HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
LIMIT = 400 * 1024 * 1024
HOSTS = {f"localhost:{PORT}", f"127.0.0.1:{PORT}"}
jobs, turn = {}, threading.Lock()


def work(job):
    with turn:  # one at a time: each needs over a gigabyte of memory
        if job["stopped"]:
            return
        job["process"] = p = subprocess.Popen(
            [sys.executable, str(HERE / "worker.py"), str(job["folder"] / "source"), str(job["folder"]), job["title"], job["artist"], "yes" if job["keep"] else "no"],
            stdout=subprocess.PIPE, text=True, cwd=HERE)
        for line in p.stdout:
            try:
                job["state"].update(json.loads(line))
            except ValueError:
                pass
        p.wait()
    if job["stopped"]:
        return
    if not (job["folder"] / "result.json").exists():
        job["state"].setdefault("error", "The computer ran out of memory or the job was stopped.")
    (job["folder"] / "source").unlink(missing_ok=True)


def hear(job, seconds):
    """Record what the computer is playing, from the first sound to the end of the song."""
    state, rate = job["state"], 44100
    try:
        p = job["process"] = subprocess.Popen(
            ["parec", "--device=@DEFAULT_MONITOR@", "--format=s16le", f"--rate={rate}", "--channels=2", "--latency-msec=100", "--client-name=Bass practice"],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    except FileNotFoundError:
        state["error"] = "This computer has no PulseAudio or PipeWire recorder (parec), so the app can't hear what it plays."
        return
    begun, length, quiet = time.time(), 0.0, 0.0
    size = rate // 10 * 4
    with wave.open(str(job["folder"] / "source"), "wb") as out:
        out.setnchannels(2)
        out.setsampwidth(2)
        out.setframerate(rate)
        while not job["stopped"] and not job["finish"]:
            block = p.stdout.read(size)
            if len(block) < size:
                break
            a = array.array("h", block)[::8]
            level = math.sqrt(sum(v * v for v in a) / len(a)) / 32768
            loud = level > 0.0015
            if not length and not loud:
                if time.time() - begun > 300:
                    state["error"] = "Nothing was played for five minutes, so the app stopped listening."
                    break
                continue
            out.writeframes(block)
            length += 0.1
            quiet = 0.0 if loud else quiet + 0.1
            state.update(stage="Hearing", heard=round(length, 1))
            if seconds and length >= seconds + 1:
                break
            near_end = not seconds or length > seconds * 0.9
            if quiet >= (3 if near_end else 10):
                if length - quiet >= 20:
                    break
                state["error"] = "The sound stopped too early to write a tab. Play at least 20 seconds."
                break
            if length > 15 * 60:
                break
    p.kill()
    p.wait()
    job["process"] = None
    if job["stopped"] or state.get("error"):
        (job["folder"] / "source").unlink(missing_ok=True)
        return
    if length < 20:
        state["error"] = "That was too short to write a tab. Play at least 20 seconds."
        return
    state.update(stage="Waiting for another song to finish" if turn.locked() else "Starting", part=0.0, heard=None)
    work(job)


SOUND = {".mp3", ".flac", ".m4a", ".ogg", ".opus", ".wav", ".aac"}
found = {}


def music():
    """Audio files in the Music and Downloads folders."""
    places = []
    for kind in ("MUSIC", "DOWNLOAD"):
        try:
            place = Path(subprocess.run(["xdg-user-dir", kind], capture_output=True, text=True).stdout.strip())
        except OSError:
            place = Path.home() / {"MUSIC": "Music", "DOWNLOAD": "Downloads"}[kind]
        if place.is_dir() and place != Path.home() and place not in places:
            places.append(place)
    for place in places:
        for folder, inside, files in place.walk():
            inside[:] = [d for d in inside if not d.startswith(".") and d != "node_modules"]
            for name in files:
                f = folder / name
                if f.suffix.lower() in SOUND and not f.is_symlink() and f.stat().st_size > 500_000:
                    yield place, f


def search_files(text):
    words = re.findall(r"\w+", text.lower())
    out = []
    for place, f in music() if words else ():
        where = str(f.relative_to(place)).lower()
        if all(w in where for w in words):
            key = hashlib.sha256(str(f).encode()).hexdigest()[:32]
            found[key] = f
            out.append({"id": key, "name": f.name, "folder": f.parent.name})
            if len(out) == 12:
                break
    return out


def drop(key):
    job = jobs.pop(key, None)
    if job:
        job["stopped"] = True
        if job.get("process") and job["process"].poll() is None:
            job["process"].kill()
            job["process"].wait()
        shutil.rmtree(job["folder"], ignore_errors=True)


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript", ".js": "text/javascript"}

    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(ROOT), **k)

    def log_message(self, *a):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def answer(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def allowed(self):
        """Only this app's own page may talk to the server, not other websites."""
        origin = self.headers.get("Origin")
        if self.headers.get("Host") in HOSTS and (origin is None or urlsplit(origin).netloc in HOSTS):
            return True
        self.close_connection = True
        self.answer(403, {"error": "Not allowed"})
        return False

    def send_file(self, file):
        self.send_response(200)
        self.send_header("Content-Type", self.guess_type(str(file)))
        self.send_header("Content-Length", str(file.stat().st_size))
        self.end_headers()
        with file.open("rb") as f:
            shutil.copyfileobj(f, self.wfile)

    def job(self):
        m = re.fullmatch(r"/api/jobs/([0-9a-f]{32})(/backing)?", urlsplit(self.path).path)
        return (m[1], bool(m[2])) if m and m[1] in jobs else (None, False)

    def do_GET(self):
        if not self.allowed():
            return
        path = urlsplit(self.path).path
        if path == "/api/status":
            return self.answer(200, {"ready": True})
        if path == "/api/files":
            return self.answer(200, search_files(parse_qs(urlsplit(self.path).query).get("q", [""])[0]))
        if m := re.fullmatch(r"/api/files/([0-9a-f]{32})", path):
            file = found.get(m[1])
            return self.send_file(file) if file and file.is_file() else self.answer(404, {"error": "That file has moved."})
        if path.startswith("/api/"):
            key, backing = self.job()
            if not key:
                return self.answer(404, {"error": "That job is gone."})
            job = jobs[key]
            if backing:
                file = job["folder"] / "backing.ogg"
                if not file.exists():
                    return self.answer(404, {"error": "Not ready"})
                return self.send_file(file)
            state = dict(job["state"])
            if state.get("part") == 1.0:
                state["result"] = json.loads((job["folder"] / "result.json").read_text())
            return self.answer(200, state)
        if any(p.startswith(".") for p in path.split("/")) or path.startswith("/transcriber"):
            return self.answer(404, {"error": "Not found"})
        return super().do_GET()

    def do_HEAD(self):
        if self.allowed():
            super().do_HEAD()

    def do_POST(self):
        if not self.allowed():
            return
        url = urlsplit(self.path)
        size = int(self.headers.get("Content-Length") or 0)
        if m := re.fullmatch(r"/api/jobs/([0-9a-f]{32})/finish", url.path):
            if m[1] in jobs:
                jobs[m[1]]["finish"] = True
            return self.answer(200, {})
        if url.path == "/api/listen":
            q = parse_qs(url.query)
            key, job = self.new_job(q)
            job["keep"] = False  # what was playing is only listened to, never kept
            job["state"]["stage"] = "Listening"
            try:
                seconds = max(0.0, min(900.0, float(q.get("seconds", ["0"])[0])))
            except ValueError:
                seconds = 0.0
            threading.Thread(target=hear, args=(job, seconds), daemon=True).start()
            return self.answer(200, {"id": key})
        if url.path != "/api/jobs" or not 0 < size <= LIMIT:
            self.close_connection = True
            return self.answer(400, {"error": "This file is too large." if size > LIMIT else "Nothing was sent."})
        key, job = self.new_job(parse_qs(url.query))
        with (job["folder"] / "source").open("wb") as f:
            while size:
                part = self.rfile.read(min(size, 1 << 20))
                if not part:
                    break
                f.write(part)
                size -= len(part)
        threading.Thread(target=work, args=(job,), daemon=True).start()
        return self.answer(200, {"id": key})

    def new_job(self, q):
        key = uuid.uuid4().hex
        jobs[key] = job = {"folder": Path(tempfile.mkdtemp(prefix="bass-practice-")), "keep": True, "finish": False, "title": q.get("title", ["Untitled"])[0][:200].lstrip("-"), "artist": q.get("artist", [""])[0][:200],
                           "stopped": False, "state": {"stage": "Waiting for another song to finish" if turn.locked() else "Starting", "part": 0.0}}
        return key, job

    def do_DELETE(self):
        if not self.allowed():
            return
        key, _ = self.job()
        if key:
            drop(key)
        self.answer(200, {})


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Bass practice is running at http://localhost:{PORT}  (Ctrl+C to stop)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        for k in list(jobs):
            drop(k)
