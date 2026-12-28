import { step } from "../.local/tests/simulation.js";

export function intent(seq, dir = null, fire = false) {
  return { dir, fire, seq, fireSeq: fire ? 1 : 0 };
}

export function wait(state, ticks) {
  for (let index = 0; index < ticks; index++) state = step(state, {});
  return state;
}

export function shotAt(tank, owner) {
  return { x: tank.x, y: tank.y - 14, dir: "down", owner };
}
