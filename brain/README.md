# Pika's brain

A small program for a Mac at home. The phone sends it what it heard, the Mac turns the sound into text, asks Claude, makes the voice for the answer, and the phone plays it.

- Claude is the ordinary Claude Code program, signed in on this Mac with its owner's own plan. There is no API key. It starts with no tools, no settings and no connectors, in an empty folder, because a child's words go straight into it.
- Speech becomes text on the Mac itself, with whisper.cpp. The sound does not leave home; the text goes to Claude.
- When Pika is asked to look, the phone sends one photo with the words, never video. It goes to Claude, and neither the Mac nor the phone keeps it.
- This is for one household. A Claude account is for adults (18+), so an adult plays along.

## Install once

Install [Node](https://nodejs.org) 18 or newer and Claude Code, and check that `claude auth status` shows a Claude plan, not an API key. If it is signed out: `claude auth login`.

Then whisper.cpp and its model:

- **Apple chip:** `brew install whisper-cpp`, and download [ggml-large-v3-turbo-q5_0.bin](https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin) into `~/.pika/models/`.
- **Intel:** Homebrew has no ready build, so [build whisper.cpp](https://github.com/ggml-org/whisper.cpp) in `~/.pika/whisper.cpp` (the program must end up in `build/bin/`), and download [ggml-small-q5_1.bin](https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin) into `~/.pika/models/`.

The voice is [Silero](https://github.com/snakers4/silero-models), made on the Mac too. Its models are for non-commercial use (CC BY-NC 4.0). It lives in its own Python folder:

```bash
python3 -m venv ~/.pika/voices/venv
~/.pika/voices/venv/bin/pip install torch 'numpy<2'
curl -o ~/.pika/voices/v5_6_ru.pt https://models.silero.ai/models/tts/ru/v5_6_ru.pt
```

Without it Pika speaks with the phone's own, more robotic voice. The speaker and the height of the voice are chosen on the page, under «Пульт».

## Run

```bash
npm start
```

It prints two addresses. Open the `http` one once in Safari on the phone: it gives the phone the certificate that lets a page from the Mac use the microphone, the camera and Bluetooth. After that open the `https` one in Bluefy. The phone and the Mac must be on the same Wi-Fi.

`PIKA_MODEL=opus npm start` picks another Claude model; `sonnet` is the default because it answers sooner.

## Test

```bash
npm test
```
