// Turns speech into text on this computer with whisper.cpp. Sound never leaves home.
import { spawn } from 'node:child_process';

// Whisper writes these when it hears noise instead of speech.
const PHANTOMS = /субтитр|продолжение следует|dimatorzok|спасибо за просмотр/i;

export function cleanSpeech(text) {
  const t = String(text ?? '').replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|♪/g, ' ').replace(/\s+/g, ' ').trim();
  const caption = t.length > 5 && t === t.toUpperCase(); // «МУЗЫКА» from a subtitle, not speech
  return caption || PHANTOMS.test(t) || !/\p{L}|\d/u.test(t) ? '' : t.slice(0, 1000);
}

// Whisper always works through 30 seconds of sound (1500 steps). Giving it only
// the length of the phrase plus a margin makes short phrases several times faster.
export function steps(wavBytes) {
  const seconds = (wavBytes - 44) / 32000;
  return Math.min(1500, Math.max(512, Math.ceil(seconds * 50) + 128));
}

export class Ears {
  constructor({ command = 'whisper-server', model, port = 8179, gpu = true, threads = 4 }) {
    Object.assign(this, { command, model, port, gpu, threads });
  }
  start() {
    const args = ['-m', this.model, '-l', 'ru', '-t', String(this.threads), '--host', '127.0.0.1', '--port', String(this.port)];
    if (!this.gpu) args.push('-ng');
    this.child = spawn(this.command, args, { stdio: 'ignore' });
    this.child.on('error', e => console.error('Слух не запустился:', e.message));
    this.child.on('exit', code => { if (!this.stopping) console.error('Слух остановился, код', code); });
  }
  async listen(wav) {
    const form = new FormData();
    form.set('file', new Blob([wav], { type: 'audio/wav' }), 'speech.wav');
    form.set('response_format', 'json');
    form.set('language', 'ru');
    form.set('audio_ctx', String(steps(wav.length)));
    const r = await fetch(`http://127.0.0.1:${this.port}/inference`, { method: 'POST', body: form, signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`whisper ${r.status}`);
    return cleanSpeech((await r.json()).text);
  }
  stop() { this.stopping = true; this.child?.kill(); }
}
