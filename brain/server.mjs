import { createServer as createHttps } from 'node:https';
import { createServer as createHttp } from 'node:http';
import { Sentences } from './claude.mjs';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const MAX_BODY = 1_200_000; // more than 30 seconds of 16 kHz speech, or a photo

async function body(request) {
  const parts = [];
  let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size > MAX_BODY) throw Object.assign(new Error('too long'), { status: 413 });
    parts.push(part);
  }
  return Buffer.concat(parts);
}

// What Pika's body feels, put before the friend's words.
function feelings({ wheels, ahead, cut, lost, doing, eyes, looked, picture }) {
  const all = [];
  if (looked) all.push(picture ? 'Ты посмотрел. На снимке то, что сейчас перед тобой.' : 'Ты попробовал посмотреть, но снимка нет.');
  else if (picture) all.push('Вместе со словами пришёл снимок того, что сейчас перед тобой.');
  if (eyes === false) all.push('Камера сейчас закрыта.');
  if (doing) all.push('Ты прямо сейчас выполняешь программу, которую написал раньше.');
  if (lost) all.push('Недавно связь с колёсами оборвалась, может быть прямо на ходу. Где ты остановился и врезался ли, ты не знаешь.');
  if (!wheels) all.push('Колёса сейчас не подключены.');
  if (wheels && ahead > 0 && ahead < 60) all.push(`Спереди препятствие, до него ${Math.round(ahead)} см.`);
  if (cut) all.push('Друг перебил тебя, и ты замолчал на полуслове.');
  return all.length ? `(${all.join(' ')}) ` : '';
}

// Only a real JPEG goes on to Claude.
const isPhoto = picture => typeof picture === 'string' && /^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(picture);

// Changes whenever a page file does, so an open page can tell that it is old.
async function version(pages) {
  const hash = createHash('sha256');
  for (const name of (await readdir(pages)).sort()) if (TYPES[extname(name)]) hash.update(name).update(await readFile(join(pages, name)));
  return hash.digest('hex').slice(0, 12);
}

export function handler({ pages, claude, ears, voice }) {
  return async (request, response) => {
    const send = (status, value) => {
      response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      response.end(JSON.stringify(value));
    };
    try {
      const url = new URL(request.url, 'https://pika');
      const path = decodeURIComponent(url.pathname);
      if (['/api/hear', '/api/ask', '/api/voice'].includes(path)) {
        if (request.method !== 'POST') return send(405, { error: 'method' });
        // Only Pika's own page may talk to the brain, not other sites open in a browser.
        if (request.headers.origin !== `https://${request.headers.host}`) return send(403, { error: 'origin' });
        if (path === '/api/hear') {
          const heard = await ears.listen(await body(request));
          const note = (url.searchParams.get('note') ?? '').replace(/[^\w.,=/ -]/g, '').slice(0, 80);
          if (note) console.log(`Во время речи или езды (${note}):`, heard || 'не слова');
          return send(200, { heard });
        }
        let ask;
        try { ask = JSON.parse(await body(request)); } catch (e) { return send(e.status ?? 400, { error: 'json' }); }
        if (path === '/api/voice') {
          const sound = await voice.say(ask?.text, ask?.speaker, ask?.rate);
          response.writeHead(200, { 'content-type': 'audio/wav', 'cache-control': 'no-store' });
          return response.end(sound);
        }
        // Words from a friend, or a look that Pika's own program took, without any words.
        const text = typeof ask?.text === 'string' ? ask.text.trim().slice(0, 1000) : '';
        if (!text && !ask?.looked) return send(400, { error: 'text' });
        if (ask.picture && !isPhoto(ask.picture)) return send(400, { error: 'picture' });
        const times = Array.isArray(ask.times) ? ask.times.slice(0, 3).map(Number) : [];
        if (times.length === 3 && times.every(Number.isFinite)) console.log(`Прошлый ответ, секунды от конца слов: понял ${times[0]}, придумал ${times[1]}, заговорил ${times[2]}`);
        const moved = String(ask.moved ?? '').replace(/[^\w.,:= -]/g, '').slice(0, 800);
        if (moved) console.log('Колёса:', moved);
        console.log(text ? `Друг: ${text}` : 'Пика смотрит', ask.picture ? `(снимок ${Math.round(ask.picture.length * 0.75 / 1024)} КБ)` : '');
        // One JSON line each: the mood and moves, then every sentence as soon as it is written.
        const sentences = new Sentences();
        const lines = all => {
          if (!all.length || response.destroyed) return;
          if (!response.headersSent) response.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
          response.write(all.map(v => JSON.stringify(v) + '\n').join(''));
        };
        // The phone hangs up when new words replace this answer.
        const gone = new AbortController();
        response.on('close', () => { if (!response.writableFinished) gone.abort(); });
        const began = performance.now(), since = () => ((performance.now() - began) / 1000).toFixed(2);
        let first;
        const reply = await claude.ask(feelings(ask) + text, piece => {
          const ready = sentences.push(piece);
          if (ready.some(line => line.say)) first ??= since();
          lines(ready);
        }, gone.signal, ask.picture).catch(e => {
          if (!gone.signal.aborted) throw e;
          console.log(`Ответ перебили, Claude освободился через ${since()} с после вопроса`);
        });
        if (!reply) return;
        console.log(`Claude в ${new Date().toTimeString().slice(0, 8)}: первая фраза ${first ?? since()} с, весь ответ ${since()} с`);
        console.log(`Пика [${reply.mood}]:`, reply.say, reply.program ?? '');
        lines([...sentences.end(), { done: true, moves: reply.moves, ...(reply.stop && { stop: true }), ...(reply.again && { again: true }) }]);
        return response.end();
      }
      if (path === '/api/version') return send(200, { version: await version(pages) });
      const file = normalize(join(pages, path.endsWith('/') ? path + 'index.html' : path));
      if (!file.startsWith(pages + sep) || !TYPES[extname(file)]) return send(404, { error: 'not_found' });
      const content = await readFile(file).catch(() => null);
      if (!content) return send(404, { error: 'not_found' });
      response.writeHead(200, { 'content-type': TYPES[extname(file)], 'cache-control': 'no-cache' });
      response.end(content);
    } catch (e) {
      console.error('Ошибка:', e.message);
      if (response.headersSent) response.destroy(); // the phone sees that the answer broke off
      else send(e.status ?? 502, { error: 'failed' });
    }
  };
}

export const pikaServer = (tls, parts) => createHttps({ key: tls.key, cert: tls.cert }, handler(parts));

// A plain http page that hands the phone the certificate, needed once.
export const welcomeServer = (authority, address) => createHttp((request, response) => {
  if (request.url === '/pika.cer') {
    response.writeHead(200, { 'content-type': 'application/x-x509-ca-cert' });
    return response.end(authority);
  }
  response.writeHead(200, { 'content-type': TYPES['.html'] });
  response.end(`<!DOCTYPE html><html lang="ru"><meta name="viewport" content="width=device-width"><title>Знакомство с Пикой</title>
<body style="font:19px/1.5 system-ui;max-width:32em;margin:auto;padding:24px;background:#ffd84d;color:#33260a">
<h1>Знакомим айфон с Пикой</h1><ol>
<li><a href="/pika.cer">Скачай сертификат</a> и нажми «Разрешить».</li>
<li>Настройки → «Профиль загружен» → Установить.</li>
<li>Настройки → Основные → Об этом устройстве → Доверие сертификатам → включи Pika.</li>
<li>Открой в Bluefy адрес<br><b>${address}</b></li></ol>`);
});
