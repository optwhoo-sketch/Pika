# Pika's brain

A small program for a Mac at home. The phone sends it what it heard, the Mac turns the sound into text, asks Claude, and the phone says the answer aloud.

- Claude is the ordinary Claude Code program, signed in on this Mac with its owner's own plan. There is no API key. It starts with no tools, no settings and no connectors, in an empty folder, because a child's words go straight into it.
- Speech becomes text on the Mac itself, with whisper.cpp. The sound does not leave home; the text goes to Claude.
- This is for one household. A Claude account is for adults (18+), so an adult plays along.

## Install once

```bash
brew install node whisper-cpp
mkdir -p ~/.pika
curl -L -o ~/.pika/whisper.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin
claude auth status   # must show a Claude plan, not an API key
```

## Run

```bash
npm start
```

It prints two addresses. Open the `http` one once in Safari on the phone: it gives the phone the certificate that lets a page from the Mac use the microphone and Bluetooth. After that open the `https` one in Bluefy. The phone and the Mac must be on the same Wi-Fi.

`PIKA_MODEL=opus npm start` picks another Claude model; `sonnet` is the default because it answers sooner.

## Test

```bash
npm test
```
