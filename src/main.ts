import { drawWordmark } from "./art.js";
import { Controls } from "./controls.js";
import { element, renderBriefing, renderHud, roomStatusText, seatName, text } from "./hud.js";
import type { Mode, RoomMode, Seat, State } from "./model.js";
import { isRoomMode, isVersus, ROOM_MODES } from "./modes.js";
import { joinRoom } from "./room.js";
import { startScene } from "./scene.js";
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
const controls = new Controls(element("touch-controls"), element("touch-pad"), () => sendRoomInput());

function roomModes(): readonly RoomMode[] {
  if (import.meta.env.DEV && document.querySelector('meta[name="ironwood-local-room"]')) return ROOM_MODES;
  const mode: unknown = import.meta.env.VITE_IRONWOOD_MODE;
  return [isRoomMode(mode) ? mode : "coop"];
}

function activeRoom(value: Run): value is RoomRun & { seat: Seat } {
  return value.kind === "room" && value.status === "connected" && value.seat !== undefined;
}

function sendRoomInput(): void {
  if (!activeRoom(run) || state.phase !== "playing") return;
  const seat = run.seat;
  if (isVersus(run.mode) && state.players.find(player => player.id === seat)?.lives === 0) return;
  run.link?.send(controls.p1.sample());
}

function renderStats(): void {
  const mode = run.kind === "menu" ? state.mode : run.mode;
  renderHud(state, mode, run.kind === "room" ? run.seat : undefined);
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
  renderBriefing(state, room?.mode, room?.seat);
}

function showState(next: State): void {
  const phaseChanged = state.phase !== next.phase;
  state = next;
  renderStats();
  if (phaseChanged) renderMenu();
}

function enter(next: Run): void {
  const previous = run;
  run = next;
  if (previous.kind === "room") previous.link?.close();
  controls.reset();
  state = createState(next.kind === "menu" ? "coop" : next.mode);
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
    const ownTank = next.players.find(tank => tank.id === seat);
    controls.p1.align(ownTank);
    controls.suspend(isVersus(mode) && ownTank?.lives === 0, ownTank?.lastFireSeq);
    showState(next);
    if (changedSeat) renderMenu();
  }, message => {
    if (run !== room || room.status === message) return;
    room.status = message;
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
element("solo").addEventListener("click", () => enter({ kind: "local", mode: "solo" }));
element("coop").addEventListener("click", () => enter({ kind: "local", mode: "coop" }));
restart.addEventListener("click", () => { if (run.kind === "local") enter(run); });
menuButton.addEventListener("click", () => enter({ kind: "menu" }));
window.addEventListener("pagehide", () => { if (run.kind === "room") enter({ kind: "menu" }); });
setupRoomModes();
drawWordmark(element("wordmark"));
renderStats();
renderMenu();
startScene(() => state, tick, () => run.kind === "room" ? run.seat : undefined);
