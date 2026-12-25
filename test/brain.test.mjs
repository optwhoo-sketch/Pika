import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { certificate } from '../brain/certificate.mjs';
import { Claude, parseReply } from '../brain/claude.mjs';
import { cleanSpeech, steps } from '../brain/ears.mjs';
import { pikaServer } from '../brain/server.mjs';
import { speakable, Voice } from '../brain/voice.mjs';
import { movement, nerves } from '../docs/sight.js';
import { detector, resample, wav } from '../docs/hearing.js';

const here = dirname(fileURLToPath(import.meta.url));
const fake = () => new Claude({ command: join(here, 'fake-claude.mjs'), persona: 'тест', cwd: tmpdir() });

test('reads the mood tag', () => {
  assert.deepEqual(parseReply('[sad] Ой, *беда*'), { say: 'Ой, беда', mood: 'sad' });
  assert.deepEqual(parseReply('Привет'), { say: 'Привет', mood: 'happy' });
  assert.equal(parseReply('[unknown] Да').say, 'Да');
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

test('a missing Claude Code is an error, not a hang', async () => {
  await assert.rejects(new Claude({ command: '/no/such', persona: '', cwd: tmpdir() }).ask('а'), /ENOENT/);
});

test('hears one phrase and ignores silence and clicks', () => {
  const run = (...parts) => {
    const decide = detector();
    for (const [level, seconds] of parts) for (let t = 0; t < seconds; t += 0.05) {
      const s = decide(level, 0.05);
      if (s === 'done' || s === 'nothing') return s;
    }
    return 'waiting';
  };
  assert.equal(run([0.003, 1], [0.1, 1], [0.003, 2]), 'done');
  assert.equal(run([0.003, 20]), 'nothing');
  assert.equal(run([0.003, 1], [0.1, 0.15], [0.003, 2]), 'nothing');
  assert.equal(run([0.003, 1], [0.1, 0.6], [0.003, 0.7], [0.1, 0.6], [0.003, 0.7]), 'waiting');
});

test('is startled by a sudden change after calm, not by a game or by light', () => {
  const run = parts => {
    const startled = nerves();
    let jumps = 0;
    for (const [area, seconds] of parts) for (let t = 0; t < seconds; t += 0.08) jumps += startled(area, 0.08);
    return jumps;
  };
  assert.equal(run([[0.01, 2], [0.4, 0.3]]), 1);
  assert.equal(run([[0.1, 5], [0.4, 0.3]]), 0);
  assert.equal(run([[0.01, 0.5], [0.4, 0.3]]), 0);
  assert.equal(run([[0.01, 2], [0.4, 0.3], [0.01, 2], [0.4, 0.3]]), 1);
  assert.equal(run([[0.01, 2], [0.4, 0.3], [0.01, 12], [0.4, 0.3]]), 2);

  const dark = new Uint8Array(64 * 48).fill(40), light = new Uint8Array(64 * 48).fill(120);
  assert.equal(movement(dark, light).area, 0);
  const hand = dark.map((v, i) => i % 64 >= 48 ? 200 : v);
  const m = movement(dark, hand);
  assert.equal(m.area, 0.25);
  assert.ok(m.x > 0.6 && Math.abs(m.y) < 0.01);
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
  const call = async (method, path, body, origin) => {
    const whole = new Response(body);
    const type = whole.headers.get('content-type'), data = Buffer.from(await whole.arrayBuffer());
    return new Promise((resolve, reject) => {
    const q = request({ host: '127.0.0.1', port, servername: 'pika-test.local', ca, method, path, headers: { host: 'pika-test.local:8443', ...(type && { 'content-type': type }), ...(origin && { origin }) } }, async r => {
      let text = '';
      for await (const c of r) text += c;
      resolve({ status: r.statusCode, text });
    });
    q.on('error', reject);
    q.end(data);
    });
  };
  const talk = parts => {
    const form = new FormData();
    for (const name in parts) form.set(name, new Blob([parts[name]]), name);
    return form;
  };
  const photo = Buffer.from([0xff, 0xd8, 0xff]);
  const mine = 'https://pika-test.local:8443';
  assert.match((await call('GET', '/')).text, /pika\.js/);
  assert.equal((await call('GET', '/..%2fbrain%2fpersona.md')).status, 404);
  assert.equal((await call('GET', '/..%2fbrain%2fserver.mjs')).status, 404);
  assert.deepEqual(JSON.parse((await call('POST', '/api/talk', talk({ sound: 'привет' }), mine)).text), { heard: 'привет', say: '1: привет, ключ нет', mood: 'curious' });
  assert.equal(JSON.parse((await call('POST', '/api/talk', talk({ sound: 'смотри', picture: photo }), mine)).text).say, '2: смотри + снимок 3, ключ нет');
  assert.match(JSON.parse((await call('POST', '/api/talk', talk({ picture: photo }), mine)).text).say, /вздрогнул.*снимок 3/);
  assert.deepEqual(JSON.parse((await call('POST', '/api/talk', talk({ sound: '', picture: photo }), mine)).text), { heard: '' });
  assert.equal((await call('POST', '/api/talk', talk({ picture: 'не фото' }), mine)).status, 400);
  assert.equal((await call('POST', '/api/talk', 'мусор', mine)).status, 400);
  assert.equal((await call('POST', '/api/talk', 'x', 'https://evil.example')).status, 403);
  assert.equal((await call('POST', '/api/talk', 'x')).status, 403);
  assert.equal((await call('POST', '/api/talk', talk({ sound: 'умри' }), mine)).status, 502);
  assert.equal((await call('POST', '/api/voice', '{"text":"да","speaker":"baya"}', mine)).text, 'bayaда');
  assert.equal((await call('POST', '/api/voice', '{"text":"да"}', 'https://evil.example')).status, 403);
  assert.equal((await call('POST', '/api/voice', 'мусор', mine)).status, 400);
  assert.equal((await call('POST', '/api/voice', 'null', mine)).status, 502);
  claude.stop(); server.close(); server.closeAllConnections();
});
