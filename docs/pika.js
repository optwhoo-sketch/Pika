// Pika's face, voice and conversation.
import { askGyroscope, follow, working } from './compass.js';
import { $, connected, distance, justLost, lastMoves, perform, send } from './robot.js';
import { closeEars, ears, openEars, SILENCE, wakeAudio } from './hearing.js';
import { closeEyes, openEyes, seeing, snapshot } from './sight.js';
import { chooseVoice, hush, keep, prepared, say, speech, talking, voice } from './voice.js';
import { isEcho, isHum, LOOK, STOP } from './words.js';

const LIGHTS = { happy: '0,120,0', sad: '0,0,90', surprised: '120,90,0', sleepy: '10,0,20', love: '140,0,40', curious: '0,90,120', grumpy: '140,20,0' };
const MATRIX = { happy: 0, sad: 1, surprised: 2, sleepy: 3, love: 4, curious: 2, grumpy: 1 };
const MOUTHS = {
  happy: 'M150 222Q200 266 250 222', sad: 'M158 250Q200 216 242 250', surprised: 'M200 216A20 25 0 1 0 200.1 216Z',
  sleepy: 'M182 236Q200 246 218 236', love: 'M150 220Q200 270 250 220', curious: 'M168 236Q206 250 238 226', grumpy: 'M160 242Q200 226 240 242',
};
const TALKING = ['M170 232Q200 242 230 232', 'M168 222Q200 226 232 222Q228 262 200 262Q172 262 168 222Z', 'M176 224Q200 226 224 224Q222 250 200 250Q178 250 176 224Z'];

const HELLO = 'Привет! Я готов.', LOST = 'Нет связи с Маком.', NO_WHEELS = 'Потерял колёса. Подключаюсь снова.', WALL = 'Впереди препятствие.', TIRED = 'Не нашёл. Скажи, и я посмотрю ещё.';
const HUMS = ['Хмм...', 'Так-так...'];
let mood = 'happy', run = null, chatter, saying;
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

async function speak(what, started) {
  const mine = saying = {};
  clearInterval(chatter);
  await say(what, sentence => {
    started?.();
    ears()?.disturb?.(); // learn how loud this voice is
    state('speaking', sentence);
    clearInterval(chatter);
    chatter = setInterval(() => mouth(TALKING[Math.floor(Math.random() * TALKING.length)]), 120);
  });
  if (saying !== mine) return; // already saying something else
  clearInterval(chatter);
  mouth(MOUTHS[mood]);
}

// Reads the answer line by line while Claude is still writing it.
async function* lines(path, body, signal) {
  const response = await fetch(path, { method: 'POST', body, signal });
  if (!response.ok) throw new Error(response.status);
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    text += decoder.decode(value, { stream: !done });
    const all = text.split('\n');
    text = all.pop();
    for (const line of all) yield JSON.parse(line);
    if (done) return;
  }
}
async function post(path, body, signal) {
  const response = await fetch(path, { method: 'POST', body, signal });
  if (!response.ok) throw new Error(response.status);
  return response.json();
}

// `run` is one conversation, from a tap to a stop. Pika listens all the way through it,
// also while talking and driving, so anyone can break in.
const REST = 45_000; // without a word for this long, Pika stops listening
const active = r => r === run && !r.signal.aborted;
const drives = () => Boolean(run?.wheels);

function ready() {
  state('listening', 'Слушаю…');
  clearTimeout(run.rest);
  const mine = run;
  run.rest = setTimeout(() => {
    if (!active(mine)) return;
    if (drives() || talking() || ears()?.busy) return ready();
    stop();
    state('idle', 'Нажми, чтобы поговорить');
  }, REST);
}

async function hearing(mine) {
  await openEars({
    noisy: () => talking() || drives(),
    start() {
      if (!active(mine)) return;
      clearTimeout(mine.rest);
      const { level, noise } = ears().levels();
      mine.note = talking() || drives() ? `level=${level.toFixed(3)} noise=${noise.toFixed(3)}` : '';
      mine.cut = talking() && !mine.hum;
      const left = hush();
      if (mine.cut) mine.left = left;
      state('listening', 'Слушаю…');
    },
    // Turn the words into text while still waiting whether there will be more.
    pause(sound) {
      if (!active(mine) || mine.early?.waiting) return;
      const early = mine.early = { waiting: true };
      early.heard = hear(mine, sound).finally(() => { early.waiting = false; });
      early.heard.catch(() => {});
    },
    resume() { if (mine.early) mine.early.stale = true; },
    nothing() { if (active(mine)) goOn(mine); },
    phrase(sound) { if (active(mine)) answer(mine, sound); },
  });
}

