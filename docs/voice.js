// Pika's voice: the Mac makes the sound, the phone plays it a little higher.
import { audio, voiceMode } from './hearing.js';

const remembered = key => { try { return localStorage.getItem(key); } catch { return null; } };
export const voice = { speaker: remembered('speaker') ?? 'baya', height: Number(remembered('height')) || 1.3, tempo: Number(remembered('pace')) || 1 };
export function chooseVoice(change) {
  Object.assign(voice, change);
  try { for (const key in change) localStorage.setItem(key === 'tempo' ? 'pace' : key, change[key]); } catch {}
}

// Sentences are made one by one, so the first is heard while the next is prepared.
export function parts(text) {
  const all = [];
  for (const s of text.match(/[^.!?…]+[.!?…]*\s*/g) ?? [text]) {
    if (all.length && all.at(-1).trim().length < 25) all[all.length - 1] += s; else all.push(s);
  }
  return all.map(s => s.trim()).filter(s => /[а-яё\d]/i.test(s));
}

// Playing the sound higher also makes it faster, so the Mac speaks that much slower.
export const rate = ({ height, tempo }) => Math.round(Math.max(50, tempo / height * 100));

const kept = new Map();
const keyOf = text => [voice.speaker, rate(voice), text].join();
async function sound(text) {
  const key = keyOf(text);
  if (kept.has(key)) return kept.get(key);
  const r = await fetch('api/voice', { method: 'POST', body: JSON.stringify({ text, speaker: voice.speaker, rate: rate(voice) }), signal: AbortSignal.timeout?.(20_000) });
  if (!r.ok) throw new Error(r.status);
  return audio().decodeAudioData(await r.arrayBuffer());
}
// Prepares a phrase in advance, so that it starts at once.
export async function keep(text) {
  for (const part of parts(text)) {
    const key = keyOf(part), made = await sound(part).catch(() => null);
    if (made) kept.set(key, made);
  }
}

let current = null;
export const talking = () => Boolean(current);
// Falls silent at once and returns what was left to say.
export function hush() {
  const left = current?.left() ?? '';
  current?.stop.abort();
  current = null;
  speechSynthesis.cancel();
  return left;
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
  const list = parts(text), stop = new AbortController(), { signal } = stop;
  let i = 0;
  const mine = current = { stop, left: () => list.slice(i).join(' ') };
  await voiceMode();
  const get = i => i < list.length ? sound(list[i]).catch(() => null) : null;
  let next = get(0);
  for (; i < list.length && !signal.aborted; i++) {
    const buffer = await next;
    if (signal.aborted) return;
    next = get(i + 1);
    if (buffer) await play(buffer, signal, started); else await plain(list[i], signal, started);
    if (signal.aborted) return; // so that `left` still begins with this sentence
  }
  if (current === mine) current = null;
}
