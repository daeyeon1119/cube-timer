/* global Cube */
importScripts('./vendor/lib/cube.js', './vendor/lib/solve.js');

const easyStates = new Set([new Cube().asString()]);
for (let move = 0; move < 18; move += 1) {
  easyStates.add(new Cube().move(move).asString());
}

// Rejection sampling avoids modulo bias in the permutation and orientation.
const randomBits = new Uint32Array(1);
function randomBelow(limit) {
  const bound = Math.floor(0x100000000 / limit) * limit;
  do {
    crypto.getRandomValues(randomBits);
  } while (randomBits[0] >= bound);
  return randomBits[0] % limit;
}

function permutation(size) {
  const pieces = Array.from({ length: size }, (_, index) => index);
  for (let index = size - 1; index > 0; index -= 1) {
    const other = randomBelow(index + 1);
    [pieces[index], pieces[other]] = [pieces[other], pieces[index]];
  }
  return pieces;
}

function parity(pieces) {
  let inversions = 0;
  for (let left = 0; left < pieces.length; left += 1) {
    for (let right = left + 1; right < pieces.length; right += 1) {
      if (pieces[left] > pieces[right]) inversions += 1;
    }
  }
  return inversions % 2;
}

function orientations(size, limit) {
  const values = Array.from({ length: size - 1 }, () => randomBelow(limit));
  const total = values.reduce((sum, value) => sum + value, 0);
  values.push((limit - total % limit) % limit);
  return values;
}

function randomState() {
  const cp = permutation(8);
  const ep = permutation(12);
  if (parity(cp) !== parity(ep)) [ep[0], ep[1]] = [ep[1], ep[0]];
  return new Cube({ center: [0, 1, 2, 3, 4, 5], cp, ep, co: orientations(8, 3), eo: orientations(12, 2) });
}

let initialized = false;
self.addEventListener('message', () => {
  try {
    if (!initialized) {
      Cube.initSolver();
      initialized = true;
    }
    let cube;
    do {
      cube = randomState();
    } while (easyStates.has(cube.asString()));
    const scramble = Cube.inverse(cube.solve(26));
    const facelets = cube.asString();
    if (!scramble || new Cube().move(scramble).asString() !== facelets) {
      throw new Error('Invalid scramble');
    }
    self.postMessage({ scramble, facelets });
  } catch {
    self.postMessage({ error: true });
  }
});
