import { drawWordmark } from "./art.js";
import { Controls } from "./controls.js";
import { element, renderBriefing, renderHelp, renderHud, roomStatusText, seatName, text } from "./hud.js";
import type { Input, Mode, RoomMode, Seat, State } from "./model.js";
import { isRoomMode, ROOM_MODES } from "./modes.js";
import { createPlatform } from "./platform.js";
import { createProgress } from "./progress.js";
import { joinRoom } from "./room.js";
import { startScene } from "./scene.js";
import { setupSettings } from "./settings.js";
import { createState, step } from "./simulation.js";
import "./style.css";

type RoomRun = { kind: "room"; mode: RoomMode; status: string; seat?: Seat; link?: ReturnType<typeof joinRoom> };
type Run = { kind: "menu" } | { kind: "local"; mode: Extract<Mode, "solo" | "coop"> } | RoomRun;

const ROOM_BUTTONS: Record<RoomMode, string> = {
  coop: "room",
  coop4: "coop4",
  duel: "duel",
  teams: "teams",
};

const cabinet = document.querySelector<HTMLElement>("main")!;
const arena = element("arena");
const modeButtons = element("mode-buttons");
const matchButtons = element("match-buttons");
const menuButton = element<HTMLButtonElement>("menu");
const restart = element<HTMLButtonElement>("restart");
const status = element("room-status");

let state = createState("coop");
let run: Run = { kind: "menu" };
let lastRoomInput: Input | undefined;
const controls = new Controls(element("touch-controls"), element("touch-pad"), () => sendRoomInput(true));
const platform = createPlatform();
const settings = setupSettings(platform, saveSolo, () => arena.focus({ preventScroll: true }));
const progress = createProgress(platform.ready, settings.showProgress);

function saveSolo(): Promise<void> {
  return run.kind === "local" && run.mode === "solo" ? progress.save(state) : Promise.resolve();
}

function unlockSound(event: Event): void {
  if (event.isTrusted) platform.unlock();
}

function roomModes(): readonly RoomMode[] {
  if (import.meta.env.DEV && document.querySelector('meta[name="ironwood-local-room"]')) return ROOM_MODES;
  const mode: unknown = import.meta.env.VITE_IRONWOOD_MODE;
  return [isRoomMode(mode) ? mode : "coop"];
}

function activeRoom(value: Run): value is RoomRun & { seat: Seat } {
  return value.kind === "room" && value.status === "connected" && value.seat !== undefined;
}

function sendRoomInput(immediate = false): void {
  if (!activeRoom(run) || !run.link || state.phase !== "playing" || controls.p1.dead) return;
  const input = controls.p1.sample(true);
  const changed = input.dir !== lastRoomInput?.dir || input.fire !== lastRoomInput?.fire
    || input.fireSeq !== lastRoomInput?.fireSeq;
  if (immediate && !changed) return;
  lastRoomInput = input;
  run.link.send(input, immediate);
}

function renderStats(): void {
  const mode = run.kind === "menu" ? state.mode : run.mode;
  renderHud(state, mode, run.kind === "room" ? run.seat : undefined,
    run.kind === "local" || activeRoom(run), run.kind === "local" && run.mode === "coop");
  cabinet.dataset.phase = state.phase;
}

function reportRoom(value: RoomRun): void {
  const connected = activeRoom(value);
  const knownStatus = ["connecting", "matching", "reconnecting", "closed"].includes(value.status);
  status.dataset.connection = connected ? "connected" : knownStatus ? value.status : "error";
  status.dataset.error = String(status.dataset.connection === "error");
  text(status, roomStatusText(value.mode, value.status, value.seat));
}

