#!/usr/bin/env python3
"""Helper for Claude's hourly consult-notes check (Sovereign Renovations portal).

  python3 consult-notes.py fetch        -> downloads every finished recording that has no notes yet (consult visits
                                           and site surveys), turns it into text, and writes one folder per visit:
                                           /tmp/consult-notes/<lead>-<consult|survey>/ (transcript.txt, visit.json, questions.js)
  python3 consult-notes.py post FOLDER  -> saves FOLDER/notes.json (the notes Claude wrote) to that visit

The private key comes from the CONSULT_NOTES_KEY environment variable; it is never stored in this file.
SITE can point somewhere else for testing (default https://sovereign-renovations.com)."""
import json, os, subprocess, sys, time, urllib.request

SITE = os.environ.get("SITE", "https://sovereign-renovations.com").rstrip("/")
KEY = os.environ.get("CONSULT_NOTES_KEY", "")
OUT = "/tmp/consult-notes"

def call(path, method="GET", body=None, raw=False):
    req = urllib.request.Request(SITE + "/api/portal/claude-consult/" + path, method=method,
                                 data=None if body is None else json.dumps(body).encode(),
                                 headers={"X-Claude-Key": KEY, "Content-Type": "application/json", "User-Agent": "consult-notes"})
    with urllib.request.urlopen(req, timeout=120) as r:
        data = r.read()
    return data if raw else json.loads(data)

def to_text(path, model):
    raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", path, "-f", "f32le", "-ac", "1", "-ar", "16000", "-"],
                         capture_output=True, check=True).stdout
    import numpy as np
    segs, _ = model.transcribe(np.frombuffer(raw, np.float32), beam_size=1, vad_filter=True)
    lines = []
    for s in segs:
        m, sec = divmod(int(s.start), 60)
        lines.append(f"[{m}:{sec:02d}] {s.text.strip()}")
    return "\n".join(lines)

def fetch():
    pending = call("pending")["pending"]
    if not pending:
        print("No new recordings."); return
    from faster_whisper import WhisperModel
    model = WhisperModel("small.en", device="cpu", compute_type="int8")
    qs = urllib.request.urlopen(urllib.request.Request(SITE + "/portal/consult.js", headers={"User-Agent": "consult-notes"}), timeout=60).read()
    for p in pending:
        kind = p.get("kind") or "consult"
        d = os.path.join(OUT, f"{p['lead']}-{kind}"); os.makedirs(d, exist_ok=True)
        open(os.path.join(d, "questions.js"), "wb").write(qs)
        done = set((p.get("notes") or {}).get("from") or [])
        texts, used = [], []
        for r in p["recordings"]:
            if r["rid"] in done: continue
            path = os.path.join(d, r["rid"] + ".audio")
            with open(path, "wb") as f:
                for n in range(r["parts"]):
                    f.write(call(f"audio/{p['lead']}/{r['rid']}/{n}", raw=True))
            t0 = time.time(); text = to_text(path, model)
            print(f"{p['name']} ({'site survey' if kind == 'survey' else 'consult'}): {r['name']} ({r['seconds']//60:.0f} min) transcribed in {time.time()-t0:.0f}s")
            texts.append(f"=== {r['name']} ===\n{text}"); used.append(r["rid"])
        open(os.path.join(d, "transcript.txt"), "w").write("\n\n".join(texts))
        json.dump({**p, "newRecordings": used}, open(os.path.join(d, "visit.json"), "w"), indent=1)
        print("  ->", d)

def post(folder):
    visit = json.load(open(os.path.join(folder, "visit.json")))
    notes = json.load(open(os.path.join(folder, "notes.json")))
    path = "notes/" + visit["lead"] + ("/survey" if visit.get("kind") == "survey" else "")
    print(json.dumps(call(path, "PUT", notes)))

if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "fetch": fetch()
    elif len(sys.argv) > 2 and sys.argv[1] == "post": post(sys.argv[2])
    else: print(__doc__)
