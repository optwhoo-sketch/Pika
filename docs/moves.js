// What Pika can do on its wheels. Each step is [left, right, milliseconds],
// and a turn also has its degrees. The phone's gyroscope measures them; without it
// turns are timed, see «Полный оборот».
const GO = 45, TURN = 40, STEP = 900, LONGEST = 60_000; // times are for these speeds

// `pace` gives the speeds for 'fast', 'slow' or no word at all.
export function steps(actions, circle, pace = () => ({ go: GO, spin: TURN })) {
  let go, spin;
  const turn = (way, part) => [way * spin, -way * spin, circle * part * TURN / spin, 360 * part];
  const straight = (way, ms) => [way * go, way * go, ms * GO / go];
  const sway = part => [turn(1, part), turn(-1, 2 * part), turn(1, part)];
  const moves = {
    forward: n => [straight(1, STEP * n)],
    back: n => [straight(-1, STEP * n)],
    left: n => [turn(-1, n / 4)],
    right: n => [turn(1, n / 4)],
    spin: n => [turn(1, n)],
    spinleft: n => [turn(-1, n)],
    nod: () => [straight(1, 180), straight(-1, 180), straight(1, 180), straight(-1, 180)],
    wiggle: () => [...sway(1 / 10), ...sway(1 / 10)],
    dance: () => [...sway(1 / 8), ...sway(1 / 8), turn(1, 1), straight(1, 300), straight(-1, 300), ...sway(1 / 8), turn(-1, 1), straight(1, 200), straight(-1, 200)],
  };
  const all = [];
  let left = LONGEST;
  for (const { move, times, speed } of actions) {
    ({ go, spin } = pace(speed));
    for (const [l, r, ms, degrees] of moves[move]?.(times) ?? []) {
      const time = Math.min(ms, left);
      if (time <= 0) return all;
      all.push(degrees ? [l, r, time, degrees] : [l, r, time]);
      left -= time;
    }
  }
  return all;
}

// Runs a whole program: moves, loops and choices, one after another. `body` does the work:
// go(node), wait(seconds), say(text), near(cm), and alive(), which turns false on a stop.
// Returns false when the program was ended by its own "stop", from however deep inside.
export async function play(program, body, random = Math.random) {
  for (const node of program) {
    if (!body.alive() || node.stop) return false;
    let inside = [];
    if (node.repeat || node.forever) {
      for (let i = 0; body.alive() && (node.forever || i < node.repeat); i++) {
        if (await play(node.body, body, random) === false) return false;
        await body.breathe(); // a loop with nothing to do must not freeze the page
      }
    } else if (node.either) inside = node.either[Math.floor(random() * node.either.length)];
    else if (node.near) inside = body.near(node.near) ? node.then : node.else;
    else if (node.wait) await body.wait(node.wait);
    else if (node.say) await body.say(node.say);
    else if (node.move) await body.go(node);
    if (await play(inside, body, random) === false) return false;
  }
  return true;
}
// A plain list of moves, with no loops or choices in it.
export const plain = program => program.every(node => node.move && !node.until);
