// Turns text into Pika's voice on this computer, with the Silero model in voice.py.
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'voice.py');
export const SPEAKERS = ['baya', 'kseniya', 'xenia', 'eugene', 'aidar'];
const DIGITS = ['ноль', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];

// The model knows only Russian letters and simple punctuation; "+" marks the stress.
export function speakable(text) {
  const t = String(text ?? '')
    .replace(/\+/g, ' ').replace(/\d/g, d => ` ${DIGITS[d]} `)
    .replace(/…/g, '...').replace(/\s*[—–]\s*/g, ' - ')
    .replace(/[^а-яё\s.,!?:;-]/gi, ' ')
    .replace(/(?<![а-яё])(п)(ик(?:а|и|е|у|ой))(?![а-яё])/gi, '$1+$2')
    .replace(/\s+([.,!?:;])/g, '$1').replace(/\s+/g, ' ').trim();
  return /[а-яё]/i.test(t) ? t.slice(0, 600) : '';
}

export class Voice {
  waiting = [];
  constructor({ command, args = [SCRIPT], env = {}, timeout = 30_000 }) {
    Object.assign(this, { command, args, env, timeout });
  }
  start() {
    const child = this.child = spawn(this.command, this.args, { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, ...this.env } });
    let data = Buffer.alloc(0);
    child.stdout.on('data', part => {
      data = Buffer.concat([data, part]);
      while (data.length >= 4 && data.length >= 4 + data.readUInt32LE(0)) {
        const end = 4 + data.readUInt32LE(0);
        const sound = data.subarray(4, end);
        data = data.subarray(end);
        const next = this.waiting.shift();
        if (sound.length) next?.resolve(sound); else next?.reject(new Error('голос не справился с фразой'));
      }
    });
    const lost = why => {
      if (this.child !== child) return;
      this.child = null;
      for (const w of this.waiting.splice(0)) w.reject(new Error(`голос остановился: ${why}`));
    };
    child.stdin.on('error', () => {});
    child.on('error', e => lost(e.message));
    child.on('exit', code => lost(`код ${code}`));
  }
  // `rate` is the speed in percent; the pitch stays the same.
  say(text, speaker, rate) {
    const words = speakable(text);
    if (!words) return Promise.reject(new Error('нечего сказать'));
    if (!this.child) this.start();
    const child = this.child;
    return new Promise((resolve, reject) => {
      // The answers come in order, so after a hang the only safe way is a fresh start.
      const limit = setTimeout(() => child.kill(), this.timeout);
      const done = f => value => { clearTimeout(limit); f(value); };
      this.waiting.push({ resolve: done(resolve), reject: done(reject) });
      child.stdin.write(JSON.stringify({ text: words, speaker: SPEAKERS.includes(speaker) ? speaker : SPEAKERS[0], rate: Math.round(Math.min(150, Math.max(50, Number(rate) || 100))) }) + '\n');
    });
  }
  stop() { const child = this.child; this.child = null; child?.kill(); }
}
