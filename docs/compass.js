// Which way the phone is turned, from its own gyroscope. The phone rides on the
// robot, so this is also how far the robot has turned.
const RAD = Math.PI / 180;

// The direction, in degrees seen from above, of one of the phone's own axes:
// out of the screen, or up along it. `flat` says how far that axis is from level.
export function pointing({ alpha, beta, gamma }, axis) {
  const [a, b, g] = [alpha * RAD, beta * RAD, gamma * RAD];
  const [x, y, z] = axis === 'screen'
    ? [Math.cos(a) * Math.sin(g) + Math.sin(a) * Math.sin(b) * Math.cos(g), Math.sin(a) * Math.sin(g) - Math.cos(a) * Math.sin(b) * Math.cos(g), Math.cos(b) * Math.cos(g)]
    : [-Math.sin(a) * Math.cos(b), Math.cos(a) * Math.cos(b), Math.sin(b)];
  return { angle: Math.atan2(y, x) / RAD, flat: Math.abs(z) };
}
export const between = (from, to) => ((to - from + 540) % 360 + 360) % 360 - 180;

let last = null, seenAt = -Infinity, asked = false;
const watchers = new Set();
function onTurn(e) {
  if (e.alpha === null || e.beta === null || e.gamma === null) return;
  last = e;
  seenAt = performance.now();
  for (const w of watchers) w(e);
}
// iOS asks the person, and only right after a tap.
export async function askGyroscope() {
  if (!asked) { asked = true; globalThis.addEventListener('deviceorientation', onTurn); }
  const request = globalThis.DeviceOrientationEvent?.requestPermission;
  if (!request || working()) return;
  await Promise.race([request.call(DeviceOrientationEvent).catch(() => {}), new Promise(r => setTimeout(r, 8000))]);
}
export const working = () => performance.now() - seenAt < 500;

// Counts degrees turned from now on, in either direction; more than a circle is fine.
export function follow() {
  const axis = pointing(last, 'screen').flat < pointing(last, 'top').flat ? 'screen' : 'top';
  let from = pointing(last, axis).angle, total = 0, time = performance.now(), speed = 0;
  const watch = e => {
    const { angle } = pointing(e, axis), now = performance.now(), step = between(from, angle);
    total += step; from = angle;
    if (now > time) speed = speed * 0.7 + Math.abs(step) / (now - time) * 300;
    time = now;
  };
  watchers.add(watch);
  return { turned: () => Math.abs(total), speed: () => speed /* degrees a second */, end: () => watchers.delete(watch) };
}
