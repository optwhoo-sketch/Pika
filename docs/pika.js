// Pika's face, voice and conversation.
import { $, send } from './robot.js';
import { listen, wakeAudio, voiceMode } from './hearing.js';

const LIGHTS = { happy: '0,120,0', sad: '0,0,90', surprised: '120,90,0', sleepy: '10,0,20', love: '140,0,40', curious: '0,90,120', grumpy: '140,20,0' };
const MATRIX = { happy: 0, sad: 1, surprised: 2, sleepy: 3, love: 4, curious: 2, grumpy: 1 };
const MOUTHS = {
  happy: 'M150 222Q200 266 250 222', sad: 'M158 250Q200 216 242 250', surprised: 'M200 216A20 25 0 1 0 200.1 216Z',
  sleepy: 'M182 236Q200 246 218 236', love: 'M150 220Q200 270 250 220', curious: 'M168 236Q206 250 238 226', grumpy: 'M160 242Q200 226 240 242',
};
const TALKING = ['M170 232Q200 242 230 232', 'M168 222Q200 226 232 222Q228 262 200 262Q172 262 168 222Z', 'M176 224Q200 226 224 224Q222 250 200 250Q178 250 176 224Z'];

let mood = 'happy', run = null, chatter;
const state = (name, caption) => { document.body.dataset.state = name; $('caption').textContent = caption; };

function mouth(d) {
  $('mouth').setAttribute('d', d);
  $('mouth').classList.toggle('open', d.endsWith('Z'));
}
function showMood() {
  document.body.dataset.mood = mood;
  mouth(MOUTHS[mood]);
  send('L,' + LIGHTS[mood]);
  send('F,' + MATRIX[mood]);
}
function setMood(next) { mood = MOUTHS[next] ? next : 'happy'; showMood(); }

function speak(text) {
  voiceMode();
  return new Promise(resolve => {
    const words = new SpeechSynthesisUtterance(text);
    words.lang = 'ru-RU';
    const voice = speechSynthesis.getVoices().find(v => v.lang.replace('_', '-') === 'ru-RU');
    if (voice) words.voice = voice;
    words.pitch = 1.6;
    words.rate = 1.05;
    // Safari sometimes never reports the end, so there is a limit by length.
    const limit = setTimeout(done, 3000 + text.length * 130);
    // Without a start the phone is not making any sound, so say so on the screen.
    const mute = setTimeout(() => { $('caption').textContent = 'Голос не включился. ' + text; }, 2500);
    function done() { clearTimeout(limit); clearTimeout(mute); clearInterval(chatter); mouth(MOUTHS[mood]); resolve(); }
    words.onstart = () => clearTimeout(mute);
    words.onend = words.onerror = done;
    clearInterval(chatter);
    chatter = setInterval(() => mouth(TALKING[Math.floor(Math.random() * TALKING.length)]), 120);
    speechSynthesis.speak(words);
  });
}

async function ask(sound, signal) {
  const response = await fetch('api/talk', { method: 'POST', body: sound, signal });
  if (!response.ok) throw new Error(response.status);
  return response.json();
}

async function talk(signal) {
  while (!signal.aborted) {
    state('listening', 'Слушаю…');
    let sound;
    try { sound = await listen(signal); } catch {
      state('idle', 'Не слышу: разреши микрофон и нажми ещё раз');
      return;
    }
    if (signal.aborted) return;
    if (!sound) { state('idle', 'Нажми, чтобы поговорить'); return; }
    state('thinking', 'Думаю…');
    let reply;
    try { reply = await ask(sound, signal); } catch {
      if (signal.aborted) return;
      setMood('sad');
      state('speaking', 'Не могу дозваться до мозга на Маке');
      await speak('Ой, я потерял свой мозг. Проверьте, пожалуйста, Мак.');
      state('idle', 'Нажми, чтобы попробовать ещё раз');
      return;
    }
    if (signal.aborted) return;
    if (!reply.say) continue;
    setMood(reply.mood);
    state('speaking', reply.say);
    await speak(reply.say);
  }
}

function stop() {
  run?.abort();
  run = null;
  speechSynthesis.cancel();
}

$('face').onclick = async () => {
  if (run && !run.signal.aborted && document.body.dataset.state !== 'idle') {
    stop();
    state('idle', 'Нажми, чтобы поговорить');
    return;
  }
  run?.abort();
  const mine = run = new AbortController();
  const sleeping = document.body.dataset.state === 'off';
  // Both need a tap the first time: iOS keeps sound and voice off until then.
  wakeAudio();
  navigator.wakeLock?.request('screen').catch(() => {});
  if (sleeping) {
    showMood();
    state('speaking', 'Привет! Я проснулся!');
    await speak('Привет! Я проснулся!');
  }
  if (!mine.signal.aborted) talk(mine.signal);
};

addEventListener('robot', showMood);
addEventListener('look', e => {
  document.querySelectorAll('.pupil').forEach(p => { p.style.transform = e.detail.x || e.detail.y ? `translate(${e.detail.x * 14}px,${-e.detail.y * 20}px)` : ''; });
});
$('open').onclick = () => $('drawer').showModal();
$('close').onclick = () => $('drawer').close();
document.addEventListener('visibilitychange', () => {
  if (document.hidden && run) { stop(); state('idle', 'Нажми, чтобы поговорить'); }
});
mouth(MOUTHS.sleepy);
speechSynthesis.getVoices();
