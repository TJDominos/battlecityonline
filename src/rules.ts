import { drawPickupLegend } from "./art.js";
import { drawMap } from "./homeArt.js";
import { element } from "./hud.js";
import { CLASSIC_KINDS, HZ, MAX_RAPID_TICKS, MAX_TANK_LEVEL, PICKUP_KINDS, STAR_SHIELD_TICKS } from "./model.js";
import type { PickupKind } from "./model.js";

export const TERRAIN_GROUPS = [
  { name: "Surfaces", glyphs: ".~*I" },
  { name: "Brick", glyphs: "#urdl+" },
  { name: "Steel", glyphs: "XURDL=" },
] as const;

const TERRAIN_NAMES: Record<string, string> = {
  ".": "Open ground", "~": "Water", "*": "Foliage", I: "Ice", B: "Depot",
  "#": "Brick", u: "Upper half brick", r: "Right half brick", d: "Lower half brick", l: "Left half brick",
  "+": "Layered brick", X: "Steel", U: "Upper half steel", R: "Right half steel", D: "Lower half steel",
  L: "Left half steel", "=": "Layered steel",
};

const TERRAIN_RULES = [
  [".", "Open ground. All tanks and shells can cross."],
  ["~", "Water. Tanks stop at the shore. Shells pass over it."],
  ["*", "Foliage. Tanks and shells can cross. The canopy hides tanks underneath."],
  ["I", "Ice. Your tank slides briefly after you release a direction."],
  ["#urdl+", "Brick. Shells break bricks. On half walls, only the visible half blocks movement and shots. A hit on layered brick leaves the far half standing."],
  ["XURDL=", "Steel. Only level 4 defense shells break it. Half and layered steel follow the same geometry as brick."],
  ["B", "Depot. Protect it in defense. In PvP, destroy the opposing base."],
] as const;

const PVP_ITEMS: Record<(typeof PICKUP_KINDS)[number], readonly [string, string]> = {
  star: ["Star", `Raises fire rate by one level up to level ${MAX_TANK_LEVEL} and gives a ${STAR_SHIELD_TICKS / HZ}-second shield that stays active while firing. At maximum level, it refreshes the shield and grants temporary rapid fire.`],
  armor: ["Armor", "Absorbs one hit."],
  rapid: ["Rapid", `Fires faster for ${MAX_RAPID_TICKS / HZ} seconds.`],
};

export function terrainName(tile: string): string { return TERRAIN_NAMES[tile] ?? tile; }

export function terrainIcon(tile: string): HTMLElement {
  const icon = document.createElement("span");
  const canvas = document.createElement("canvas");
  const glyph = document.createElement("code");
  icon.className = "terrain-icon";
  icon.setAttribute("aria-hidden", "true");
  canvas.width = canvas.height = 12;
  drawMap(canvas, [tile]);
  glyph.textContent = tile;
  icon.append(canvas, glyph);
  return icon;
}

function renderTerrain(list: HTMLElement): void {
  for (const [glyphs, description] of TERRAIN_RULES) {
    const item = document.createElement("li");
    const icons = document.createElement("span");
    const detail = document.createElement("span");
    icons.className = "terrain-symbols";
    icons.append(...[...glyphs].map(terrainIcon));
    detail.textContent = description;
    item.append(icons, detail);
    list.append(item);
  }
}

function drawItems(list: HTMLElement, kinds: readonly PickupKind[]): void {
  for (const kind of kinds) {
    const canvas = list.querySelector<HTMLCanvasElement>(`canvas[data-pickup="${kind}"]`);
    if (canvas) drawPickupLegend(canvas, kind);
  }
}

function renderVersusItems(list: HTMLElement): void {
  for (const kind of PICKUP_KINDS) {
    const item = document.createElement("li");
    const canvas = document.createElement("canvas");
    const label = document.createElement("b");
    const text = document.createElement("span");
    const [name, description] = PVP_ITEMS[kind];
    canvas.width = canvas.height = 9;
    canvas.dataset.pickup = kind;
    canvas.setAttribute("aria-hidden", "true");
    label.textContent = `${name}.`;
    text.append(label, ` ${description}`);
    item.append(canvas, text);
    list.append(item);
  }
  drawItems(list, PICKUP_KINDS);
}

export function setupRules(): void {
  const dialog = element<HTMLDialogElement>("rules-dialog");
  const list = element("rules-pickups");
  const pickups = document.querySelectorAll("#classic-guide li");
  list.append(...Array.from(pickups, item => item.cloneNode(true)));
  drawItems(list, CLASSIC_KINDS);
  renderTerrain(element("rules-terrain"));
  renderVersusItems(element("rules-versus-pickups"));
  element("show-rules").addEventListener("click", () => dialog.showModal());
}
