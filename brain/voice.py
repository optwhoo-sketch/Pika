"""Pika's voice: reads {"text", "speaker"} lines, writes a 4-byte length and a WAV.

A length of 0 means the phrase could not be spoken. Started by voice.mjs.
"""
import io
import json
import os
import struct
import sys
import wave

RATE = 24000
out = sys.stdout.buffer
sys.stdout = sys.stderr  # so that a library's messages don't end up in the sound

import torch  # noqa: E402
from silero import silero_tts  # noqa: E402

torch.set_num_threads(max(1, int(os.environ.get("PIKA_VOICE_THREADS", "4"))))
model, _ = silero_tts(language="ru", speaker=os.environ.get("PIKA_VOICE_MODEL", "v5_ru"))


def speak(text, speaker):
    sound = model.apply_tts(text=text, speaker=speaker, sample_rate=RATE)
    pcm = (sound.clamp(-1, 1) * 32767).to(torch.int16).numpy().tobytes()
    file = io.BytesIO()
    with wave.open(file, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(pcm)
    return file.getvalue()


for line in sys.stdin:
    try:
        sound = speak(**json.loads(line))
    except Exception as e:  # one bad phrase must not silence the next ones
        print(f"{type(e).__name__}: {e}", file=sys.stderr, flush=True)
        sound = b""
    out.write(struct.pack("<I", len(sound)) + sound)
    out.flush()
