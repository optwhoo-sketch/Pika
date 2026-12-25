#!/usr/bin/env node
// Stands in for Claude Code in tests: same input and output lines.
import { createInterface } from 'node:readline';
let turn = 0;
createInterface({ input: process.stdin }).on('line', line => {
  const { content } = JSON.parse(line).message;
  const picture = content.find(c => c.type === 'image');
  const text = content.find(c => c.type === 'text').text + (picture ? ` + снимок ${Buffer.from(picture.source.data, 'base64').length}` : '');
  if (text === 'умри') process.exit(3);
  const out = o => console.log(JSON.stringify(o));
  if (!turn++) out({ type: 'system', subtype: 'init' });
  if (text === 'лимит') return out({ type: 'result', subtype: 'success', is_error: true, result: 'limit reached' });
  out({ type: 'assistant', message: {} });
  out({ type: 'result', subtype: 'success', is_error: false, result: `[curious] ${turn}: ${text}, ключ ${process.env.ANTHROPIC_API_KEY ?? 'нет'}` });
});
