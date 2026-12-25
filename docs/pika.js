// Pika's face, voice and conversation.
import { $, send } from './robot.js';
import { listen, permission, wakeAudio } from './hearing.js';
import { closeEyes, ignore, openEyes, snapshot } from './sight.js';
import { chooseVoice, hush, keep, say, voice } from './voice.js';

const LIGHTS = { happy: '0,120,0', sad: '0,0,90', surprised: '120,90,0', sleepy: '10,0,20', love: '140,0,40', curious: '0,90,120', grumpy: '140,20,0' };
const MATRIX = { happy: 0, sad: 1, surprised: 2, sleepy: 3, love: 4, curious: 2, grumpy: 1 };
const MOUTHS = {
  happy: 'M150 222Q200 266 250 222', sad: 'M158 250Q200 216 242 250', surprised: 'M200 216A20 25 0 1 0 200.1 216Z',
  sleepy: 'M182 236Q200 246 218 236', love: 'M150 220Q200 270 250 220', curious: 'M168 236Q206 250 238 226', grumpy: 'M160 242Q200 226 240 242',
};
const TALKING = ['M170 232Q200 242 230 232', 'M168 222Q200 226 232 222Q228 262 200 262Q172 262 168 222Z', 'M176 224Q200 226 224 224Q222 250 200 250Q178 250 176 224Z'];

const HELLO = 'Привет! Я проснулся!', LOST = 'Ой, я потерял свой мозг. Проверьте, пожалуйста, Мак.';
const SCREAMS = ['Ой!', 'Ай! Кто здесь?', 'Ух, как неожиданно!'];
let mood = 'happy', run = null, chatter, driving = false;
const state = (name, caption) => {
  document.body.dataset.state = name;
  if (name === 'thinking' && !driving) pupils(0, 0);
  $('caption').textContent = caption;
};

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

async function speak(text) {
  clearInterval(chatter);
  await say(text, () => {
    state('speaking', text);
    clearInterval(chatter);
    chatter = setInterval(() => mouth(TALKING[Math.floor(Math.random() * TALKING.length)]), 120);
  });
  clearInterval(chatter);
  mouth(MOUTHS[mood]);
}

async function ask(parts, signal) {
  const body = new FormData();
  for (const name in parts) if (parts[name]) body.set(name, parts[name]);
  const response = await fetch('api/talk', { method: 'POST', body, signal });
  if (!response.ok) throw new Error(response.status);
  return response.json();
}

// Listens until someone speaks, or until something suddenly appears.
async function wait(signal) {
  const ear = new AbortController();
  let speech = false, fright = false;
  const jump = () => { if (!speech) { fright = true; ear.abort(); } };
  const stopped = () => ear.abort();
  addEventListener('startle', jump);
  signal.addEventListener('abort', stopped, { once: true });
  try {
    const sound = await listen(ear.signal, () => { speech = true; });
    return { sound, fright };
  } finally {
    removeEventListener('startle', jump);
    signal.removeEventListener('abort', stopped);
  }
}

// The jump is instant and made on the phone; what it was, Claude says a bit later.
let lookedAt = -Infinity;
async function jump(signal) {
  setMood('surprised');
  document.body.classList.add('fright');
  setTimeout(() => document.body.classList.remove('fright'), 700);
  const scream = SCREAMS[Math.floor(Math.random() * SCREAMS.length)];
  // Not more than one look a minute, to spare the plan's limits.
  const look = performance.now() - lookedAt > 60_000;
  const answer = look && snapshot().then(picture => picture && ask({ picture }, signal)).catch(() => null);
  if (look) lookedAt = performance.now();
  await speak(scream);
  if (signal.aborted || !look) return;
  state('thinking', 'Кто это там?');
  const reply = await answer;
  if (signal.aborted || !reply?.say) return;
  setMood(reply.mood);
  await speak(reply.say);
}

async function talk(signal, frightened = false) {
  if (frightened) await jump(signal);
  while (!signal.aborted) {
    state('listening', 'Слушаю…');
    let sound, fright;
    try { ({ sound, fright } = await wait(signal)); } catch {
      state('idle', 'Не слышу: разреши микрофон и нажми ещё раз');
      return;
    }
    if (signal.aborted) return;
    if (fright) { await jump(signal); continue; }
    if (!sound) { state('idle', 'Нажми, чтобы поговорить'); return; }
    state('thinking', 'Думаю…');
    let reply;
    try { reply = await ask({ sound, picture: await snapshot() }, signal); } catch {
      if (signal.aborted) return;
      setMood('sad');
      await speak(LOST);
      if (signal.aborted) return;
      state('idle', 'Нажми, чтобы попробовать ещё раз');
      return;
    }
    if (signal.aborted) return;
    if (!reply.say) continue;
    setMood(reply.mood);
    await speak(reply.say);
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
    // The question about the microphone and the camera comes first, so it doesn't cut into the greeting.
    $('caption').textContent = 'Разреши микрофон и камеру, и я проснусь';
    try {
      const camera = await permission($('eyes').checked);
      if (camera) await openEyes(camera).catch(closeEyes);
    } catch {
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
// Something appeared while Pika was resting: jump, and then start listening.
addEventListener('startle', () => {
  if (document.body.dataset.state !== 'idle' || document.hidden || $('drawer').open) return;
  run?.abort();
  run = new AbortController();
  talk(run.signal, true);
});

const pupils = (x, y) => document.querySelectorAll('.pupil').forEach(p => { p.style.transform = x || y ? `translate(${x}px,${y}px)` : ''; });
let glance;
addEventListener('look', e => {
  const { x, y } = e.detail;
  driving = Boolean(x || y);
  pupils(x * 14, -y * 20);
});
// The eyes follow whatever moves, except while driving or thinking.
addEventListener('glance', e => {
  if (driving || ['off', 'thinking'].includes(document.body.dataset.state)) return;
  clearTimeout(glance);
  pupils(e.detail.x * 14, e.detail.y * 18);
  glance = setTimeout(() => { if (!driving) pupils(0, 0); }, 1200);
});
// Wheels shake the camera, and it needs a moment to settle.
setInterval(() => { if (driving) ignore(1200); }, 100);

try { $('eyes').checked = localStorage.getItem('eyes') !== 'closed'; } catch {}
$('eyes').onchange = async () => {
  const open = $('eyes').checked;
  try { localStorage.setItem('eyes', open ? 'open' : 'closed'); } catch {}
  if (!open) return closeEyes();
  if (document.body.dataset.state === 'off') return;
  stop();
  state('idle', 'Нажми, чтобы поговорить');
  const camera = await permission(true).catch(() => null);
  if (camera) await openEyes(camera).catch(closeEyes); else $('eyes').checked = false;
};
$('open').onclick = () => $('drawer').showModal();
$('close').onclick = () => $('drawer').close();
document.addEventListener('visibilitychange', () => {
  if (document.hidden && run) { stop(); state('idle', 'Нажми, чтобы поговорить'); }
});

const prepare = () => { for (const phrase of [HELLO, ...SCREAMS, LOST]) keep(phrase); };
$('speaker').value = voice.speaker;
$('height').value = voice.height * 100;
$('tempo').value = voice.tempo * 100;
for (const slider of document.querySelectorAll('input[type=range]')) {
  const show = () => { slider.nextElementSibling.textContent = slider.value + '%'; };
  slider.addEventListener('input', show);
  show();
}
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
