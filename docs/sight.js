// Pika's eyes. The camera is open during a conversation, but the picture stays on the
// phone: only snapshot() takes a single photo out of it, when Pika is asked to look.
const LARGEST = 1024; // pixels; enough to read a book cover, small enough to send at once

const video = globalThis.document?.createElement('video');
let turn = 0;

export const seeing = () => Boolean(video?.videoWidth && video.srcObject?.getVideoTracks().some(t => t.readyState === 'live' && !t.muted));

// Resolves when the camera works, or quietly without it: Pika can talk with closed eyes.
export async function openEyes() {
  closeEyes();
  const mine = turn;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 }, frameRate: { ideal: 15 } } });
    if (mine !== turn) throw new Error('closed meanwhile');
    video.muted = true;
    video.playsInline = true;
    video.className = 'sight';
    video.srcObject = stream;
    document.body.append(video); // Safari stops a video that is not on the page
    await video.play();
  } catch {
    stream?.getTracks().forEach(t => t.stop());
    if (mine === turn) closeEyes();
  }
}

export function closeEyes() {
  turn++;
  video.srcObject?.getTracks().forEach(t => t.stop());
  video.srcObject = null;
  video.remove();
}

// One photo as base64 JPEG, or null when the eyes are closed.
export function snapshot() {
  if (!seeing()) return null;
  const { videoWidth: w, videoHeight: h } = video, scale = Math.min(1, LARGEST / Math.max(w, h));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(w * scale), height: Math.round(h * scale) });
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL('image/jpeg', 0.75);
  dispatchEvent(new CustomEvent('seen', { detail: url }));
  return url.split(',')[1];
}
