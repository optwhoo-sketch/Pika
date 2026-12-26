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

export const prepared = text => parts(text).every(part => kept.has(keyOf(part)));

// Something to say that may still be growing. It remembers how far Pika has got,
// so an interrupted speech can go on from the same sentence.
export function speech(text = '', ended = true) {
  const feed = {
    list: [], sounds: [], at: 0, ended, wake: () => {},
    add(more) {
      feed.list.push(...parts(more));
      if (feed.at + 1 < feed.list.length) feed.sound(feed.at + 1); // ready before it is needed
      feed.wake();
    },
    end() { feed.ended = true; feed.wake(); },
    left: () => feed.at < feed.list.length || !feed.ended,
    said: () => feed.list.slice(0, feed.at + 1).join(' '),
    sound: i => feed.sounds[i] ??= sound(feed.list[i]).catch(() => null),
  };
  feed.add(text);
  return feed;
}

let current = null;
export const talking = () => Boolean(current);
// Falls silent at once and returns the unfinished speech, if there is any.
export function hush() {
  const left = current?.feed.left() ? current.feed : null;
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

// Resolves when everything is said. `started(sentence)` is called when each begins to sound.
export async function say(what, started = () => {}) {
  hush();
  const feed = typeof what === 'string' ? speech(what) : what, stop = new AbortController(), { signal } = stop;
  const mine = current = { feed, stop };
  await voiceMode();
  while (!signal.aborted && feed.left()) {
    const i = feed.at;
    if (i >= feed.list.length) { // Claude is still writing the next sentence
      await new Promise(resolve => { feed.wake = resolve; signal.addEventListener('abort', resolve, { once: true }); });
      continue;
    }
    const buffer = await feed.sound(i);
    if (signal.aborted) return;
    if (i + 1 < feed.list.length) feed.sound(i + 1);
    const begin = () => started(feed.list[i]);
    if (buffer) await play(buffer, signal, begin); else await plain(feed.list[i], signal, begin);
    if (signal.aborted) return; // `at` stays, so this sentence can be said again
    feed.at++;
  }
  if (current === mine) current = null;
}
