import { drawWordmark } from "./art.js";
import { Controls } from "./controls.js";
import type { Mode, Seat, State } from "./model.js";
import { joinRoom } from "./room.js";
import { startScene } from "./scene.js";
import { createState, step } from "./simulation.js";
import "./style.css";

type RoomRun = { kind: "room"; status: string; seat?: Seat; link?: ReturnType<typeof joinRoom> };
type Run = { kind: "menu" } | { kind: "local"; mode: Extract<Mode, "solo" | "coop"> } | RoomRun;

const ROOM_LABELS: Record<string, string> = {
  connecting: "Connecting to the room…",
  matching: "Waiting for a teammate…",
  reconnecting: "Connection interrupted. Reconnecting…",
  closed: "The room has closed.",
};

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error("Missing element " + id);
  return found as T;
}

function text(target: HTMLElement, value: string): void {
  if (target.textContent !== value) target.textContent = value;
}

const cabinet = document.querySelector<HTMLElement>("main")!;
const arena = element("arena");
const score = element("score");
const enemies = element("enemies");
const base = element("base-status");
const amber = element("p1-lives");
const cyan = element("p2-lives");
const modeButtons = element("mode-buttons");
const matchButtons = element("match-buttons");
const menuButton = element<HTMLButtonElement>("menu");
const restart = element<HTMLButtonElement>("restart");
const title = element("mission-title");
const mission = element("mission-text");
const status = element("room-status");

let state = createState("coop");
let run: Run = { kind: "menu" };
const controls = new Controls(element("touch-controls"), element("touch-pad"), () => sendRoomInput());

function activeRoom(value: Run): value is RoomRun & { seat: Seat } {
  return value.kind === "room" && value.status === "connected" && value.seat !== undefined;
}

function sendRoomInput(): void {
  if (activeRoom(run) && state.phase === "playing") run.link?.send(controls.p1.sample());
}

function renderStats(): void {
  text(score, String(state.score).padStart(4, "0"));
  text(enemies, String(state.enemies.length + state.remaining).padStart(2, "0"));
  text(amber, String(state.players[0]?.lives ?? "—"));
  text(cyan, String(state.players[1]?.lives ?? "—"));
  text(base, state.baseAlive ? "Base secure" : "Base lost");
  base.dataset.lost = String(!state.baseAlive);
  cabinet.dataset.phase = state.phase;
}

function reportRoom(value: RoomRun): void {
  const seat = value.seat === "p2" ? "Cyan" : "Amber";
  const connected = activeRoom(value);
  const label = ROOM_LABELS[value.status];
  status.dataset.connection = connected ? "connected" : label ? value.status : "error";
  status.dataset.error = String(status.dataset.connection === "error");
  text(status, connected ? "Room connected. You are " + seat + "." : label ?? value.status.replace(/^error: /, ""));
}

function renderMenu(): void {
  const stopped = state.phase !== "playing";
  const waiting = run.kind === "room" && !activeRoom(run);
  cabinet.dataset.mode = run.kind === "local" ? run.mode : run.kind;
  cabinet.dataset.seat = run.kind === "room" ? run.seat ?? "" : "";
  modeButtons.hidden = run.kind !== "menu";
  matchButtons.hidden = run.kind === "menu";
  restart.hidden = !stopped || run.kind !== "local";
  status.hidden = run.kind !== "room";
  if (run.kind === "room") reportRoom(run);
  controls.show(stopped || waiting || run.kind === "menu" ? "off" : run.kind === "local" ? run.mode : "solo",
    run.kind === "room" ? run.seat : undefined);
  if (stopped) {
    text(title, state.phase === "won" ? "Depot defended" : "Mission lost");
    text(mission, state.phase === "won" ? "Enemy armor cleared." : "Your defense line has fallen.");
  } else {
    text(title, run.kind === "room" ? "Room co-op" : "Defend the depot");
    text(mission, "Keep your base intact and clear the enemy armor.");
  }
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
  state = createState(next.kind === "local" ? next.mode : "coop");
  renderStats();
  renderMenu();
  if (next.kind === "menu") element<HTMLButtonElement>("solo").focus({ preventScroll: true });
  else arena.focus({ preventScroll: true });
}

function join(): void {
  const room: RoomRun = { kind: "room", status: "connecting" };
  enter(room);
  room.link = joinRoom((next, seat) => {
    if (run !== room) return;
    room.seat = seat;
    controls.p1.align(next.players.find(tank => tank.id === seat));
    showState(next);
  }, message => {
    if (run !== room || room.status === message) return;
    room.status = message;
    renderMenu();
  });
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

arena.tabIndex = -1;
element("solo").addEventListener("click", () => enter({ kind: "local", mode: "solo" }));
element("coop").addEventListener("click", () => enter({ kind: "local", mode: "coop" }));
element("room").addEventListener("click", join);
restart.addEventListener("click", () => { if (run.kind === "local") enter(run); });
menuButton.addEventListener("click", () => enter({ kind: "menu" }));
window.addEventListener("pagehide", () => { if (run.kind === "room") enter({ kind: "menu" }); });
drawWordmark(element("wordmark"));
renderStats();
renderMenu();
startScene(() => state, tick);
