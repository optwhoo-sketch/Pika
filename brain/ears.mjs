// Turns speech into text on this computer with whisper.cpp. Sound never leaves home.
import { spawn } from 'node:child_process';

// Whisper writes these when it hears noise instead of speech.
const PHANTOMS = /субтитр|продолжение следует|dimatorzok|спасибо за просмотр/i;

export function cleanSpeech(text) {
  const t = String(text ?? '').replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  return PHANTOMS.test(t) || !/\p{L}|\d/u.test(t) ? '' : t.slice(0, 1000);
}

export class Ears {
  constructor({ command = 'whisper-server', model, port = 8179 }) {
    Object.assign(this, { command, model, port });
  }
  start() {
    this.child = spawn(this.command, ['-m', this.model, '-l', 'ru', '--host', '127.0.0.1', '--port', String(this.port)], { stdio: 'ignore' });
    this.child.on('error', e => console.error('Слух не запустился:', e.message));
    this.child.on('exit', code => { if (!this.stopping) console.error('Слух остановился, код', code); });
  }
  async listen(wav) {
    const form = new FormData();
    form.set('file', new Blob([wav], { type: 'audio/wav' }), 'speech.wav');
    form.set('response_format', 'json');
    form.set('language', 'ru');
    const r = await fetch(`http://127.0.0.1:${this.port}/inference`, { method: 'POST', body: form, signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`whisper ${r.status}`);
    return cleanSpeech((await r.json()).text);
  }
  stop() { this.stopping = true; this.child?.kill(); }
}
