import { CampaignPacks, renderContinueStage, renderStage } from "./campaignUi.js";
import { Controls } from "./controls.js";
import { Directory } from "./directory.js";
import { Editor } from "./editor.js";
import { Home } from "./home.js";
import { element, renderBriefing, renderHelp, renderHud, roomStatusText, seatName, text } from "./hud.js";
import { Lobby } from "./lobby.js";
import type { OpenMatch } from "./lobby.js";
import type { Input, Mode, RoomMode, Seat, State } from "./model.js";
import { isRoomMode, ROOM_MODES } from "./modes.js";
import { openTarget } from "./openClient.js";
import { matchNotice, renderLobby, setupModeTiles } from "./openView.js";
import type { LocalStage } from "./packReader.js";
import { createPlatform } from "./platform.js";
import { createProgress } from "./progress.js";
import { Records } from "./records.js";
import { joinRoom } from "./room.js";
import { createRoomAuthorization } from "./roomSession.js";
import { startScene } from "./scene.js";
import { setupSettings } from "./settings.js";
import { createCampaign, createState, step } from "./simulation.js";
import "./style.css";
import "./home.css";
import "./lobby.css";
import "./mapBrowser.css";
import "./editor.css";
import "./records.css";

type RoomRun = {
  kind: "room";
  mode: RoomMode;
  status: string;
  seat?: Seat;
  link?: ReturnType<typeof joinRoom>;
  open?: OpenMatch;
};
type LocalRun = { kind: "local"; mode: Extract<Mode, "solo" | "coop">; firstStage: number };
type ConstructionRun = { kind: "construction"; name: string };
type Run = { kind: "menu" } | LocalRun | ConstructionRun | RoomRun;

const ROOM_BUTTONS: Record<RoomMode, string> = {
  coop: "room",
  coop4: "coop4",
  duel: "duel",
  teams: "teams",
};

const cabinet = document.querySelector<HTMLElement>("main")!;
const arena = element("arena");
const matchButtons = element("match-buttons");
const menuButton = element<HTMLButtonElement>("menu");
const restart = element<HTMLButtonElement>("restart");
const status = element("room-status");
const station = element("game-station");
const lobbyScreen = element("lobby");
const rematch = element<HTMLButtonElement>("open-rematch");

let state = createState("coop");
let run: Run = { kind: "menu" };
let lastRoomInput: Input | undefined;
const controls = new Controls(element("touch-controls"), element("touch-pad"), () => sendRoomInput(true));
const platform = createPlatform();
const settings = setupSettings(platform, saveSolo, () => arena.focus({ preventScroll: true }));
const packs = new CampaignPacks(platform.standalone, () => run.kind === "menu", () => home.refresh());
const home = new Home(() => packs.selected());
const editor = new Editor(startTest);
const progress = createProgress(platform.ready, (message, canContinue, canSave, stage) => {
  settings.showProgress(message, canContinue, canSave);
  renderContinueStage(stage);
});
const authorizeRoom = createRoomAuthorization(platform.ready, progress);
const target = openTarget();
const directory = platform.standalone || target === "local" ? undefined : new Directory(platform.ready);
let directoryAvailable = Boolean(directory);
let pageHidden = false;
const records = new Records(target === "local");
const lobby = target && new Lobby(
  target, authorizeRoom, showOpenMatch, () => enter({ kind: "menu" }), () => home.selectedOnlineStage(),
  blocked => records.setBlocked(blocked),
  available => {
    directoryAvailable = available;
    syncDirectory();
  },
);

function syncDirectory(): void {
  directory?.setVisible(directoryAvailable && run.kind === "menu" && !pageHidden
    && document.visibilityState === "visible");
}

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

function localBattle(value: Run): value is LocalRun | ConstructionRun {
  return value.kind === "local" || value.kind === "construction";
}

function sendRoomInput(immediate = false): void {
  if (!activeRoom(run) || state.phase !== "playing" || controls.p1.dead
    || run.open?.pending || run.open?.table.paused || run.open?.table.result || state.campaign?.advanceTicks) return;
  const input = controls.p1.sample(true);
  const changed = input.dir !== lastRoomInput?.dir || input.fire !== lastRoomInput?.fire
    || input.fireSeq !== lastRoomInput?.fireSeq;
  if (immediate && !changed) return;
  lastRoomInput = input;
  if (run.open) lobby?.battle(input, immediate);
  else run.link?.send(input, immediate);
}

