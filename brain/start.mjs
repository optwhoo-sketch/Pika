// Run on the Mac: node brain/start.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { certificate } from './certificate.mjs';
import { Claude } from './claude.mjs';
import { Ears } from './ears.mjs';
import { pikaServer, welcomeServer } from './server.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const home = join(homedir(), '.pika'); // the model, the certificate and an empty room for Claude
const room = join(home, 'room');
mkdirSync(room, { recursive: true, mode: 0o700 });

const model = join(home, 'whisper.bin');
if (!existsSync(model)) {
  console.error(`Нет модели для слуха: ${model}. Как её скачать, написано в brain/README.md.`);
  process.exit(1);
}

let name = hostname().replace(/\.local$/, '');
if (process.platform === 'darwin') name = execFileSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' }).trim();
const host = `${name}.local`.toLowerCase();
const address = `https://${host}:8443/`;

const claude = new Claude({ persona: readFileSync(join(here, 'persona.md'), 'utf8'), model: process.env.PIKA_MODEL ?? 'sonnet', cwd: room });
const ears = new Ears({ model });
const tls = certificate(join(home, 'certificate'), host);

ears.start();
claude.start();
pikaServer(tls, { pages: join(here, '..', 'docs'), claude, ears }).listen(8443, () => console.log(`Пика живёт тут: ${address}`));
welcomeServer(tls.authority, address).listen(8080, () => console.log(`Первое знакомство, в Safari на айфоне: http://${host}:8080/`));

// Keep the Mac awake while Pika is running.
if (process.platform === 'darwin') (await import('node:child_process')).spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { claude.stop(); ears.stop(); process.exit(0); });