// It was only a noise: finish what was being said.
function goOn(mine) {
  const { left } = mine;
  mine.left = null;
  if (left) return tell(mine, left);
  if (mine.thinking) state('thinking', 'Думаю…'); else ready();
}

const hear = (mine, sound) => post('api/hear' + (mine.note ? '?note=' + encodeURIComponent(mine.note) : ''), sound, mine.signal);

// A short «хм» fills the wait for Claude. Not every time, and never the same twice running.
async function hum(mine) {
  const choice = HUMS.filter(h => h !== mine.lastHum && prepared(h));
  if (!choice.length || Math.random() < 0.3) return;
  mine.lastHum = choice[Math.floor(Math.random() * choice.length)];
  const mark = mine.hum = {};
  await say(mine.lastHum, () => ears()?.disturb?.());
  if (mine.hum === mark) mine.hum = null;
}

async function answer(mine, sound) {
  const { cut } = mine, silent = performance.now() - SILENCE * 1000;
  const since = () => Number(((performance.now() - silent) / 1000).toFixed(2));
  const early = mine.early && !mine.early.stale ? mine.early : null;
  mine.early = null;
  // The face answers at once, before anything is understood.
  state('thinking', 'Думаю…');
  try {
    const { heard } = await (early?.heard ?? hear(mine, sound));
    if (!active(mine)) return;
    const times = [since()];
    if (STOP.test(heard)) mine.wheels?.abort();
    if (!heard || isHum(heard) || cut && !STOP.test(heard) && isEcho(heard, mine.said?.said() ?? '')) { if (!ears()?.busy) goOn(mine); return; }
    mine.looks = 0;
    await think(mine, { text: heard, cut, picture: LOOK.test(heard) ? snapshot() : null }, { times, since, humming: () => STOP.test(heard) || talking() || ears()?.busy ? null : hum(mine) });
  } catch { await lost(mine); }
}

async function lost(mine) {
  if (!active(mine)) return;
  mine.thinking = null;
  stop();
  setMood('sad');
  await speak(LOST);
  if (!run) state('idle', 'Нажми, чтобы попробовать ещё раз');
}

// Asks Claude and plays the answer: the words and the moves. `clock` measures how long a friend waits.
async function think(mine, asked, clock) {
  // Something new replaces whatever Pika was thinking of or going to say.
  mine.left = null;
  mine.thought?.abort();
  const thought = mine.thought = mine.thinking = new AbortController();
  if (asked.picture) state('thinking', 'Смотрю…');
  const humming = clock?.humming();
  const mineStill = () => active(mine) && mine.thought === thought;
  const body = JSON.stringify({ ...asked, eyes: seeing(), wheels: connected(), ahead: distance(), doing: Boolean(!asked.last && mine.wheels && !mine.wheels.signal.aborted), times: mine.times, moved: lastMoves(), lost: justLost() });
  let head = { mood: 'happy', moves: [] }, reply = null, telling = null, finished = false, moving = false;
  mine.times = null;
  const begin = async () => {
    clock?.times.push(clock.since());
    await humming;
    if (!mineStill()) return;
    mine.thinking = null;
    setMood(head.mood);
    await tell(mine, reply, () => head.moves, () => { moving = true; if (clock) mine.times ??= [...clock.times, clock.since()]; });
  };
  try {
    for await (const line of lines('api/ask', body, thought.signal)) {
      if (!mineStill()) return;
      if (line.mood) head = line;
      if (line.stop) mine.wheels?.abort();
      if (line.say) {
        if (reply) reply.add(line.say); else { reply = speech(line.say, false); telling = begin(); }
      }
      if (line.done) {
        finished = true;
        reply?.end();
        if (!reply) telling = begin();
        // Moves named only in the middle of the answer, or a second program that corrects the first.
        else if (line.again || !head.moves.length) {
          if (line.again && !moving) head = { ...head, moves: line.moves };
          else if (line.moves.length) drive(mine, line.moves);
        }
      }
    }
    if (!finished) throw new Error('broken off');
  } catch (e) {
    if (thought.signal.aborted) return;
    // Half an answer is better than none.
    if (!reply) throw e;
  } finally { reply?.end(); }
  await telling;
}

