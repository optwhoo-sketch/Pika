// Listens until the speaker stops, and returns the words as a 16 kHz WAV file.
const RATE = 16000;
const START_WAIT = 12, END_SILENCE = 1.1, LONGEST = 20, SHORTEST = 0.35; // seconds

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

// Decides from loudness alone when speech starts and ends.
export function detector() {
  let floor = 0.006, voice = 0, silence = 0, waited = 0, total = 0, started = false;
  return (level, seconds) => {
    const loud = level > Math.max(0.012, floor * 3);
    if (!started) {
      if (!loud) floor = floor * 0.9 + level * 0.1;
      voice = loud ? voice + seconds : 0;
      waited += seconds;
      if (voice >= 0.12) started = true;
      return started ? 'speech' : waited > START_WAIT ? 'nothing' : 'waiting';
    }
    total += seconds;
    if (loud) voice += seconds;
    silence = loud ? 0 : silence + seconds;
    if (silence < END_SILENCE && total < LONGEST) return 'speech';
    return voice >= SHORTEST ? 'done' : 'nothing';
  };
}

let context;
export const audio = () => context ??= new (window.AudioContext || window.webkitAudioContext)();
export const wakeAudio = () => audio().resume();

// iOS treats web sound as background sound, which silent mode mutes. As 'playback'
// it is heard anyway, but the microphone needs its own mode.
const session = type => { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch {} };
export async function voiceMode() {
  session('playback');
  // Waking can hang after a phone call; then the phrase is late, not lost.
  await Promise.race([wakeAudio(), new Promise(r => setTimeout(r, 1000))]);
}

const MICROPHONE = { echoCancellation: true, noiseSuppression: true };
const CAMERA = { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15 } };
function openMicrophone() {
  session('play-and-record');
  return navigator.mediaDevices.getUserMedia({ audio: MICROPHONE });
}
// Asks for the microphone and the camera in one question, without listening yet.
// Returns the camera, or null: Pika can talk without eyes, but not without ears.
export async function permission(withCamera) {
  let stream = null;
  if (withCamera) {
    session('play-and-record');
    stream = await navigator.mediaDevices.getUserMedia({ audio: MICROPHONE, video: CAMERA }).catch(() => null);
  }
  const camera = stream && new MediaStream(stream.getVideoTracks());
  (stream ?? await openMicrophone()).getAudioTracks().forEach(t => t.stop());
  return camera;
}

// Resolves with a WAV blob, or null if nobody spoke or listening was cancelled.
// `heard` is called once, when speech begins.
export async function listen(signal, heard = () => {}) {
  const stream = await openMicrophone();
  await wakeAudio();
  const source = context.createMediaStreamSource(stream);
  const tap = context.createScriptProcessor(2048, 1, 1);
  try {
    return await new Promise(resolve => {
      const decide = detector();
      const chunks = [];
      let speech = false;
      signal?.addEventListener('abort', () => resolve(null), { once: true });
      if (signal?.aborted) resolve(null);
      tap.onaudioprocess = e => {
        const sound = e.inputBuffer.getChannelData(0).slice();
        const state = decide(Math.hypot(...sound) / Math.sqrt(sound.length), sound.length / context.sampleRate);
        chunks.push(sound);
        if (state === 'speech' && !speech) { speech = true; heard(); }
        // Before speech, keep only the last moment, so the first sound isn't cut.
        if (state === 'waiting' && chunks.length > 10) chunks.shift();
        if (state === 'nothing') resolve(null);
        if (state === 'done') resolve(wav(resample(chunks, context.sampleRate)));
      };
      source.connect(tap);
      tap.connect(context.destination);
    });
  } finally {
    // The microphone must be off while Pika speaks, or iOS plays the voice quietly.
    tap.onaudioprocess = null;
    source.disconnect(); tap.disconnect();
    stream.getTracks().forEach(t => t.stop());
  }
}
