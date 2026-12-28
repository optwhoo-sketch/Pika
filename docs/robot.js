// Bluetooth link to the micro:bit, and the remote control drawer.
import { follow, working } from './compass.js';
import { plain, play, rolls, steps } from './moves.js';
export const $ = id => document.getElementById(id);
const UART = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
let device, rx, sending = false, move = null, x = 0, y = 0, touching = false, wasMoving = false, auto = null, ahead = 0, echoes = [], losses = 0, sameAt = 0, sameCm = 0, lowest = 0, lostNow = false, slowest = 0, wanted = false;
const WALL = 12; // the robot itself refuses to go closer
const queue = [], heardFrom = new WeakSet();
const say = text => { $('status').textContent = text; };

async function connect() {
  if (!navigator.bluetooth) {
    say('Этот браузер не умеет Bluetooth. На айфоне открой страницу в Bluefy, на Маке в Chrome.');
    return;
  }
  try {
    say('Ищу робота…');
    const found = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: 'BBC micro:bit' }], optionalServices: [UART]
    });
    if (found !== device) found.addEventListener('gattserverdisconnected', onLost);
    device = found;
    wanted = true;
    await link();
  } catch (e) {
    failed();
    say(e.name === 'NotFoundError' ? 'Робот не выбран. Попробуй ещё раз.' : 'Не получилось: ' + e.message);
  }
}
function failed() {
  rx = null;
  if (device?.gatt.connected) device.gatt.disconnect();
}
async function link() {
  const server = await device.gatt.connect();
  const service = await server.getPrimaryService(UART);
  // Pick by properties: micro:bit swaps the usual UUIDs of the two characteristics.
  const all = await service.getCharacteristics();
  const tx = all.find(c => c.properties.notify || c.properties.indicate);
  rx = all.find(c => c.properties.write || c.properties.writeWithoutResponse);
  if (!rx || !tx) throw new Error('на микробите другая прошивка');
  let text = '';
  // After a reconnect it may be the same object, and one echo must not count twice.
  if (!heardFrom.has(tx)) tx.addEventListener('characteristicvaluechanged', e => {
    text += new TextDecoder().decode(e.target.value);
    const lines = text.split('\n');
    text = lines.pop();
    lines.forEach(onLine);
  });
  heardFrom.add(tx);
  await tx.startNotifications();
  $('connect').textContent = 'Отключить колёса';
  say('Колёса подключены');
  dispatchEvent(new Event('robot'));
}
// Weak batteries or distance can break the link; the same robot may be joined again without asking.
async function onLost() {
  const was = Boolean(rx);
  auto = null; ahead = 0; echoes = []; losses++;
  rx = null; move = null; queue.length = 0;
  $('connect').textContent = 'Подключить колёса';
  say('Колёса отключились');
  if (!was || !wanted) return;
  story.push('link-lost'); lostNow = true;
  dispatchEvent(new Event('lost'));
  for (let i = 0; i < 6 && wanted && !rx; i++) {
    say('Связь с колёсами пропала, подключаюсь снова…');
    await pause(1000 + i * 500);
    if (!wanted || rx) return;
    try { await link(); story.push('link-back'); return; } catch { failed(); }
  }
  if (!rx) say('Связь с колёсами пропала. Проверь батарейки и подключи снова.');
}
function onLine(line) {
  const m = /^D,(\d+)/.exec(line);
  if (!m) return;
  const cm = ahead = +m[1];
  if (cm) lowest = lowest ? Math.min(lowest, cm) : cm;
  echoes = [...echoes.slice(-1), cm];
  if (Math.abs(cm - sameCm) > 1) { sameCm = cm; sameAt = performance.now(); }
  say(cm === 0 ? 'Впереди свободно' : cm < WALL ? `Датчик видит преграду в ${cm} см, вперёд не поеду` : 'Впереди ' + cm + ' см');
}