function renderStats(): void {
  const mode = run.kind === "local" || run.kind === "room" ? run.mode : state.mode;
  renderHud(state, mode, run.kind === "room" ? run.seat : undefined,
    localBattle(run) || activeRoom(run), run.kind === "local" && run.mode === "coop", run.kind === "room" && !!run.open?.table.result);
  if (run.kind === "construction") text(element("field-name"), `Test · ${run.name}`);
  else renderStage(state, run.kind === "local" || (run.kind === "room" && run.seat !== undefined));
  cabinet.dataset.phase = state.phase;
}

function reportRoom(value: RoomRun): void {
  const connected = activeRoom(value);
  const knownStatus = ["connecting", "matching", "reconnecting", "closed"].includes(value.status);
  status.dataset.connection = connected ? "connected" : knownStatus ? value.status : "error";
  status.dataset.error = String(status.dataset.connection === "error");
  const headline = roomStatusText(value.mode, value.status, value.seat);
  const notice = connected && value.open ? matchNotice(value.open.table) : "";
  const feedback = value.open?.pending ? "Sending request…" : value.open?.feedback;
  text(status, [notice || headline, feedback].filter(Boolean).join(" "));
}

function renderRoomButtons(room?: RoomRun): void {
  const match = room?.open;
  element("open-match").hidden = !match;
  rematch.hidden = !match?.table.result;
  rematch.disabled = !match || match.pending || match.status !== "connected";
  menuButton.disabled = !!match?.pending;
  const label = run.kind === "construction" ? "Stop test"
    : match?.status === "connected" && !match.table.result ? "Leave match" : "Back to lobby";
  text(element("menu-label"), label);
}

function renderMenu(): void {
  const room = run.kind === "room" ? run : undefined;
  const stopped = state.phase !== "playing" || !!room?.open?.table.result;
  const waiting = room && (!activeRoom(room) || room.open?.table.paused);
  const localCoop = run.kind === "local" && run.mode === "coop";
  const playing = (localBattle(run) || run.kind === "room") && !stopped && !waiting;
  cabinet.dataset.mode = run.kind === "local" ? run.mode : run.kind;
  cabinet.dataset.roomMode = room?.mode ?? "";
  cabinet.dataset.seat = room?.seat ?? "";
  if (room?.open) cabinet.dataset.table = room.open.table.id;
  else delete cabinet.dataset.table;
  const inLobby = run.kind === "menu";
  station.hidden = inLobby;
  lobbyScreen.hidden = !inLobby;
  syncDirectory();
  element("show-rules").hidden = !inLobby;
  matchButtons.hidden = inLobby;
  restart.hidden = !stopped || run.kind !== "local";
  status.hidden = !room;
  if (room) reportRoom(room);
  renderRoomButtons(room);
  const label = room?.seat ? seatName(room.mode, room.seat) : undefined;
  controls.show(!playing ? "off" : localCoop ? "coop" : "solo", label);
  settings.setRun(run.kind === "menu", run.kind === "local" && run.mode === "solo", !stopped);
  packs.show(run.kind === "menu");
  renderBriefing(state, room?.mode, room?.seat);
  if (room?.open?.table.result && state.phase === "playing") {
    text(element("mission-title"), "Match ended");
    text(element("mission-text"), matchNotice(room.open.table));
  }
  renderHelp(localCoop, playing);
}

function showState(next: State): void {
  const phaseChanged = state.phase !== next.phase;
  platform.play(state, next);
  state = next;
  if (localBattle(run)) controls.sync(state.players[0], state.players[1]);
  if (run.kind === "local" && run.mode === "solo") progress.observe(state);
  renderStats();
  if (phaseChanged) renderMenu();
}

function newField(next: Run): State {
  if (next.kind === "local") {
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    return createCampaign(next.mode, seed, packs.selected(), next.firstStage);
  }
  return createState(next.kind === "room" ? next.mode : "coop");
}

function enter(next: Run, restored?: State): void {
  const previous = run;
  if (next.kind === "menu") void saveSolo();
  run = next;
  if (localBattle(next) || (next.kind === "room" && !next.open)) lobby?.close();
  settings.close();
  if (next.kind !== "menu") {
    records.close();
    home.closeDialogs();
    editor.close();
  }
  if (previous.kind === "room") previous.link?.close();
  controls.reset();
  lastRoomInput = undefined;
  const initial = restored ?? newField(next);
  platform.play(state, initial);
  state = initial;
  if (next.kind === "local" && next.mode === "solo") progress.observe(state);
  if (localBattle(next)) controls.sync(state.players[0], state.players[1]);
  renderStats();
  renderMenu();
  const focus = next.kind === "menu" ? element("solo") : arena;
  focus.focus({ preventScroll: true });
}

