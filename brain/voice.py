"""Pika's voice: reads {"text", "speaker", "rate"} lines, writes a 4-byte length and a WAV.

A length of 0 means the phrase could not be spoken. Started by voice.mjs.
"""
import io
import json
import os
import struct
import sys
import wave

RATE = 48000
out = sys.stdout.buffer
sys.stdout = sys.stderr  # so that a library's messages don't end up in the sound

import torch  # noqa: E402

torch.set_num_threads(max(1, int(os.environ.get("PIKA_VOICE_THREADS", "4"))))
model = torch.package.PackageImporter(os.environ["PIKA_VOICE_MODEL"]).load_pickle("tts_models", "model")


def speak(text, speaker, rate):
    # The text has no markup of its own: voice.mjs leaves only letters and punctuation.
    ssml = f'<speak><prosody rate="{int(rate)}%">{text}</prosody></speak>'
    sound = model.apply_tts(ssml_text=ssml, speaker=speaker, sample_rate=RATE)
    pcm = (sound.clamp(-1, 1) * 32767).to(torch.int16).numpy().tobytes()
    file = io.BytesIO()
    with wave.open(file, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(pcm)
    return file.getvalue()


# The first phrases are slow, so say them to nobody.
for _ in range(2):
    speak("Привет! Я проснулся, давай играть?", "baya", 80)

for line in sys.stdin:
    try:
        sound = speak(**json.loads(line))
    except Exception as e:  # one bad phrase must not silence the next ones
        print(f"{type(e).__name__}: {e}", file=sys.stderr, flush=True)
        sound = b""
    out.write(struct.pack("<I", len(sound)) + sound)
    out.flush()
