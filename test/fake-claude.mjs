#!/usr/bin/env node
// Stands in for Claude Code in tests: same input and output lines.
import { createInterface } from 'node:readline';
let turn = 0, slow = null;
createInterface({ input: process.stdin }).on('line', line => {
  const asked = JSON.parse(line);
  if (asked.type === 'control_request') {
    if (asked.request.subtype === 'interrupt' && slow) { slow(); slow = null; }
    return;
  }
  const { content } = asked.message, picture = content.find(c => c.type === 'image');
  const text = content.find(c => c.type === 'text').text + (picture ? ` + ${picture.source.media_type} ${picture.source.data}` : '');
  if (text === 'умри') process.exit(3);
  const out = o => console.log(JSON.stringify(o));
  // Like the real one, it is deaf to an interrupt until the turn has begun.
  if (text === 'рано') {
    turn++;
    return setTimeout(() => {
      slow = () => out({ type: 'result', subtype: 'error_during_execution', is_error: true });
      out({ type: 'system', subtype: 'init' });
    }, 100);
  }
  if (text === 'завис') return;
  if (!turn++) out({ type: 'system', subtype: 'init' });
  if (text === 'лимит') return out({ type: 'result', subtype: 'success', is_error: true, result: 'limit reached' });
  // A long answer that only an interrupt ends.
  if (text === 'сказка') {
    out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '[happy] Жил-был кот. И' } } });
    slow = () => out({ type: 'result', subtype: 'error_during_execution', is_error: true });
    return;
  }
  out({ type: 'assistant', message: {} });
  const result = `[curious] ${turn}: ${text}, ключ ${process.env.ANTHROPIC_API_KEY ?? 'нет'}`;
  for (const piece of result.match(/[^]{1,7}/g)) out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: piece } } });
  out({ type: 'result', subtype: 'success', is_error: false, result });
});
