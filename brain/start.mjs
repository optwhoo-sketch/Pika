// Run on the Mac: node brain/start.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { availableParallelism, homedir, hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { certificate } from './certificate.mjs';
import { Claude } from './claude.mjs';
import { Ears } from './ears.mjs';
import { Voice } from './voice.mjs';
import { pikaServer, welcomeServer } from './server.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const home = join(homedir(), '.pika'); // the model, the certificate and an empty room for Claude
const room = join(home, 'room');
mkdirSync(room, { recursive: true, mode: 0o700 });

// An Intel Mac needs the small model without the graphics card; with it, or with
// the large model, a phrase takes 3 to 25 seconds instead of under one.
const intel = process.arch === 'x64';
const model = join(home, 'models', intel ? 'ggml-small-q5_1.bin' : 'ggml-large-v3-turbo-q5_0.bin');
const built = join(home, 'whisper.cpp', 'build', 'bin', 'whisper-server');
if (!existsSync(model)) {
  console.error(`Нет модели для слуха: ${model}. Как её скачать, написано в brain/README.md.`);
  process.exit(1);
}

let name = hostname().replace(/\.local$/, '');
if (process.platform === 'darwin') name = execFileSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' }).trim();
const host = `${name}.local`.toLowerCase();
const address = `https://${host}:8443/`;

const claude = new Claude({ persona: readFileSync(join(here, 'persona.md'), 'utf8'), model: process.env.PIKA_MODEL ?? 'sonnet', cwd: room });
const ears = new Ears({
  model,
  command: existsSync(built) ? built : 'whisper-server',
  gpu: !intel,
  threads: intel ? Math.max(2, Math.floor(availableParallelism() / 2)) : 4,
});
const python = join(home, 'voices', 'venv', 'bin', 'python');
const speech = join(home, 'voices', 'v5_6_ru.pt');
const canSpeak = existsSync(python) && existsSync(speech);
if (!canSpeak) console.error('Голос не установлен (см. brain/README.md), Пика будет говорить голосом телефона.');
const voice = new Voice({ command: python, env: { PIKA_VOICE_MODEL: speech } });
const tls = certificate(join(home, 'certificate'), host);

ears.start();
claude.start();
if (canSpeak) voice.start();
pikaServer(tls, { pages: join(here, '..', 'docs'), claude, ears, voice }).listen(8443, () => console.log(`Пика живёт тут: ${address}`));
welcomeServer(tls.authority, address).listen(8080, () => console.log(`Первое знакомство, в Safari на айфоне: http://${host}:8080/`));

// Keep the Mac awake while Pika is running.
if (process.platform === 'darwin') (await import('node:child_process')).spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { claude.stop(); ears.stop(); voice.stop(); process.exit(0); });