// One write at a time. Only the newest move matters, so moves never pile up.
async function pump() {
  if (sending || !rx) return;
  sending = true;
  try {
    while (rx && (queue.length || move)) {
      let line = queue.shift();
      if (!line) { line = move; move = null; }
      const data = new TextEncoder().encode(line + '\n');
      const begin = performance.now();
      const written = rx.properties.write ? (rx.writeValueWithResponse ? rx.writeValueWithResponse(data) : rx.writeValue(data)) : rx.writeValueWithoutResponse(data);
      // A write that never answers must not silence the wheels for good.
      await Promise.race([written, new Promise((_, no) => setTimeout(() => no(new Error('робот не отвечает')), 1500))]);
      slowest = Math.max(slowest, performance.now() - begin);
    }
  } catch (e) { say('Команда не дошла: ' + e.message); }
  sending = false;
}
export function send(line) { if (rx) { queue.push(line); pump(); } }

function setStick(nx, ny) {
  const len = Math.hypot(nx, ny);
  if (len > 1) { nx /= len; ny /= len; }
  if (Math.hypot(nx, ny) < 0.12) nx = ny = 0;
  x = nx; y = ny;
  $('knob').style.transform = `translate(${x * 88}%,${-y * 88}%)`;
  dispatchEvent(new CustomEvent('look', { detail: { x, y } }));
}
const LEAST = 30;
function wheels() {
  if (auto && !x && !y) return auto;
  const k = +$('speed').value;
  // Below LEAST the motors hum but don't turn, so a small push already begins there.
  const clamp = v => Math.abs(v) < 0.05 ? 0 : Math.round(Math.sign(v) * (LEAST + Math.min(1, Math.abs(v)) * (Math.max(k, LEAST) - LEAST)));
  // Turning on the spot gets full speed, a bend while driving is gentler.
  const bend = x * (1 - 0.3 * Math.abs(y));
  return [clamp(y + bend), clamp(y - bend)];
}
const pad = $('pad');
const point = e => {
  const r = pad.getBoundingClientRect();
  setStick((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2);
};
pad.addEventListener('pointerdown', e => { touching = true; pad.setPointerCapture(e.pointerId); point(e); });
pad.addEventListener('pointermove', e => { if (touching) point(e); });
const release = () => { touching = false; setStick(0, 0); };
pad.addEventListener('pointerup', release);
pad.addEventListener('pointercancel', release);

export const connected = () => Boolean(rx);
// True once after the link broke.
export function justLost() { const was = lostNow; lostNow = false; return was; }
// One odd echo is not a wall; two in a row are.
const seen = cm => echoes.length > 1 && echoes.every(e => e > 0 && e < cm);
export const distance = () => ahead; // centimetres, 0 when nothing is near

// The robot rolls on a little after the order to stop. How long, it learns from each turn.
let lag = 0.12;
try { lag = Number(localStorage.getItem('lag')) || lag; } catch {}
function learn(target, turned, speed) {
  if (speed < 30) return;
  lag = Math.min(0.5, Math.max(0, lag + (turned - target) / speed * 0.5));
  try { localStorage.setItem('lag', lag.toFixed(3)); } catch {}
}
// Spoken moves follow the speed slider unless a speed was asked for. With a phone on top the
// robot hardly turns at 60, so turns get full power and slow down only at the end.
const pace = speed => {
  if (speed === 'fast') return { go: 75, spin: 100 };
  if (speed === 'slow') return { go: 45, spin: 70 };
  const go = +$('speed').value; return { go: Math.min(75, Math.max(60, go)), spin: 100 };
};
const NEAR_WALL = 50, CLEAR = 80, SOFT = 60, TURN_END = 60; // slower speeds, to stop in time
function setAuto(l, r) {
  if (auto && auto[0] === l && auto[1] === r) return;
  auto = [l, r];
  move = `M,${l},${r}`;
  pump();
}
const pause = ms => new Promise(f => setTimeout(f, ms));

// How the last moves went, for the Mac's log: numbers only.
let story = [];
export function lastMoves() {
  // A long program makes a long story; its end tells the most.
  const text = story.length ? `${story.slice(-12).join(' ')} write=${Math.round(slowest)}ms ahead=${ahead}` : '';
  story = []; slowest = 0;
  return text;
}

// Drives one step. `until` is how near something must be, in centimetres, to end a drive
// that has no length of its own. Returns 'wall' if a wall ended the step.
const BLIND = 20_000, STUCK = 3000, ENOUGH = 60_000;
async function drive([l, r, ms, degrees], alive, { timed, until, limit, onStep }) {
  const ahead0 = l + r > 0, near = () => ahead0 && seen(Math.max(until ?? WALL, limit ?? 0));
  if (near()) { story.push(`${l},${r}:wall`); await pause(200); return 'wall'; }
  onStep(`${l + r ? 'straight' : 'turn'} ${Math.abs(l)}`);
  auto = null; lowest = 0;
  setAuto(Math.sign(l) * Math.min(Math.abs(l), NEAR_WALL), Math.sign(r) * Math.min(Math.abs(r), NEAR_WALL));
  dispatchEvent(new CustomEvent('look', { detail: { x: Math.sign(l - r), y: Math.sign(l + r) } }));
  const begin = performance.now();
  let end = until ? Infinity : begin + ms, tick = begin, trouble = '';
  let turn = degrees && !timed && working() ? follow() : null, speed = 0;
  const enough = () => {
    const now = performance.now();
    if (until) {
      // The sensor can miss a wall. Then the distance stays the same although the wheels turn,
      // or nothing new is seen for longer than any room is long.
      const same = now - Math.max(begin, sameAt);
      if (ahead > 0 && same > STUCK) trouble = 'stuck';
      else if (same > BLIND || now - begin > ENOUGH) trouble = 'blind';
      return Boolean(trouble);
    }
    if (!turn) return now >= end;
    speed = turn.speed();
    if (turn.turned() + speed * lag >= degrees) return true;
    // Hardly turning: the phone is in someone's hands, or the wheels are stuck.
    if (now > begin + Math.max(800, ms * 0.6) && turn.turned() < 5 + (now - begin) * 0.012) { turn.end(); turn = null; return now >= end; }
    return now > begin + ms * 6 + 2000; // a weak battery turns slowly, but it does turn
  };
  const slow = (v, top) => Math.sign(v) * Math.min(Math.abs(v), top);
  const adjust = () => {
    // The sensor says 0 both for a free way and when it sees nothing at all, so Pika drives
    // fast only while it really measures a long free way.
    const close = ahead0 && ahead < CLEAR;
    // A soft start: a jump to full power can drop the voltage and reset the micro:bit.
    const early = performance.now() - begin < 250;
    const ending = turn && degrees >= 90 && turn.speed() > 150 && degrees - turn.turned() < 40 + turn.speed() * lag;
    if (close) setAuto(slow(l, NEAR_WALL), slow(r, NEAR_WALL));
    else if (early) setAuto(slow(l, SOFT), slow(r, SOFT));
    else if (ending) setAuto(slow(l, TURN_END), slow(r, TURN_END));
    else setAuto(l, r);
  };
  while (!enough() && auto && !near() && alive()) {
    adjust();
    // Slower than planned means longer, so a step stays a step.
    const now = performance.now();
    if (!degrees && auto) end += (now - tick) * (1 - Math.abs(auto[0] / l));
    tick = now;
    await pause(turn ? 10 : Math.min(30, Math.max(0, end - performance.now())));
  }
  story.push(`${l},${r}:${Math.round(performance.now() - begin)}ms${near() ? ':wall' : !auto ? ':lost' : !alive() ? ':stopped' : trouble ? ':' + trouble : ''}${ahead0 ? `:nearest${lowest}` : ''}${degrees ? `:${turn ? Math.round(turn.turned()) : working() ? 'still' : 'nogyro'}of${Math.round(degrees)}` : ''}`);
  if (story.length > 40) story = story.slice(-20);
  const wall = near() && performance.now() < end;
  if (turn && degrees >= 90 && alive()) {
    halt();
    await pause(350);
    learn(degrees, turn.turned(), speed);
    dispatchEvent(new CustomEvent('turned', { detail: { asked: degrees, turned: Math.round(turn.turned()) } }));
  } else if (degrees >= 90) dispatchEvent(new CustomEvent('turned', { detail: { asked: degrees, turned: null } }));
  turn?.end();
  if (degrees) echoes = []; // what was ahead is now at the side
  if (wall || trouble) halt();
  return wall ? 'wall' : '';
}
function halt() { auto = [0, 0]; move = null; send('S'); }

// Runs a program (see play in moves.js) by itself. Stops at once on a signal, a touch of the
// stick, a lost link, or when another program begins.
// Returns true if a wall cut short a plain list of moves.
let current = null;
export async function perform(program, signal, { onStep = () => {}, say = async () => {}, look = async () => {}, timed = false } = {}) {
  const before = current, mine = current = { stopped: false };
  let finished;
  mine.done = new Promise(f => { finished = f; });
  // The old program has to let go of the wheels first, or its last "stop" would end this one.
  if (before) { before.stopped = true; await before.done; }
  let wall = false;
  const joined = losses, needsWheels = rolls(program);
  const alive = () => !mine.stopped && !signal?.aborted && (!needsWheels || Boolean(rx) && losses === joined) && !x && !y && !document.hidden;
  const rest = async seconds => {
    const end = performance.now() + seconds * 1000;
    while (alive() && performance.now() < end) await pause(Math.min(50, Math.max(0, end - performance.now())));
  };
  // Stands still while something else goes on, but lets go at once when the program is stopped.
  const during = async work => {
    let over = false;
    const done = work(alive).catch(() => {}).then(() => { over = true; });
    while (alive() && !over) await Promise.race([done, pause(50)]);
  };
  try {
    if (!rx && needsWheels) { story.push('no-wheels'); return false; }
    await play(program, {
      alive,
      breathe: () => pause(20),
      near: cm => ahead > 0 && ahead < cm,
      async wait(seconds) { halt(); await rest(seconds); },
      async say(text) { halt(); await during(alive => say(text, alive)); },
      async look() {
        halt();
        if (rx) await rest(0.4); // a photo taken while still rolling is a blur
        await during(look);
      },
      async go(node, limit) {
        for (const one of steps([node], $('circle').value * 1000, pace)) {
          if (!alive()) return;
          if (await drive(one, alive, { timed, until: node.until, limit, onStep }) !== 'wall') continue;
          wall = true;
          if (limit) return 'wall';
        }
      },
    });
    return wall && alive() && plain(program);
  } finally {
    auto = null;
    if (!x && !y) {
      move = null;
      send('S');
      dispatchEvent(new CustomEvent('look', { detail: { x: 0, y: 0 } }));
    }
    if (current === mine) current = null;
    finished();
  }
}

let padActive = false;
setInterval(() => {
  const g = [...(navigator.getGamepads ? navigator.getGamepads() : [])].find(Boolean);
  if (g && !touching) {
    const gx = g.axes[0] || 0, gy = -(g.axes[1] || 0), on = Math.hypot(gx, gy) > 0.15;
    if (on || padActive) setStick(on ? gx : 0, on ? gy : 0);
    padActive = on;
  }
  const [l, r] = wheels(), moving = l !== 0 || r !== 0;
  if (rx && moving) { move = `M,${l},${r}`; pump(); }
  if (rx && !moving && wasMoving) { move = null; send('S'); }
  wasMoving = moving;
}, 120);
document.addEventListener('visibilitychange', () => { if (document.hidden) { auto = null; release(); } });

for (const [name, color, rgb] of [['Красный', '#e2492f', '255,0,0'], ['Зелёный', '#3fae5a', '0,255,0'], ['Синий', '#3b7de0', '0,0,255'], ['Выключить', '#fff3c4', '0,0,0']]) {
  const b = document.createElement('button');
  b.className = 'lamp'; b.style.background = color; b.setAttribute('aria-label', 'Фары: ' + name);
  if (rgb === '0,0,0') b.textContent = 'Выкл';
  b.onclick = () => send('L,' + rgb);
  $('lamps').append(b);
}
['Рад', 'Грустит', 'Ого', 'Спит', 'Любит'].forEach((name, i) => {
  const b = document.createElement('button');
  b.textContent = name; b.style.fontSize = '15px';
  b.onclick = () => send('F,' + i);
  $('faces').append(b);
});
$('connect').onclick = () => {
  if (!device?.gatt.connected) return connect();
  wanted = false;
  device.gatt.disconnect();
};
