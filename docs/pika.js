// Pika's face, voice and conversation.
import { $, connected, perform, send } from './robot.js';
import { listen, microphone, wakeAudio } from './hearing.js';
import { chooseVoice, hush, keep, say, voice } from './voice.js';

const LIGHTS = { happy: '0,120,0', sad: '0,0,90', surprised: '120,90,0', sleepy: '10,0,20', love: '140,0,40', curious: '0,90,120', grumpy: '140,20,0' };
const MATRIX = { happy: 0, sad: 1, surprised: 2, sleepy: 3, love: 4, curious: 2, grumpy: 1 };
const MOUTHS = {
  happy: 'M150 222Q200 266 250 222', sad: 'M158 250Q200 216 242 250', surprised: 'M200 216A20 25 0 1 0 200.1 216Z',
  sleepy: 'M182 236Q200 246 218 236', love: 'M150 220Q200 270 250 220', curious: 'M168 236Q206 250 238 226', grumpy: 'M160 242Q200 226 240 242',
};
const TALKING = ['M170 232Q200 242 230 232', 'M168 222Q200 226 232 222Q228 262 200 262Q172 262 168 222Z', 'M176 224Q200 226 224 224Q222 250 200 250Q178 250 176 224Z'];

const HELLO = 'Привет! Я проснулся!', LOST = 'Ой, я потерял свой мозг. Проверьте, пожалуйста, Мак.';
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

async function speak(text, started) {
  clearInterval(chatter);
  await say(text, () => {
    started?.();
    state('speaking', text);
    clearInterval(chatter);
    chatter = setInterval(() => mouth(TALKING[Math.floor(Math.random() * TALKING.length)]), 120);
  });
  clearInterval(chatter);
  mouth(MOUTHS[mood]);
}

async function ask(sound, signal) {
  const response = await fetch('api/talk' + (connected() ? '?wheels' : ''), { method: 'POST', body: sound, signal });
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
      await speak(LOST);
      if (signal.aborted) return;
      state('idle', 'Нажми, чтобы попробовать ещё раз');
      return;
    }
    if (signal.aborted) return;
    if (!reply.say && !reply.moves?.length) continue;
    setMood(reply.mood);
    // Moves begin with the first word. Listening waits for both, or Pika would hear its own wheels.
    let moving = null;
    const go = () => { moving ??= perform(reply.moves ?? [], signal); };
    if (reply.say) await speak(reply.say, go);
    if (signal.aborted) return;
    go();
    await moving;
  }
}

function stop() {
  run?.abort();
  run = null;
  hush();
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
  // iOS keeps the sound off until a tap.
  wakeAudio();
  navigator.wakeLock?.request('screen').catch(() => {});
  if (sleeping) {
    // The question about the microphone comes first, so it doesn't cut into the greeting.
    $('caption').textContent = 'Разреши микрофон, и я проснусь';
    try { await microphone(); } catch {
      state('off', 'Без микрофона я не услышу. Нажми и разреши');
      mine.abort();
      return;
    }
    if (mine.signal.aborted) return;
    showMood();
    await speak(HELLO);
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

const prepare = () => { keep(HELLO); keep(LOST); };
try { $('circle').value = localStorage.getItem('circle') ?? $('circle').value; } catch {}
$('speaker').value = voice.speaker;
$('height').value = voice.height * 100;
$('tempo').value = voice.tempo * 100;
for (const slider of document.querySelectorAll('input[type=range]')) {
  const show = () => { slider.nextElementSibling.textContent = slider.value + (slider.dataset.unit ?? '%'); };
  slider.addEventListener('input', show);
  show();
}
$('circle').onchange = () => {
  try { localStorage.setItem('circle', $('circle').value); } catch {}
  perform([{ move: 'spin', times: 1 }]);
};
for (const id of ['speaker', 'height', 'tempo']) $(id).onchange = async () => {
  chooseVoice({ [id]: id === 'speaker' ? $(id).value : $(id).value / 100 });
  const awake = document.body.dataset.state !== 'off';
  run?.abort();
  wakeAudio();
  await say('Привет, я Пика! Давай играть в прятки?');
  if (awake) state('idle', 'Нажми, чтобы поговорить');
  prepare();
};
mouth(MOUTHS.sleepy);
prepare();
