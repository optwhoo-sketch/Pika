// Talks to the ordinary Claude Code program on this computer, signed in with
// its owner's own plan. One process stays open, so Pika remembers the talk.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';

export const MOODS = ['happy', 'sad', 'surprised', 'sleepy', 'love', 'curious', 'grumpy'];

export const MOVES = ['forward', 'back', 'left', 'right', 'spin', 'spinleft', 'nod', 'wiggle', 'dance'];

const MOST = 60, DEEPEST = 6; // steps in one program, blocks inside blocks
const OPPOSITE = { forward: 'back', back: 'forward', left: 'right', right: 'left', spin: 'spinleft', spinleft: 'spin' };
const amount = (word, least, most, otherwise) => {
  const n = parseFloat(word);
  return Number.isFinite(n) ? Math.min(most, Math.max(least, n)) : otherwise;
};

// Turns the small language of persona.md into a program for the phone (see play in docs/moves.js):
// "forever (forward wall, right 1)" becomes [{ forever: true, body: [...] }]. It is only data, never
// code to run, and anything unknown is left out.
export function parseProgram(text) {
  const words = text.match(/«[^»]*»?|"[^"]*"?|[(),]|[^\s(),«"]+/g) ?? [];
  let at = 0, count = 0;
  const is = word => words[at]?.toLowerCase() === word;
  const block = depth => {
    if (!is('(')) return [];
    at++;
    const all = list(depth + 1);
    if (is(')')) at++;
    return all;
  };
  function list(depth) {
    const all = [];
    while (at < words.length && !is(')')) {
      if (is(',')) { at++; continue; }
      const node = one(depth);
      if (node && depth <= DEEPEST && ++count <= MOST) all.push(node);
    }
    return all;
  }
  function one(depth) {
    const word = words[at++].toLowerCase(), args = [];
    if (word === '(') { at--; return { repeat: 1, body: block(depth) }; }
    while (at < words.length && !/^[(),«"]/.test(words[at])) args.push(words[at++].toLowerCase());
    const number = args.find(a => /^-?\d/.test(a));
    if (word === 'forever' || word === 'repeat') {
      const body = block(depth);
      if (!body.length) return null;
      return word === 'forever' ? { forever: true, body } : { repeat: Math.round(amount(number, 1, 100, 2)), body };
    }
    if (word === 'until') {
      const body = block(depth);
      return body.length ? { untilWall: amount(number, 12, 150, 30), body } : null;
    }
    if (word === 'if') {
      const then = block(depth);
      // A comma before "else" is an easy slip.
      if (is(',') && words[at + 1]?.toLowerCase() === 'else') at++;
      if (is('else')) at++; else return { near: amount(number, 5, 150, 40), then, else: [] };
      return { near: amount(number, 5, 150, 40), then, else: block(depth) };
    }
    if (word === 'either') {
      const either = [block(depth)];
      while (is('or')) { at++; either.push(block(depth)); }
      return { either };
    }
    if (word === 'wait') return { wait: amount(number, 0.1, 60, 1) };
    if (word === 'say') {
      const said = /^[«"]/.test(words[at] ?? '') ? words[at++].replace(/[«»"]/g, '').trim().slice(0, 200) : '';
      return said ? { say: said } : null;
    }
    if (word === 'stop') return { stop: true };
    if (word === 'look') return { look: true };
    if (!MOVES.includes(word) || Number(number) === 0) return null;
    const speed = args.find(a => a === 'fast' || a === 'slow');
    if (word === 'forward' && args.includes('wall')) return { move: word, times: 1, until: amount(number, 12, 150, 20), ...(speed && { speed }) };
    // "right -1" is a turn to the left.
    const other = number?.startsWith('-') && OPPOSITE[word];
    return { move: other || word, ...(speed && { speed }), times: amount(number?.replace('-', ''), 0.1, 30, 1) };
  }
  const all = [];
  while (at < words.length) { all.push(...list(0)); at++; } // a stray ")" does not end the program
  return all;
}

export function parseMoves(text) {
  const all = [...text.matchAll(/\{([^}]*)\}/g)].flatMap(m => parseProgram(m[1]));
  // A stop at the very start is for the old program, not for this one.
  while (all[0]?.stop) all.shift();
  return all;
}
// A program as Claude wrote it, for the log.
const written = text => [...text.matchAll(/\{[^}]*\}/g)].map(m => m[0].replace(/\s+/g, ' ')).join(' ');
// An order to stand still, which is not the same as no order at all.
const stops = text => /\{\s*stop\s*\}/i.test(text);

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
    const { mood, moves, stop } = parseReply(text);
    return { mood, moves, ...(stop && { stop }) };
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
  // Sometimes Claude corrects itself and starts again, with a new mood and program. The last one counts.
  const starts = [...text.matchAll(/\[\w+\]\s*\{/g)], again = starts.length > 1;
  const order = again ? text.slice(starts.at(-1).index) : text;
  return { say, mood, moves: parseMoves(order), ...(again && { again }), ...(stops(order) && { stop: true }), ...(text.includes('{') && { program: written(text) }) };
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
      if (event.type === 'stream_event' || event.subtype === 'init') this.waiter.begins();
      const delta = event.type === 'stream_event' && event.event?.delta;
      if (delta?.type === 'text_delta') this.waiter.write(delta.text);
      if (event.type !== 'result') return;
      if (event.is_error || typeof event.result !== 'string') this.waiter.reject(new Error(event.result || event.subtype));
      else this.waiter.resolve(event.result);
    });
  }

  // `write` gets the answer piece by piece, while Claude is still writing it. An aborted
  // `signal` drops the answer at once, so that the next words don't wait for its end.
  // `picture` is a photo of what Pika sees, as base64 JPEG.
  ask(text, write = () => {}, signal, picture) {
    const turn = this.queue.then(() => this.turn(text, write, signal, picture));
    this.queue = turn.catch(() => {});
    return turn;
  }

  async turn(text, write, signal, picture) {
    signal?.throwIfAborted();
    const content = [{ type: 'text', text }];
    if (picture) content.unshift({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: picture } });
    if (!this.child) this.start();
    const { child } = this;
    let timer, interrupt, begun = false, pieces = 0;
    // An interrupt sent before Claude has taken up the words would be lost, so it waits for that.
    const begins = () => {
      if (begun) return;
      begun = true;
      if (signal?.aborted) interrupt();
    };
    try {
      const reply = await new Promise((resolve, reject) => {
        this.waiter = { child, resolve, reject, write: piece => { pieces++; write(piece); }, begins };
        const limit = ms => {
          timer = setTimeout(() => {
            // It takes a moment to die, and the next turn must not talk to it any more.
            if (this.child === child) this.child = null;
            child.kill();
            reject(new Error('Claude Code took too long'));
          }, ms);
        };
        limit(this.timeout);
        child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
        // The turn still ends with a result of its own; only then may the next one begin.
        interrupt = () => {
          if (!begun) return;
          child.stdin.write(JSON.stringify({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'interrupt' } }) + '\n');
          clearTimeout(timer);
          limit(3000);
        };
        signal?.addEventListener('abort', interrupt, { once: true });
      });
      signal?.throwIfAborted();
      if (!pieces) write(reply);
      return parseReply(reply);
    } catch (e) {
      signal?.throwIfAborted();
      throw e;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', interrupt);
      this.waiter = null;
    }
  }

  stop() { this.child?.kill(); }
}