// The step "look" of a program: one photo, and Claude says or does something about it. Its answer
// may hold another look (`last` means that nothing else is left to do), so without a friend's word there is an end to it, to spare the plan's limits.
const MOST_LOOKS = 10; // a full circle by 45 degrees, and a little more
async function look(mine, alive, last) {
  const picture = snapshot();
  while (alive() && (talking() || mine.thinking || ears()?.busy)) await new Promise(r => setTimeout(r, 100));
  if (!alive() || !active(mine)) return;
  mine.looks = (mine.looks ?? 0) + 1;
  if (mine.looks > MOST_LOOKS) { mine.wheels?.abort(); return tell(mine, TIRED); }
  try { await think(mine, { looked: true, last, picture }); } catch { await lost(mine); }
}

// Says it and does it. The moves begin with the first word.
async function tell(mine, what, moves = () => [], begins = () => {}) {
  const words = typeof what === 'string' ? speech(what) : what;
  let begun = false;
  const go = () => {
    if (begun || !active(mine)) return;
    begun = true;
    begins();
    const now = moves();
    if (now.length) drive(mine, now);
  };
  // Someone is speaking right now: keep the words for later.
  if (words && ears()?.busy) { mine.left = words; go(); return; }
  if (words) {
    mine.said = words;
    if (!$('cut').checked) closeEars();
    await speak(words, go);
    if (!active(mine)) return;
  }
  go();
  if (talking() || ears()?.busy || mine.thinking) return;
  if (!ears()) await hearing(mine);
  if (active(mine)) ready();
}

async function drive(mine, moves) {
  mine.wheels?.abort();
  const wheels = mine.wheels = new AbortController();
  mine.signal.addEventListener('abort', () => wheels.abort(), { once: true });
  const wall = await perform(moves, wheels.signal, {
    // While Pika talks, the noise is its voice too, so it is no use for later.
    onStep: noise => ears()?.disturb?.(talking() ? undefined : noise),
    // Words from inside a program wait until nobody else is speaking.
    async say(text, alive) {
      await keep(text);
      while (alive() && (talking() || mine.thinking || ears()?.busy)) await new Promise(r => setTimeout(r, 100));
      if (alive() && active(mine)) await tell(mine, text);
    },
    look: alive => look(mine, alive, Boolean(moves.at(-1).look)),
  });
  if (mine.wheels === wheels) mine.wheels = null;
  if (!wall || !active(mine)) return;
  // Wait for the end of the sentence, so the reason for standing still is always said.
  while (active(mine) && talking()) await new Promise(r => setTimeout(r, 100));
  if (active(mine) && !mine.wheels && !mine.thinking && !ears()?.busy) { setMood('surprised'); await tell(mine, WALL); }
}

function newRun() {
  const control = new AbortController();
  return { signal: control.signal, abort: () => control.abort(), said: null, left: null, cut: false, note: '' };
}
function stop() {
  const old = run;
  run = null;
  if (old) { clearTimeout(old.rest); old.abort(); old.thought?.abort(); }
  closeEars();
  closeEyes();
  hush();
}

$('face').onclick = async () => {
  if (run) {
    stop();
    state('idle', 'Нажми, чтобы поговорить');
    return;
  }
  hush();
  const mine = run = newRun();
  const sleeping = document.body.dataset.state === 'off';
  // iOS keeps the sound off until a tap.
  wakeAudio();
  navigator.wakeLock?.request('screen').catch(() => {});
  // The question about the microphone comes first, so it doesn't cut into the greeting.
  if (sleeping) $('caption').textContent = 'Разреши движение, микрофон и камеру, и я проснусь';
  // Turns are exact when the phone lets the page read its gyroscope.
  await askGyroscope();
  if (!active(mine)) return;
  try { await hearing(mine); } catch {
    if (!active(mine)) return;
    stop();
    state(sleeping ? 'off' : 'idle', 'Без микрофона я не услышу. Нажми и разреши');
    return;
  }
  if (!active(mine)) return;
  const eyes = $('eyes').checked ? openEyes() : null;
  if (!sleeping) return ready();
  await eyes; // its question must not cut into the greeting
  if (!active(mine)) return;
  showMood();
  await tell(mine, HELLO);
};