function showOpenMatch(match?: OpenMatch): void {
  if (localBattle(run) || (run.kind === "room" && !run.open)) return;
  if (!match) {
    if (run.kind === "room" && run.open) enter({ kind: "menu" });
    return;
  }
  const { table, status } = match;
  const next = table.battlefield;
  const current = run.kind === "room" ? run : undefined;
  if (current?.open?.table.id !== table.id || current.seat !== table.seat) {
    enter({ kind: "room", mode: table.mode, seat: table.seat, status, open: match }, next);
    controls.sync(next.players.find(tank => tank.id === table.seat));
    return;
  }
  const previous = current.open;
  const presentationChanged = previous.status !== status || previous.table.paused !== table.paused
    || previous.table.result?.reason !== table.result?.reason || previous.pending !== match.pending;
  current.open = match;
  current.status = status;
  controls.sync(next.players.find(tank => tank.id === table.seat));
  if (state !== next) showState(next);
  if (presentationChanged) {
    lastRoomInput = undefined;
    renderStats();
    renderMenu();
  } else {
    reportRoom(current);
  }
}

function join(mode: RoomMode): void {
  if (run.kind !== "menu") return;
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
  }, mode, authorizeRoom);
}

function tick(): void {
  if (state.phase !== "playing") return;
  if (localBattle(run)) {
    const p1 = controls.p1.sample();
    showState(step(state, run.kind === "local" && run.mode === "coop" ? { p1, p2: controls.p2.sample() } : { p1 }));
  } else {
    sendRoomInput();
  }
}

function setupRoomModes(): void {
  if (lobby || (!document.querySelector('meta[name="ironwood-local-room"]') && !import.meta.env.VITE_IRONWOOD_MODE)) return;
  element("room").parentElement!.hidden = false;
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
function startLocal(mode: "solo" | "coop", restored?: State): void {
  if (run.kind !== "menu" || lobby?.blocksLocal()) return;
  const firstStage = restored?.campaign?.firstStage ?? (restored ? 1 : home.selectedStage());
  enter({ kind: "local", mode, firstStage }, restored);
}

function startTest(stage: LocalStage): boolean {
  if (run.kind !== "menu" || lobby?.blocksLocal()) return false;
  const seed = crypto.getRandomValues(new Uint32Array(1))[0];
  const field = { ...createState("solo", seed), tiles: [...stage.tiles] };
  enter({ kind: "construction", name: stage.id }, field);
  return true;
}

function stopTest(): void {
  enter({ kind: "menu" });
  editor.resume();
}

element("show-editor").addEventListener("click", () => {
  if (run.kind === "menu") editor.open(home.selectedStage(), packs.selected());
});
document.addEventListener("keydown", event => {
  if (event.key !== "Escape" || run.kind !== "construction") return;
  event.preventDefault();
  stopTest();
});
let continuing = false;
async function continueSolo(): Promise<void> {
  if (continuing || run.kind !== "menu" || lobby?.blocksLocal()) return;
  continuing = true;
  const menu = run;
  try {
    const restored = await progress.resumeAuthorized();
    if (restored && run === menu) startLocal("solo", restored);
  } finally {
    continuing = false;
  }
}

element("continue-solo").addEventListener("click", () => { void continueSolo(); });
element("solo").addEventListener("click", () => startLocal("solo"));
element("coop").addEventListener("click", () => startLocal("coop"));
restart.addEventListener("click", () => { if (run.kind === "local") enter(run); });
menuButton.addEventListener("click", () => {
  if (run.kind === "room" && run.open) lobby?.leaveMatch();
  else if (run.kind === "construction") stopTest();
  else enter({ kind: "menu" });
});
document.addEventListener("visibilitychange", () => {
  syncDirectory();
  if (document.visibilityState === "hidden") void saveSolo();
});
window.addEventListener("pagehide", event => {
  pageHidden = true;
  directory?.retire();
  records.close();
  const saved = saveSolo();
  lobby?.close();
  if (run.kind === "room") run.link?.close();
  if (platform.standalone) return;
  const retire = () => {
    progress.retire();
    platform.disconnect();
  };
  if (event.persisted) retire();
  else void saved.finally(retire);
});
window.addEventListener("pageshow", event => {
  pageHidden = false;
  if (event.persisted && run.kind === "room") enter({ kind: "menu" });
  else syncDirectory();
});
setupRoomModes();
if (lobby) lobby.close();
else renderLobby(setupModeTiles(() => {}), undefined, new Map(), "offline", false, "", directory ? "directory" : "demo");
renderStats();
renderMenu();
startScene(() => state, tick, () => run.kind === "room" ? run.seat : undefined);
