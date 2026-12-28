// Listens until the speaker stops, and returns the words as a 16 kHz WAV file.
const RATE = 16000;
const PAUSE = 0.3, END_SILENCE = 0.8, LONGEST = 20, SHORTEST = 0.3; // seconds

export function wav(samples) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const word = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  word(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); word(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  word(36, 'data'); view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32767, true));
  return new Blob([view], { type: 'audio/wav' });
}

export function resample(chunks, from) {
  const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  const step = from / RATE;
  return Float32Array.from({ length: Math.floor(all.length / step) }, (_, i) => {
    const a = Math.floor(i * step), b = Math.max(a + 1, Math.floor((i + 1) * step));
    let sum = 0;
    for (let k = a; k < b; k++) sum += all[k];
    return sum / (b - a);
  });
}

// Decides from loudness alone when speech starts and ends. `noisy` means Pika itself
// is talking or driving: then a voice must rise well above that noise to count.
export function detector() {
  let floor = 0.006, noise = 0, settle = 0, wasNoisy = false, voice = 0, silence = 0, total = 0, started = false, paused = false;
  const decide = (level, seconds, noisy = false) => {
    if (noisy && !wasNoisy) { noise = 0; settle = 0.4; kind = null; }
    wasNoisy = noisy;
    if (settle > 0 && !started) {
      // Learn how loud Pika is before judging anyone else.
      settle -= seconds;
      noise = Math.max(noise, level);
      voice = 0;
      return 'waiting';
    }
    const loud = level > (noisy ? Math.max(0.03, noise * 1.8) : Math.max(0.012, floor * 3));
    if (!started) {
      if (!loud && noisy) noise = Math.max(level, noise * 0.99);
      if (!loud && !noisy) floor = floor * 0.9 + level * 0.1;
      voice = loud ? voice + seconds : Math.max(0, voice - seconds);
      if (voice < (noisy ? 0.22 : 0.12)) return 'waiting';
      started = true; paused = false; silence = total = 0;
      return 'start';
    }
    total += seconds;
    if (loud) voice += seconds;
    silence = loud ? 0 : silence + seconds;
    if (silence < END_SILENCE && total < (noisy ? LONGEST / 2 : LONGEST)) {
      // Perhaps they have finished: a head start for whoever turns speech into text.
      if (!paused && silence >= PAUSE && voice >= SHORTEST) { paused = true; return 'pause'; }
      if (paused && loud) { paused = false; return 'resume'; }
      return 'speech';
    }
    const long = voice >= SHORTEST;
    started = false; voice = 0;
    return long ? 'done' : 'nothing';
  };
  // The noise is about to change, for example the wheels turn the other way. A `kind` of noise
  // is learned only once: while learning, a friend's "stop" would be missed.
  const known = new Map();
  let kind = null;
  decide.disturb = next => {
    if (kind) known.set(kind, noise);
    kind = next ?? null;
    if (known.has(kind)) { noise = known.get(kind); return; }
    settle = 0.3; noise = 0;
  };
  decide.levels = () => ({ floor, noise });
  return decide;
}

let context, open = null;
export const audio = () => context ??= new (window.AudioContext || window.webkitAudioContext)();
export const wakeAudio = () => audio().resume();

// iOS treats web sound as background sound, which silent mode mutes. As 'playback'
// it is heard anyway, but the microphone needs its own mode, where it is heard too.
const session = type => { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch {} };
export async function voiceMode() {
  if (!open) session('playback');
  // Waking can hang after a phone call; then the phrase is late, not lost.
  await Promise.race([wakeAudio(), new Promise(r => setTimeout(r, 1000))]);
}

function openMicrophone() {
  session('play-and-record');
  // Echo cancellation takes Pika's own voice out of what it hears.
  return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false } });
}

// Listens until closed. `noisy()` tells whether Pika itself is making noise,
// `start()` is called when someone begins to speak, `phrase(wav)` when they finish,
// `nothing()` when it was only a click. `pause(wav)` comes earlier than `phrase`, with
// the same words, and `resume()` takes it back if they go on.
export async function openEars({ noisy, start, pause, resume, phrase, nothing }) {
  closeEars();
  const mine = open = {};
  let stream;
  try { stream = await openMicrophone(); } catch (e) { if (open === mine) open = null; throw e; }
  await wakeAudio();
  if (open !== mine) { stream.getTracks().forEach(t => t.stop()); return; }
  const source = context.createMediaStreamSource(stream);
  const tap = context.createScriptProcessor(2048, 1, 1);
  const decide = detector();
  let chunks = [], level = 0;
  mine.busy = false;
  mine.disturb = decide.disturb;
  mine.levels = () => ({ ...decide.levels(), level });
  mine.close = () => {
    tap.onaudioprocess = null;
    source.disconnect(); tap.disconnect();
    stream.getTracks().forEach(t => t.stop());
  };
  tap.onaudioprocess = e => {
    const sound = e.inputBuffer.getChannelData(0).slice();
    const now = Math.hypot(...sound) / Math.sqrt(sound.length);
    const state = decide(now, sound.length / context.sampleRate, noisy());
    chunks.push(sound);
    // Before speech, keep only the last moment, so the first sound isn't cut.
    if (state === 'waiting') { if (chunks.length > 14) chunks.shift(); return; }
    if (state === 'start') { mine.busy = true; level = now; start(); }
    level = Math.max(level, now);
    if (state === 'pause') pause(wav(resample(chunks, context.sampleRate)));
    if (state === 'resume') resume();
    if (state === 'done' || state === 'nothing') {
      const said = chunks;
      chunks = [];
      mine.busy = false;
      if (state === 'done') phrase(wav(resample(said, context.sampleRate))); else nothing();
    }
  };
  source.connect(tap);
  tap.connect(context.destination);
}
export function closeEars() { open?.close?.(); open = null; }
export const ears = () => open;
export const SILENCE = END_SILENCE;
