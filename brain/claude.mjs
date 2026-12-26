// Talks to the ordinary Claude Code program on this computer, signed in with
// its owner's own plan. One process stays open, so Pika remembers the talk.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export const MOODS = ['happy', 'sad', 'surprised', 'sleepy', 'love', 'curious', 'grumpy'];

export const MOVES = ['forward', 'back', 'left', 'right', 'spin', 'nod', 'wiggle', 'dance'];

// "{forward 2, spin}" becomes a list of moves; anything unknown is left out.
export function parseMoves(text) {
  return [...text.matchAll(/\{([^}]*)\}/g)].flatMap(m => m[1].split(',')).flatMap(part => {
    const [move, times] = part.trim().toLowerCase().split(/\s+/);
    return MOVES.includes(move) ? [{ move, times: Math.min(30, Math.max(1, Math.round(Number(times)) || 1)) }] : [];
  }).slice(0, 8);
}

export function parseReply(text) {
  const m = /^\s*\[(\w+)\]\s*/.exec(text);
  const mood = m && MOODS.includes(m[1]) ? m[1] : 'happy';
  const say = (m ? text.slice(m[0].length) : text).replace(/\{[^}]*\}|\[\w+\]/g, '').replace(/[*_#`]/g, '').replace(/ {2,}/g, ' ').trim();
  return { say, mood, moves: parseMoves(text) };
}

export class Claude {
  constructor({ command = 'claude', persona, model = 'sonnet', cwd, timeout = 40_000 }) {
    Object.assign(this, { command, persona, model, cwd, timeout });
    this.queue = Promise.resolve();
  }

  start() {
    const env = { ...process.env };
    // With these set, Claude Code would bill the API instead of using the plan.
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
    // A child's words go in here, so Claude gets no tools, no files and no connectors.
    const child = spawn(this.command, [
      '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands',
      '--no-session-persistence', '--model', this.model, '--effort', 'low', '--system-prompt', this.persona,
    ], { cwd: this.cwd, env, stdio: ['pipe', 'pipe', 'inherit'] });
    this.child = child;
    const gone = error => {
      if (this.child === child) this.child = null;
      if (child === this.waiter?.child) this.waiter.reject(error);
    };
    child.on('error', gone);
    child.on('exit', code => gone(new Error(`Claude Code stopped (${code})`)));
    child.stdin.on('error', () => {});
    createInterface({ input: child.stdout }).on('line', line => {
      let event;
      try { event = JSON.parse(line); } catch { return; }
      if (event.type !== 'result' || this.waiter?.child !== child) return;
      if (event.is_error || typeof event.result !== 'string') this.waiter.reject(new Error(event.result || event.subtype));
      else this.waiter.resolve(event.result);
    });
  }

  ask(text) {
    const turn = this.queue.then(() => this.turn(text));
    this.queue = turn.catch(() => {});
    return turn;
  }

  async turn(text) {
    if (!this.child) this.start();
    const { child } = this;
    let timer;
    try {
      const reply = await new Promise((resolve, reject) => {
        this.waiter = { child, resolve, reject };
        timer = setTimeout(() => { child.kill(); reject(new Error('Claude Code took too long')); }, this.timeout);
        child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } }) + '\n');
      });
      return parseReply(reply);
    } finally {
      clearTimeout(timer);
      this.waiter = null;
    }
  }

  stop() { this.child?.kill(); }
}
