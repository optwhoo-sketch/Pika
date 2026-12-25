import { createServer as createHttps } from 'node:https';
import { createServer as createHttp } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const MAX_BODY = 1_600_000; // more than 30 seconds of 16 kHz speech and a photo
const STARTLED = '(Ты вздрогнул и ойкнул: перед тобой вдруг что-то появилось или резко шевельнулось. На снимке то, что видно теперь. Скажи одну короткую фразу о том, что это оказалось.)';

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

// The phone sends a form with the sound, the photo, or both.
async function form(request) {
  const data = await body(request);
  let fields;
  try {
    fields = await new Response(data, { headers: { 'content-type': request.headers['content-type'] ?? '' } }).formData();
  } catch { throw Object.assign(new Error('not a form'), { status: 400 }); }
  const file = async name => {
    const f = fields.get(name);
    return f && typeof f !== 'string' ? Buffer.from(await f.arrayBuffer()) : null;
  };
  const [sound, picture] = [await file('sound'), await file('picture')];
  if (!sound && !picture || picture && !picture.subarray(0, 2).equals(Buffer.from([0xff, 0xd8]))) throw Object.assign(new Error('bad form'), { status: 400 });
  return { sound, picture };
}

export function handler({ pages, claude, ears, voice }) {
  return async (request, response) => {
    const send = (status, value) => {
      response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      response.end(JSON.stringify(value));
    };
    try {
      const path = decodeURIComponent(new URL(request.url, 'https://pika').pathname);
      if (path === '/api/talk' || path === '/api/voice') {
        if (request.method !== 'POST') return send(405, { error: 'method' });
        // Only Pika's own page may talk to the brain, not other sites open in a browser.
        if (request.headers.origin !== `https://${request.headers.host}`) return send(403, { error: 'origin' });
        if (path === '/api/voice') {
          let ask;
          try { ask = JSON.parse(await body(request)); } catch (e) { return send(e.status ?? 400, { error: 'json' }); }
          const sound = await voice.say(ask?.text, ask?.speaker, ask?.rate);
          response.writeHead(200, { 'content-type': 'audio/wav', 'cache-control': 'no-store' });
          return response.end(sound);
        }
        const { sound, picture } = await form(request);
        const heard = sound ? await ears.listen(sound) : '';
        if (sound && !heard) return send(200, { heard: '' });
        console.log(sound ? `Друг: ${heard}` : 'Пика вздрогнул');
        const reply = await claude.ask(heard || STARTLED, picture);
        console.log(`Пика [${reply.mood}]:`, reply.say);
        return send(200, { heard, ...reply });
      }
      const file = normalize(join(pages, path.endsWith('/') ? path + 'index.html' : path));
      if (!file.startsWith(pages + sep) || !TYPES[extname(file)]) return send(404, { error: 'not_found' });
      const content = await readFile(file).catch(() => null);
      if (!content) return send(404, { error: 'not_found' });
      response.writeHead(200, { 'content-type': TYPES[extname(file)], 'cache-control': 'no-cache' });
      response.end(content);
    } catch (e) {
      console.error('Ошибка:', e.message);
      if (!response.headersSent) send(e.status ?? 502, { error: 'failed' });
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
