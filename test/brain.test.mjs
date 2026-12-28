import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { certificate } from '../brain/certificate.mjs';
import { Claude, parseProgram, parseReply, Sentences } from '../brain/claude.mjs';
import { cleanSpeech, steps } from '../brain/ears.mjs';
import { pikaServer } from '../brain/server.mjs';
import { speakable, Voice } from '../brain/voice.mjs';
import { MOVES } from '../brain/claude.mjs';
import { plain, play, rolls, steps as moveSteps } from '../docs/moves.js';
import { isEcho, isHum, LOOK, STOP } from '../docs/words.js';
import { between, pointing, step } from '../docs/compass.js';
import { detector, resample, wav } from '../docs/hearing.js';

const here = dirname(fileURLToPath(import.meta.url));
const fake = () => new Claude({ command: join(here, 'fake-claude.mjs'), persona: 'тест', cwd: tmpdir() });

test('reads the mood tag', () => {
  assert.deepEqual(parseReply('[sad] Ой, *беда*'), { say: 'Ой, беда', mood: 'sad', moves: [] });
  assert.deepEqual(parseReply('Привет'), { say: 'Привет', mood: 'happy', moves: [] });
  assert.equal(parseReply('[unknown] Да').say, 'Да');
  assert.deepEqual(parseReply('[happy] {forward 2, Spin fast, fly, back 99, left 3 slow} Поехали!'), {
    say: 'Поехали!', mood: 'happy', program: '{forward 2, Spin fast, fly, back 99, left 3 slow}', moves: [{ move: 'forward', times: 2 }, { move: 'spin', times: 1, speed: 'fast' }, { move: 'back', times: 30 }, { move: 'left', times: 3, speed: 'slow' }],
  });
});

test('reads a program with loops and choices', () => {
  const wall = { move: 'forward', times: 1, until: 20 }, right = { move: 'right', times: 1 };
  const { moves, say, stop } = parseReply('[happy] {forever (forward wall, right 1)} Еду.');
  assert.deepEqual({ moves, say, stop }, { moves: [{ forever: true, body: [wall, right] }], say: 'Еду.', stop: undefined });
  assert.deepEqual(parseProgram('repeat 4 (forward wall 50 slow, left 0.5), wait 2, say «Раз, два (три)», nod'), [
    { repeat: 4, body: [{ move: 'forward', times: 1, until: 50, speed: 'slow' }, { move: 'left', times: 0.5 }] }, { wait: 2 }, { say: 'Раз, два (три)' }, { move: 'nod', times: 1 },
  ]);
  assert.deepEqual(parseProgram('if wall (right 1), else (forward 1), either (right 1) or (nod) or (wait 1)'), [
    { near: 40, then: [right], else: [{ move: 'forward', times: 1 }] }, { either: [[right], [{ move: 'nod', times: 1 }], [{ wait: 1 }]] },
  ]);
  // Slips of the pen: no commas, a missing or a spare bracket, an empty loop, unknown words.
  assert.deepEqual(parseProgram('forever (forward wall, right 1'), [{ forever: true, body: [wall, right] }]);
  assert.deepEqual(parseProgram('nod), right 1'), [{ move: 'nod', times: 1 }, right]);
  assert.deepEqual(parseProgram('forever (), fly (right 1), say, ('), [{ repeat: 1, body: [right] }, { repeat: 1, body: [] }]);
  assert.equal(parseProgram('nod, '.repeat(500)).length, 60);
  assert.deepEqual([parseReply('[happy] {stop} Стою.').stop, parseReply('[happy] {stop} Стою.').moves], [true, []]);
  assert.deepEqual(new Sentences().push('[happy] {stop} С'), [{ mood: 'happy', moves: [], stop: true }]);
});

