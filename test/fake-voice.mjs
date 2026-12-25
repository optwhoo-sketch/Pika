// Stands in for voice.py: the "sound" is just the speaker and the text.
import { createInterface } from 'node:readline';
for await (const line of createInterface({ input: process.stdin })) {
  const { text, speaker, rate } = JSON.parse(line);
  if (text === 'умри') process.exit(1);
  const sound = Buffer.from(text === 'плохо' ? '' : `${speaker} ${rate}: ${text}`);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(sound.length);
  process.stdout.write(Buffer.concat([size, sound]));
}
