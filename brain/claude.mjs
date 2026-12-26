// Talks to the ordinary Claude Code program on this computer, signed in with
// its owner's own plan. One process stays open, so Pika remembers the talk.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export const MOODS = ['happy', 'sad', 'surprised', 'sleepy', 'love', 'curious', 'grumpy'];

export const MOVES = ['forward', 'back', 'left', 'right', 'spin', 'spinleft', 'nod', 'wiggle', 'dance'];

// "{forward 2, spin}" becomes a list of moves; anything unknown is left out.
export function parseMoves(text) {
  return [...text.matchAll(/\{([^}]*)\}/g)].flatMap(m => m[1].split(',')).flatMap(part => {
    const [move, ...rest] = part.trim().toLowerCase().split(/\s+/);
    const times = rest.find(w => /^\d+$/.test(w)), speed = rest.find(w => w === 'fast' || w === 'slow');
    return MOVES.includes(move) ? [{ move, ...(speed && { speed }), times: Math.min(30, Math.max(1, Math.round(Number(times)) || 1)) }] : [];
  }).slice(0, 8);
}

const clean = text => text.replace(/\{[^}]*\}|\[\w+\]/g, '').replace(/[*_#`]/g, '').replace(/ {2,}/g, ' ').trim();

// Cuts an answer that is still being written into the mood with the moves, and then
// whole sentences, so Pika can begin to speak before the end.
export class Sentences {
  text = ''; headed = false;
  push(more) {
    this.text += more;
    const out = [];
    if (!this.headed) {
      const head = /^\s*(?:\[\w+\]\s*|\{[^}]*\}\s*)*(?=[^\s[{])/.exec(this.text);
      if (!head) return out;
      out.push(this.head(head[0]));
      this.text = this.text.slice(head[0].length);
    }
    for (let m; (m = /^[^]*?[.!?…]+["»)]*\s+/.exec(this.text));) {
      if (m[0].lastIndexOf('{') > m[0].lastIndexOf('}')) break;
      this.text = this.text.slice(m[0].length);
      if (clean(m[0])) out.push({ say: clean(m[0]) });
    }
    return out;
  }
  head(text) {
    this.headed = true;
    const { mood, moves } = parseReply(text);
    return { mood, moves };
  }
  end() {
    const out = this.headed ? [] : [this.head(this.text)];
    if (clean(this.text)) out.push({ say: clean(this.text) });
    this.text = '';
    return out;
  }
}

export function parseReply(text) {
  const m = /^\s*\[(\w+)\]\s*/.exec(text);
  const mood = m && MOODS.includes(m[1]) ? m[1] : 'happy';
  const say = clean(m ? text.slice(m[0].length) : text);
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
      '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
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
      if (this.waiter?.child !== child) return;
      const delta = event.type === 'stream_event' && event.event?.delta;
      if (delta?.type === 'text_delta') this.waiter.write(delta.text);
      if (event.type !== 'result') return;
      if (event.is_error || typeof event.result !== 'string') this.waiter.reject(new Error(event.result || event.subtype));
      else this.waiter.resolve(event.result);
    });
  }

  // `write` gets the answer piece by piece, while Claude is still writing it.
  ask(text, write = () => {}) {
    const turn = this.queue.then(() => this.turn(text, write));
    this.queue = turn.catch(() => {});
    return turn;
  }

  async turn(text, write) {
    if (!this.child) this.start();
    const { child } = this;
    let timer, pieces = 0;
    try {
      const reply = await new Promise((resolve, reject) => {
        this.waiter = { child, resolve, reject, write: piece => { pieces++; write(piece); } };
        timer = setTimeout(() => { child.kill(); reject(new Error('Claude Code took too long')); }, this.timeout);
        child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } }) + '\n');
      });
      if (!pieces) write(reply);
      return parseReply(reply);
    } finally {
      clearTimeout(timer);
      this.waiter = null;
    }
  }

  stop() { this.child?.kill(); }
}