function renderMenu(): void {
  const stopped = state.phase !== "playing";
  const room = run.kind === "room" ? run : undefined;
  const waiting = room && !activeRoom(room);
  cabinet.dataset.mode = run.kind === "local" ? run.mode : run.kind;
  cabinet.dataset.roomMode = room?.mode ?? "";
  cabinet.dataset.seat = room?.seat ?? "";
  modeButtons.hidden = run.kind !== "menu";
  matchButtons.hidden = run.kind === "menu";
  restart.hidden = !stopped || run.kind !== "local";
  status.hidden = !room;
  if (room) reportRoom(room);
  const label = room?.seat ? seatName(room.mode, room.seat) : undefined;
  controls.show(stopped || waiting || run.kind === "menu" ? "off" : run.kind === "local" ? run.mode : "solo", label);
  settings.setRun(run.kind === "menu", run.kind === "local" && run.mode === "solo", !stopped);
  renderBriefing(state, room?.mode, room?.seat);
  renderHelp(run.kind === "local" && run.mode === "coop", run.kind !== "menu" && !stopped && !waiting);
}

function showState(next: State): void {
  const phaseChanged = state.phase !== next.phase;
  platform.play(state, next);
  state = next;
  if (run.kind === "local") controls.sync(state.players[0], state.players[1]);
  if (run.kind === "local" && run.mode === "solo") progress.observe(state);
  renderStats();
  if (phaseChanged) renderMenu();
}

function enter(next: Run, restored?: State): void {
  const previous = run;
  if (next.kind === "menu") void saveSolo();
  settings.close();
  run = next;
  if (previous.kind === "room") previous.link?.close();
  controls.reset();
  lastRoomInput = undefined;
  const seed = next.kind === "local" ? crypto.getRandomValues(new Uint32Array(1))[0] : 1;
  const initial = restored ?? createState(next.kind === "menu" ? "coop" : next.mode, seed);
  platform.play(state, initial);
  state = initial;
  if (next.kind === "local" && next.mode === "solo") progress.observe(state);
  if (next.kind === "local") controls.sync(state.players[0], state.players[1]);
  renderStats();
  renderMenu();
  if (next.kind === "menu") element<HTMLButtonElement>("solo").focus({ preventScroll: true });
  else arena.focus({ preventScroll: true });
}

function join(mode: RoomMode): void {
  const room: RoomRun = { kind: "room", mode, status: "connecting" };
  enter(room);
  room.link = joinRoom((next, seat) => {
    if (run !== room) return;
    const changedSeat = room.seat !== seat;
    room.seat = seat;
    controls.sync(next.players.find(tank => tank.id === seat));
    showState(next);
    if (changedSeat) renderMenu();
    sendRoomInput(true);
  }, message => {
    if (run !== room || room.status === message) return;
    room.status = message;
    lastRoomInput = undefined;
    renderStats();
    renderMenu();
  }, mode);
}

function tick(): void {
  if (state.phase !== "playing") return;
  if (run.kind === "local") {
    const p1 = controls.p1.sample();
    showState(step(state, run.mode === "coop" ? { p1, p2: controls.p2.sample() } : { p1 }));
  } else {
    sendRoomInput();
  }
}

function setupRoomModes(): void {
  const available = roomModes();
  for (const mode of ROOM_MODES) {
    const button = element<HTMLButtonElement>(ROOM_BUTTONS[mode]);
    button.hidden = !available.includes(mode);
    if (!button.hidden) button.addEventListener("click", () => join(mode));
  }
}

arena.tabIndex = -1;
document.addEventListener("pointerdown", unlockSound, { capture: true, passive: true });
document.addEventListener("keydown", unlockSound, { capture: true });
element("continue-solo").addEventListener("click", () => {
  const restored = progress.resume();
  if (restored) enter({ kind: "local", mode: "solo" }, restored);
});
element("solo").addEventListener("click", () => enter({ kind: "local", mode: "solo" }));
element("coop").addEventListener("click", () => enter({ kind: "local", mode: "coop" }));
restart.addEventListener("click", () => { if (run.kind === "local") enter(run); });
menuButton.addEventListener("click", () => enter({ kind: "menu" }));
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") void saveSolo();
});
window.addEventListener("pagehide", () => {
  if (run.kind === "room") enter({ kind: "menu" });
  else void saveSolo();
});
setupRoomModes();
drawWordmark(element("wordmark"));
renderStats();
renderMenu();
startScene(() => state, tick, () => run.kind === "room" ? run.seat : undefined);
