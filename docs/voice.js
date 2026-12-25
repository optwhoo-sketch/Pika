// Pika's voice: the Mac makes the sound, the phone plays it a little higher.
import { audio, voiceMode } from './hearing.js';

const remembered = key => { try { return localStorage.getItem(key); } catch { return null; } };
export const voice = { speaker: remembered('speaker') ?? 'baya', height: Number(remembered('height')) || 1.12 };
export function chooseVoice(change) {
  Object.assign(voice, change);
  try { for (const key in change) localStorage.setItem(key, change[key]); } catch {}
}

// Sentences are made one by one, so the first is heard while the next is prepared.
export function parts(text) {
  const all = [];
  for (const s of text.match(/[^.!?…]+[.!?…]*\s*/g) ?? [text]) {
    if (all.length && all.at(-1).trim().length < 25) all[all.length - 1] += s; else all.push(s);
  }
  return all.map(s => s.trim()).filter(s => /[а-яё\d]/i.test(s));
}

const kept = new Map();
async function sound(text) {
  const key = voice.speaker + text;
  if (kept.has(key)) return kept.get(key);
  const r = await fetch('api/voice', { method: 'POST', body: JSON.stringify({ text, speaker: voice.speaker }), signal: AbortSignal.timeout?.(20_000) });
  if (!r.ok) throw new Error(r.status);
  return audio().decodeAudioData(await r.arrayBuffer());
}
// Prepares a phrase in advance, so that it starts at once.
export async function keep(text) {
  const { speaker } = voice;
  for (const part of parts(text)) {
    const made = await sound(part).catch(() => null);
    if (made) kept.set(speaker + part, made);
  }
}

let current = null;
export function hush() {
  current?.abort();
  current = null;
  speechSynthesis.cancel();
}

function play(buffer, signal, started) {
  return new Promise(resolve => {
    const source = audio().createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = voice.height;
    source.connect(audio().destination);
    // iOS can pause the sound for a call; the talk must not wait forever.
    const limit = setTimeout(finish, buffer.duration / voice.height * 1000 + 1500);
    function finish() { clearTimeout(limit); source.disconnect(); resolve(); }
    source.onended = finish;
    signal.addEventListener('abort', () => { try { source.stop(); } catch {} finish(); }, { once: true });
    source.start();
    started();
  });
}

// The phone's own voice, only for when the Mac can't make a sound.
function plain(text, signal, started) {
  return new Promise(resolve => {
    const words = new SpeechSynthesisUtterance(text);
    words.lang = 'ru-RU';
    const limit = setTimeout(finish, 3000 + text.length * 130);
    function finish() { clearTimeout(limit); resolve(); }
    words.onend = words.onerror = finish;
    signal.addEventListener('abort', finish, { once: true });
    speechSynthesis.speak(words);
    started();
  });
}

// Resolves when everything is said. `started` is called when the sound begins.
export async function say(text, started = () => {}) {
  hush();
  const { signal } = current = new AbortController();
  await voiceMode();
  const list = parts(text);
  const get = i => i < list.length ? sound(list[i]).catch(() => null) : null;
  let next = get(0);
  for (let i = 0; i < list.length && !signal.aborted; i++) {
    const buffer = await next;
    if (signal.aborted) return;
    next = get(i + 1);
    if (buffer) await play(buffer, signal, started); else await plain(list[i], signal, started);
  }
}