test('every example for Claude is a program it would really get', async () => {
  const persona = await readFile(join(here, '..', 'brain', 'persona.md'), 'utf8');
  const examples = persona.split('\n').filter(l => l.startsWith('- ') && /: \[\w+\] \{/.test(l));
  assert.ok(examples.length > 10);
  for (const line of examples) {
    const { moves, stop, say } = parseReply(line.slice(line.lastIndexOf(': [') + 2));
    assert.ok((moves.length || stop) && say, line);
  }
  // A walk by paper: these must end where they began, or as they look at the start.
  const walk = async words => {
    let x = 0, y = 0, angle = 0;
    const line = examples.find(l => l.includes(words));
    await play(parseReply(line.slice(line.lastIndexOf(': [') + 2)).moves, {
      alive: () => true, near: () => false, breathe: async () => {}, wait: async () => {}, say: async () => {},
      go: async ({ move, times }) => {
        if (move === 'right' || move === 'left') angle += (move === 'right' ? 1 : -1) * times * Math.PI / 2;
        else { x += Math.sin(angle) * times; y += Math.cos(angle) * times; }
      },
    });
    return [x, y].map(v => Math.round(v * 10) / 10 + 0);
  };
  for (const words of ['Проедь квадрат', 'треугольник', 'вернись на место', 'туда и обратно']) assert.deepEqual(await walk(words), [0, 0], words);
  assert.deepEqual(await walk('Объедь'), [0, 7]);
});

test('understands a stop inside, a turn the other way and a second thought', () => {
  assert.deepEqual(parseProgram('if wall 40 (stop) else (right -1, back -2 slow, right 0)'), [
    { near: 40, then: [{ stop: true }], else: [{ move: 'left', times: 1 }, { move: 'forward', speed: 'slow', times: 2 }] },
  ]);
  assert.deepEqual(parseReply('[happy] {stop, left 1} Да.').moves, [{ move: 'left', times: 1 }]);
  const { moves, again, say } = parseReply('[happy] {left 1} Еду. Нет, не так. [happy] {right 1} Еду направо.');
  assert.deepEqual({ moves, again, say }, { moves: [{ move: 'right', times: 1 }], again: true, say: 'Еду. Нет, не так. Еду направо.' });
  const back = parseReply('[happy] {left 1} Еду. [happy] {stop} Стою.');
  assert.deepEqual([back.moves, back.stop, back.again], [[], true, true]);
  assert.deepEqual(parseReply('[happy] {nod} Раз. {spin} Два.').moves.map(m => m.move), ['nod', 'spin']);
});

test('a loop until the wall ends at once, also in the middle', async () => {
  const program = parseProgram('until wall 30 (repeat 2 (forward 2, left 1)), nod, forward 1'), did = [];
  assert.deepEqual(program[0], { untilWall: 30, body: [{ repeat: 2, body: [{ move: 'forward', times: 2 }, { move: 'left', times: 1 }] }] });
  let drives = 0;
  const end = await play(program, { alive: () => true, near: () => false, breathe: async () => {}, go: async (n, limit) => { did.push(n.move + (limit ?? '')); if (n.move === 'forward' && ++drives > 2) return 'wall'; } });
  // The last drive is outside the loop: a wall there does not end the program.
  assert.deepEqual([did.join(), end], ['forward30,left30,forward30,left30,forward30,nod,forward', true]);
});

test('looks as a step of a program, with or without wheels', async () => {
  const program = parseProgram('right 1, look, repeat 2 (look)'), did = [];
  await play(program, { alive: () => true, near: () => false, breathe: async () => {}, go: async n => { did.push(n.move); }, look: async () => { did.push('look'); } });
  assert.deepEqual(did, ['right', 'look', 'look', 'look']);
  assert.equal(rolls(program), true);
  assert.equal(rolls(parseProgram('look, repeat 2 (say «да», look)')), false);
  assert.equal(rolls(parseProgram('either (look) or (if wall (nod))')), true);
});

test('knows which words need eyes', () => {
  for (const words of ['Посмотри!', 'смотри, что я сделал', 'Что это?', 'Пика, что ты видишь?', 'Какого цвета моя кофта?', 'что у меня в руке', 'Прочитай, что тут написано', 'Кто здесь?', 'Глянь сюда', 'осмотрись']) assert.ok(LOOK.test(words), words);
  for (const words of ['Поехали вперёд', 'Стой', 'Расскажи сказку', 'Повернись направо', 'Привет, как дела?', 'Что ты умеешь?']) assert.ok(!LOOK.test(words), words);
});

test('runs a program until it is stopped', async () => {
  const run = async (text, { steps = 100, wall = () => false, random } = {}) => {
    const did = [];
    const add = what => { did.push(what); };
    await play(parseProgram(text), {
      alive: () => did.length < steps, near: wall, breathe: () => new Promise(setImmediate),
      go: async n => add(n.move + (n.until ? ' wall' : '')), wait: async s => add(`wait ${s}`), say: async t => add(t),
    }, random);
    return did.join();
  };
  assert.equal(await run('forever (forward wall, right 1)', { steps: 7 }), 'forward wall,right,forward wall,right,forward wall,right,forward wall');
  assert.equal(await run('repeat 2 (repeat 2 (nod), say «Бип»), wait 3'), 'nod,nod,Бип,nod,nod,Бип,wait 3');
  assert.equal(await run('if wall 30 (left 1) else (right 1)', { wall: cm => cm === 30 }), 'left');
  assert.equal(await run('if wall (left 1), nod'), 'nod');
  let far = 3;
  assert.equal(await run('forever (repeat 2 (if wall 40 (stop) else (forward 1))), nod', { wall: () => far-- <= 0 }), 'forward,forward,forward');
  assert.equal(await run('either (left 1) or (right 1)', { random: () => 0.9 }), 'right');
  assert.ok(plain(parseProgram('forward 2, nod')) && !plain(parseProgram('forward wall')) && !plain(parseProgram('repeat 2 (nod)')));
});

test('cuts an answer into sentences while it is being written', () => {
  const cut = (text, size) => {
    const s = new Sentences(), out = [];
    for (let i = 0; i < text.length; i += size) out.push(...s.push(text.slice(i, i + size)));
    return { early: out.length, all: [...out, ...s.end()] };
  };
  for (const size of [1, 4, 100]) {
    const { early, all } = cut('[love] {forward 2} Ой, какой *большой*! А он кусается? {spin} Построим дом', size);
    assert.deepEqual(all, [{ mood: 'love', moves: [{ move: 'forward', times: 2 }] }, { say: 'Ой, какой большой!' }, { say: 'А он кусается?' }, { say: 'Построим дом' }]);
    assert.equal(early, 3);
  }
  assert.deepEqual(cut('[sad] {nod}', 3).all, [{ mood: 'sad', moves: [{ move: 'nod', times: 1 }] }]);
  assert.deepEqual(cut('Да', 1).all, [{ mood: 'happy', moves: [] }, { say: 'Да' }]);
});

test('drops what Whisper invents from noise', () => {
  for (const t of ['', ' [музыка] ', 'Субтитры сделал DimaTorzok', 'Продолжение следует...', '...', '*звук птиц*', 'РАГОЧЕСКАЯ МУЗЫКА']) assert.equal(cleanSpeech(t), '');
  assert.equal(cleanSpeech('ДА!'), 'ДА!');
  assert.equal(cleanSpeech(' Привет,  Пика! '), 'Привет, Пика!');
});

test('gives Whisper only as much time as the phrase needs', () => {
  const bytes = seconds => 44 + seconds * 32000;
  assert.equal(steps(bytes(2)), 512);
  assert.equal(steps(bytes(15)), 878);
  assert.equal(steps(bytes(40)), 1500);
});

test('keeps one conversation, in order, without an API key', async () => {
  process.env.ANTHROPIC_API_KEY = 'секрет';
  const claude = fake();
  const replies = await Promise.all([claude.ask('раз'), claude.ask('два')]);
  assert.deepEqual(replies.map(r => r.say), ['1: раз, ключ нет', '2: два, ключ нет']);
  await assert.rejects(claude.ask('лимит'), /limit/);
  await assert.rejects(claude.ask('умри'), /stopped/);
  assert.equal((await claude.ask('снова')).say, '1: снова, ключ нет');
  claude.stop();
});

test('new words cut off an answer that is still being written', async () => {
  const claude = fake(), control = new AbortController();
  const tale = claude.ask('сказка', () => control.abort(), control.signal), next = claude.ask('другое');
  await assert.rejects(tale, { name: 'AbortError' });
  // The same process goes on, so the talk is not forgotten.
  assert.equal((await next).say, '2: другое, ключ нет');
  await assert.rejects(claude.ask('поздно', undefined, AbortSignal.abort()), { name: 'AbortError' });
  assert.equal((await claude.ask('ещё')).say, '3: ещё, ключ нет');
  const early = new AbortController(), dropped = claude.ask('рано', undefined, early.signal);
  setTimeout(() => early.abort(), 10);
  await assert.rejects(dropped, { name: 'AbortError' });
  assert.equal((await claude.ask('потом')).say, '5: потом, ключ нет');
  claude.stop();
});

test('after a hang the next words go to a new Claude, not to the dying one', async () => {
  const claude = new Claude({ command: join(here, 'fake-claude.mjs'), persona: 'тест', cwd: tmpdir(), timeout: 1000 });
  const stuck = claude.ask('завис'), next = claude.ask('снова');
  await assert.rejects(stuck, /too long/);
  assert.equal((await next).say, '1: снова, ключ нет');
  claude.stop();
});

test('a missing Claude Code is an error, not a hang', async () => {
  await assert.rejects(new Claude({ command: '/no/such', persona: '', cwd: tmpdir() }).ask('а'), /ENOENT/);
});

const listenTo = parts => {
  const decide = detector(), events = [];
  for (const [level, seconds, noisy] of parts) for (let t = 0; t < seconds; t += 0.05) {
    const s = decide(level, 0.05, noisy);
    if (s !== 'waiting' && s !== 'speech') events.push(s);
  }
  return events;
};

test('hears one phrase after another and ignores silence and clicks', () => {
  assert.deepEqual(listenTo([[0.003, 1], [0.1, 1], [0.003, 2], [0.1, 1], [0.003, 2]]), ['start', 'pause', 'done', 'start', 'pause', 'done']);
  assert.deepEqual(listenTo([[0.003, 20]]), []);
  assert.deepEqual(listenTo([[0.003, 1], [0.1, 0.15], [0.003, 2]]), ['start', 'nothing']);
  assert.deepEqual(listenTo([[0.003, 1], [0.1, 0.6], [0.003, 0.5], [0.1, 0.6], [0.003, 0.5]]), ['start', 'pause', 'resume', 'pause']);
});

test('hears a friend over its own voice and wheels, but not itself', () => {
  const own = (level, times) => Array.from({ length: times }, (_, i) => [i % 3 ? level : level / 5, 0.1, true]);
  assert.deepEqual(listenTo([[0.003, 1], ...own(0.05, 60)]), []);
  assert.deepEqual(listenTo([[0.003, 1], ...own(0.05, 20), [0.2, 0.4, true], [0.2, 0.6], [0.003, 1]]), ['start', 'pause', 'done']);
});

test('hears a friend at the very moment of a turn it knows', () => {
  const decide = detector(), run = (level, seconds) => { const all = []; for (let t = 0; t < seconds; t += 0.05) all.push(decide(level, 0.05, true)); return all; };
  run(0.05, 1);
  for (const kind of ['straight', 'turn', 'straight']) { decide.disturb(kind); assert.ok(!run(0.05, 1).includes('start')); }
  decide.disturb('turn');
  assert.ok(run(0.2, 0.4).includes('start'));
});

test('knows its own words and a call to stop', () => {
  assert.ok(isEcho('ковёр лес', 'Вот мой ковёр-лес!'));
  assert.ok(!isEcho('а расскажи про ковёр', 'Вот мой ковёр-лес!'));
  assert.ok(!isEcho('', 'Привет'));
  for (const t of ['Хм.', 'Так-так...', 'Ммм']) assert.ok(isHum(t));
  for (const t of ['Ну давай', 'Так себе']) assert.ok(!isHum(t));
  for (const t of ['Стой!', 'Пика, стоп.', 'ну хватит']) assert.match(t, STOP);
  for (const t of ['Стойка', 'простой', 'расстоянии']) assert.doesNotMatch(t, STOP);
});

test('every move is known, safe and not too long', () => {
  for (const move of MOVES) {
    const list = moveSteps([{ move, times: 5 }], 1300);
    assert.ok(list.length, move);
    for (const [l, r, ms] of list) assert.ok(Math.abs(l) <= 45 && Math.abs(r) <= 45 && ms > 0, move);
  }
  assert.deepEqual(moveSteps([{ move: 'left', times: 2 }], 1300), [[-40, 40, 650, 180]]);
  assert.deepEqual(moveSteps([{ move: 'back', times: 5 }], 1300), [[-45, -45, 4500]]);
  // Twice the speed takes half the time, so a step stays a step.
  assert.deepEqual(moveSteps([{ move: 'forward', times: 1 }, { move: 'left', times: 1 }], 1300, () => ({ go: 90, spin: 80 })), [[90, 90, 450], [-80, 80, 162.5, 90]]);
  const long = moveSteps(Array(6).fill({ move: 'forward', times: 30 }), 1300);
  assert.equal(long.reduce((sum, s) => sum + s[2], 0), 60_000);
  // After a dance Pika looks the same way as before it.
  assert.ok(Math.abs(moveSteps([{ move: 'dance', times: 1 }], 1300).filter(([l, r]) => l === -r).reduce((sum, [l,, ms]) => sum + l * ms, 0)) < 1e-6);
});

test('measures a turn however the phone stands', () => {
  for (const [beta, gamma] of [[85, 0], [70, 10], [5, 0], [0, 80]]) {
    let from = { alpha: 350, beta, gamma }, total = 0;
    for (let alpha = 350; alpha <= 350 + 450; alpha += 15) {
      const now = { alpha: alpha % 360, beta, gamma };
      total += step(from, now); from = now;
    }
    assert.ok(Math.abs(total - 450) < 0.01, `${beta} ${gamma}: ${total}`);
  }
  // Near upright the same pose can be told in two ways; the direction must not jump.
  const one = pointing({ alpha: 40, beta: 89, gamma: 20 }, 'screen').angle, two = pointing({ alpha: 220, beta: 91, gamma: 200 }, 'screen').angle;
  assert.ok(Math.abs(between(one, two)) < 0.01);
});

test('sound file is valid', async () => {
  const samples = resample([new Float32Array(4800).fill(0.5), new Float32Array(4800).fill(0.5)], 48000);
  assert.equal(samples.length, 3200);
  const b = Buffer.from(await wav(samples).arrayBuffer());
  assert.equal(b.toString('latin1', 0, 4) + b.toString('latin1', 8, 16), 'RIFFWAVEfmt ');
  assert.equal(b.readUInt32LE(24), 16000);
  assert.equal(b.readInt16LE(44), 16383);
});

test('prepares words for the voice', () => {
  assert.equal(speakable('Я Пика — робот… 2 «друга» 🙂 ok!'), 'Я П+ика - робот... два друга!');
  assert.equal(speakable('Пикальный пикап'), 'Пикальный пикап');
  assert.equal(speakable('🙂 !'), '');
});

test('the voice answers in order and survives a bad phrase and a crash', async () => {
  const voice = new Voice({ command: process.execPath, args: [join(here, 'fake-voice.mjs')] });
  const [a, b, c] = await Promise.allSettled([voice.say('раз', 'aidar', 64.7), voice.say('плохо'), voice.say('два', 'никто')]);
  assert.equal(a.value.toString(), 'aidar 65: раз');
  assert.match(b.reason.message, /не справился/);
  assert.equal(c.value.toString(), 'baya 100: два');
  await assert.rejects(voice.say('умри'), /остановился/);
  assert.equal((await voice.say('снова', 'baya', 1)).toString(), 'baya 50: снова');
  voice.stop();
});

test('serves the page and the conversation over trusted https', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pika-'));
  const tls = certificate(dir, 'pika-test.local');
  const ca = execFileSync('openssl', ['x509', '-inform', 'der', '-in', join(dir, 'ca.cer')]);
  const claude = fake();
  const server = pikaServer(tls, { pages: join(here, '..', 'docs'), claude, ears: { listen: async b => b.toString() }, voice: { say: async (text, speaker) => { if (!text) throw new Error('x'); return Buffer.from(speaker + text); } } });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const call = (method, path, body, origin) => new Promise((resolve, reject) => {
    const q = request({ host: '127.0.0.1', port, servername: 'pika-test.local', ca, method, path, headers: { host: 'pika-test.local:8443', ...(origin && { origin }) } }, async r => {
      let text = '';
      for await (const c of r) text += c;
      resolve({ status: r.statusCode, text });
    });
    q.on('error', reject);
    q.end(body);
  });
  const mine = 'https://pika-test.local:8443';
  assert.match((await call('GET', '/')).text, /pika\.js/);
  assert.match(JSON.parse((await call('GET', '/api/version')).text).version, /^[0-9a-f]{12}$/);
  assert.equal((await call('GET', '/..%2fbrain%2fpersona.md')).status, 404);
  assert.equal((await call('GET', '/..%2fbrain%2fserver.mjs')).status, 404);
  const ask = async (value, origin = mine) => call('POST', '/api/ask', JSON.stringify(value), origin);
  assert.deepEqual(JSON.parse((await call('POST', '/api/hear', 'привет', mine)).text), { heard: 'привет' });
  assert.deepEqual((await ask({ text: 'привет', wheels: true })).text.trim().split('\n').map(l => JSON.parse(l)), [{ mood: 'curious', moves: [] }, { say: '1: привет, ключ нет' }, { done: true, moves: [] }]);
  assert.match((await ask({ text: 'привет' })).text, /не подключены[^]*привет/);
  assert.match((await ask({ text: 'ой', wheels: true, ahead: 30, cut: true })).text, /до него 30 см[^]*Друг перебил [^]*ой/);
  assert.match((await ask({ text: 'ой', wheels: true, lost: true })).text, /связь с колёсами оборвалась/);
  assert.match((await ask({ text: 'ой', wheels: true, doing: true })).text, /выполняешь программу/);
  const picture = Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString('base64');
  assert.match((await ask({ text: 'что это', wheels: true, eyes: true, picture })).text, /пришёл снимок[^]*что это \+ image\/jpeg \/9j\/4A==/);
  assert.match((await ask({ looked: true, wheels: true, eyes: true, picture })).text, /Ты посмотрел[^]*image\/jpeg/);
  assert.match((await ask({ looked: true, wheels: true, eyes: false })).text, /снимка нет[^]*Камера сейчас закрыта/);
  for (const wrong of ['iVBORw0KGgo=', 5, { a: 1 }, 'https://evil.example/a.jpg']) assert.equal((await ask({ text: 'что это', picture: wrong })).status, 400);
  assert.equal((await ask({ picture })).status, 400);
  assert.equal((await ask({ text: 'x' }, 'https://evil.example')).status, 403);
  assert.equal((await call('POST', '/api/hear', 'x')).status, 403);
  assert.equal((await ask({ text: ' ' })).status, 400);
  assert.equal((await ask({ text: 'умри', wheels: true })).status, 502);
  assert.equal((await call('POST', '/api/voice', '{"text":"да","speaker":"baya"}', mine)).text, 'bayaда');
  assert.equal((await call('POST', '/api/voice', '{"text":"да"}', 'https://evil.example')).status, 403);
  assert.equal((await call('POST', '/api/voice', 'мусор', mine)).status, 400);
  assert.equal((await call('POST', '/api/voice', 'null', mine)).status, 502);
  // The phone hangs up in the middle of a tale; the next question must not wait for its end.
  await new Promise(resolve => {
    const q = request({ host: '127.0.0.1', port, servername: 'pika-test.local', ca, method: 'POST', path: '/api/ask', headers: { host: 'pika-test.local:8443', origin: mine } }, r => {
      r.on('error', () => {});
      r.once('data', () => { q.destroy(); resolve(); });
    });
    q.on('error', () => {});
    q.end('{"text":"сказка","wheels":true}');
  });
  assert.match((await ask({ text: 'дальше', wheels: true })).text, /дальше, ключ/);
  claude.stop(); server.close(); server.closeAllConnections();
});
