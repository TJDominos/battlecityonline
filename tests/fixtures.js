import { createState, step } from "../.local/tests/simulation.js";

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

export function legacyDefense(mode, seed = 1) {
  const state = createState(mode, seed);
  delete state.classic;
  state.remaining = { solo: 9, coop: 13, coop4: 21 }[mode];
  return state;
}
