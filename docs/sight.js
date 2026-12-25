// Pika's eyes. Everything here stays on the phone; a photo leaves it only
// through snapshot(), when Pika answers or gets startled.
const W = 64, H = 48, EVERY = 80; // a tiny picture is enough to notice movement

// Compares two small grey pictures: how much of the view changed, and where.
export function movement(before, now) {
  // The usual change is the whole view getting lighter or darker, not movement.
  const shift = Int16Array.from(now, (v, i) => v - before[i]).sort()[now.length >> 1];
  let count = 0, x = 0, y = 0;
  for (let i = 0; i < now.length; i++) {
    if (Math.abs(now[i] - before[i] - shift) < 22) continue;
    count++; x += i % W; y += Math.floor(i / W);
  }
  return { area: count / now.length, x: count ? x / count / (W - 1) * 2 - 1 : 0, y: count ? y / count / (H - 1) * 2 - 1 : 0 };
}

// Startled by a big sudden change after calm, not by a long lively game.
export function nerves() {
  let calm = 0, rest = 0;
  return (area, seconds) => {
    rest = Math.max(0, rest - seconds);
    if (area > 0.16 && calm >= 1 && !rest) { calm = 0; rest = 10; return true; }
    calm = area < 0.05 ? calm + seconds : 0;
    return false;
  };
}

const video = globalThis.document?.createElement('video');
let small, timer, blind = 0;

export const seeing = () => Boolean(video?.srcObject?.getVideoTracks().some(t => t.readyState === 'live'));
// Pika's own driving moves the whole view, so it must not scare itself.
export function ignore(ms) { blind = Math.max(blind, performance.now() + ms); }

export async function openEyes(stream) {
  closeEyes();
  video.muted = true;
  video.playsInline = true;
  video.className = 'sight';
  video.srcObject = stream;
  document.body.append(video); // Safari stops a video that is not on the page
  await video.play();
  small ??= Object.assign(document.createElement('canvas'), { width: W, height: H }).getContext('2d', { willReadFrequently: true });
  let before = null, last = performance.now();
  const startled = nerves();
  ignore(1500); // the camera adjusts its brightness at first
  timer = setInterval(() => {
    const time = performance.now(), seconds = Math.min(0.5, (time - last) / 1000);
    last = time;
    if (video.readyState < 2 || document.hidden || time < blind) { before = null; return; }
    small.drawImage(video, 0, 0, W, H);
    const { data } = small.getImageData(0, 0, W, H);
    const now = Uint8Array.from({ length: W * H }, (_, i) => (data[i * 4] * 3 + data[i * 4 + 1] * 6 + data[i * 4 + 2]) / 10);
    if (before) {
      const m = movement(before, now);
      // The front camera faces you, so its left is your right.
      if (m.area > 0.01) dispatchEvent(new CustomEvent('glance', { detail: { x: -m.x, y: m.y } }));
      if (startled(m.area, seconds)) dispatchEvent(new Event('startle'));
    }
    before = now;
  }, EVERY);
}

export function closeEyes() {
  clearInterval(timer);
  video.srcObject?.getTracks().forEach(t => t.stop());
  video.srcObject = null;
  video.remove();
}

// One photo for Claude, or null when the eyes are closed.
export function snapshot() {
  if (!seeing() || video.readyState < 2) return Promise.resolve(null);
  const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(video.videoWidth * scale), height: Math.round(video.videoHeight * scale) });
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.75));
}
