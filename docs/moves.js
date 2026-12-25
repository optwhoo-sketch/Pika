// What Pika can do on its wheels. Each step is [left, right, milliseconds].
// The robot has no way to measure a turn, so turns are timed: see «Полный оборот».
const GO = 45, TURN = 40, STEP = 900, LONGEST = 12_000;

export function steps(actions, circle) {
  const turn = (way, part) => [way * TURN, -way * TURN, circle * part];
  const sway = part => [turn(1, part), turn(-1, 2 * part), turn(1, part)];
  const moves = {
    forward: n => [[GO, GO, STEP * n]],
    back: n => [[-GO, -GO, STEP * Math.min(n, 2)]], // it can't see behind
    left: n => [turn(-1, Math.min(n, 4) / 4)],
    right: n => [turn(1, Math.min(n, 4) / 4)],
    spin: n => [turn(1, Math.min(n, 3))],
    nod: () => [[GO, GO, 180], [-GO, -GO, 180], [GO, GO, 180], [-GO, -GO, 180]],
    wiggle: () => [...sway(1 / 10), ...sway(1 / 10)],
    dance: () => [...sway(1 / 8), ...sway(1 / 8), turn(1, 1), [GO, GO, 300], [-GO, -GO, 300], ...sway(1 / 8), turn(-1, 1), [GO, GO, 200], [-GO, -GO, 200]],
  };
  const all = [];
  let left = LONGEST;
  for (const { move, times } of actions) {
    for (const [l, r, ms] of moves[move]?.(times) ?? []) {
      const time = Math.min(ms, left);
      if (time <= 0) return all;
      all.push([l, r, time]);
      left -= time;
    }
  }
  return all;
}