addEventListener('robot', showMood);
addEventListener('lost', async () => {
  const mine = run;
  mine?.wheels?.abort();
  if (!mine || talking() || mine.thinking || ears()?.busy) return;
  setMood('sad');
  await tell(mine, NO_WHEELS);
});
addEventListener('look', e => {
  document.querySelectorAll('.pupil').forEach(p => { p.style.transform = e.detail.x || e.detail.y ? `translate(${e.detail.x * 14}px,${-e.detail.y * 20}px)` : ''; });
});
$('open').onclick = () => $('drawer').showModal();
$('close').onclick = () => $('drawer').close();
document.addEventListener('visibilitychange', () => {
  if (document.hidden && run) { stop(); state('idle', 'Нажми, чтобы поговорить'); }
});

const prepare = () => { for (const phrase of [HELLO, ...HUMS, WALL, NO_WHEELS, TIRED, LOST]) keep(phrase); };
try { $('speed').value = localStorage.getItem('speed') ?? $('speed').value; } catch {}
$('speed').addEventListener('change', () => { try { localStorage.setItem('speed', $('speed').value); } catch {} });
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
  perform([{ move: 'spin', times: 1 }], undefined, { timed: true });
};
// Shows live how far the phone has turned since the tap. Needs no robot.
let live = null;
const angle = (text, words) => { $('angle').textContent = text; $('angle').classList.toggle('words', words); };
$('gyro').onclick = async () => {
  if (live) { live.end(); live = null; angle('', false); $('gyro').textContent = 'Показать гироскоп'; return; }
  const mine = live = follow(degrees => angle((Math.round(degrees) || 0) + '°', false));
  $('gyro').textContent = 'Скрыть гироскоп';
  angle('Жду гироскоп…', true);
  await askGyroscope();
  await new Promise(r => setTimeout(r, 1000));
  if (live === mine && !working()) angle('Гироскоп не отвечает: Bluefy не даёт его данные или доступ не разрешён.', true);
};
$('check').onclick = async () => {
  await askGyroscope();
  await new Promise(r => setTimeout(r, 300)); // the first reading comes a moment later
  if (!connected()) { $('turned').textContent = working() ? 'Гироскоп работает. Теперь подключи колёса.' : 'Гироскоп не отвечает, повороты будут по времени.'; return; }
  perform([{ move: 'spin', times: 1 }]);
};
addEventListener('turned', e => {
  const { asked, turned } = e.detail;
  $('turned').textContent = turned === null ? (working() ? 'Гироскоп есть, но телефон не поворачивался. Он закреплён на роботе?' : 'Повернулся по времени, без гироскопа') : `Гироскоп: просили ${asked}°, вышло ${turned}°`;
});
for (const id of ['speaker', 'height', 'tempo']) $(id).onchange = async () => {
  chooseVoice({ [id]: id === 'speaker' ? $(id).value : $(id).value / 100 });
  const awake = document.body.dataset.state !== 'off';
  stop();
  wakeAudio();
  await say('Привет, я Пика! Давай играть в прятки?');
  if (awake) state('idle', 'Нажми, чтобы поговорить');
  prepare();
};
try { $('cut').checked = localStorage.getItem('cut') !== 'no'; } catch {}
$('cut').onchange = () => { try { localStorage.setItem('cut', $('cut').checked ? 'yes' : 'no'); } catch {} };
try { $('eyes').checked = localStorage.getItem('eyes') !== 'no'; } catch {}
$('eyes').onchange = () => {
  try { localStorage.setItem('eyes', $('eyes').checked ? 'yes' : 'no'); } catch {}
  if (!$('eyes').checked) closeEyes(); else if (run) openEyes();
};
// Under «Пульт» one can see what Pika saw last, to aim the phone.
addEventListener('seen', e => { $('seen').src = e.detail; $('seen').hidden = false; });
mouth(MOUTHS.sleepy);
prepare();

// A newer page on the Mac: reload at once if nothing would be lost, otherwise offer a button.
let mineVersion = null;
async function checkVersion() {
  if (document.hidden) return;
  const now = await fetch('api/version').then(r => r.ok ? r.json() : null).catch(() => null);
  if (!now?.version) return;
  mineVersion ??= now.version;
  if (now.version === mineVersion) return;
  if (document.body.dataset.state === 'off' && !connected()) location.reload(); else $('fresh').hidden = false;
}
$('fresh').onclick = () => location.reload();
checkVersion();
setInterval(checkVersion, 20_000);
document.addEventListener('visibilitychange', checkVersion);
