#!/usr/bin/env python3
"""VoiceLink STT worker. stdin: 4-byte LE header length + JSON header + raw s16le 16 kHz mono.
stdout: one JSON line per job. Model via STT_MODEL (tiny/base/small), threads via STT_THREADS."""
import json, os, struct, sys
import numpy as np

def out(o):
    sys.stdout.write(json.dumps(o, ensure_ascii=False) + "\n"); sys.stdout.flush()

try:
    from faster_whisper import WhisperModel
    model = WhisperModel(os.environ.get("STT_MODEL", "base"), device="cpu", compute_type="int8",
                         cpu_threads=int(os.environ.get("STT_THREADS", "2")))
except Exception as e:  # noqa: BLE001
    out({"ready": False, "error": str(e)[:300]}); sys.exit(0)
out({"ready": True})

rd = sys.stdin.buffer
while True:
    h = rd.read(4)
    if len(h) < 4: break
    meta = json.loads(rd.read(struct.unpack("<I", h)[0]))
    pcm = rd.read(meta["bytes"])
    try:
        audio = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0
        lang = meta.get("lang") or None
        segs, info = model.transcribe(audio, language=lang, beam_size=1, vad_filter=True,
                                      condition_on_previous_text=False, initial_prompt=meta.get("prompt"))
        text = " ".join(s.text.strip() for s in segs if s.no_speech_prob < 0.6).strip()
        out({"id": meta["id"], "text": text, "lang": info.language})
    except Exception as e:  # noqa: BLE001
        out({"id": meta["id"], "error": str(e)[:200]})
