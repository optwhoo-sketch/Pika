#!/usr/bin/env node
// Stands in for Claude Code in tests: same input and output lines.
import { createInterface } from 'node:readline';
let turn = 0;
createInterface({ input: process.stdin }).on('line', line => {
  const text = JSON.parse(line).message.content[0].text;
  if (text === 'умри') process.exit(3);
  const out = o => console.log(JSON.stringify(o));
  if (!turn++) out({ type: 'system', subtype: 'init' });
  if (text === 'лимит') return out({ type: 'result', subtype: 'success', is_error: true, result: 'limit reached' });
  out({ type: 'assistant', message: {} });
  const result = `[curious] ${turn}: ${text}, ключ ${process.env.ANTHROPIC_API_KEY ?? 'нет'}`;
  for (const piece of result.match(/[^]{1,7}/g)) out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: piece } } });
  out({ type: 'result', subtype: 'success', is_error: false, result });
});
