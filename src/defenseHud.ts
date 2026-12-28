import { drawPickupLegend } from "./art.js";
import { CLASSIC_KINDS, HZ } from "./model.js";
import type { ClassicDefense, Tank } from "./model.js";

const LEVEL_TRAITS = ["", "Fast shells", "Double shot", "Breaks steel"];

export function secondsRemaining(ticks: number): string {
  return (Math.ceil(ticks * 10 / HZ) / 10).toFixed(1) + "s";
}

export function classicLoadoutText(tank: Tank, name: string): string {
  if (tank.lives === 0) return `${name} · Tank down`;
  const level = tank.level ?? 1;
  const traits = [`${name} Lv ${level}`];
  const capability = LEVEL_TRAITS[level - 1];
  if (capability) traits.push(capability);
  if (tank.helmetTicks) traits.push("Helmet " + secondsRemaining(tank.helmetTicks));
  return traits.join(" · ");
}

export function classicTimers(classic: ClassicDefense): string {
  const timers: string[] = [];
  if (classic.freezeTicks > 0) timers.push("Clock " + secondsRemaining(classic.freezeTicks));
  if (classic.shovelTicks > 0) timers.push("Shovel " + secondsRemaining(classic.shovelTicks));
  if (classic.pendingDrops) timers.push(`Drops queued ${classic.pendingDrops}`);
  return timers.join(" · ");
}

export function renderUpgradeHelp(
  button: HTMLButtonElement, guide: HTMLElement, legacyHelp: HTMLElement, active: boolean, classic: boolean,
): void {
  const showClassic = active && classic;
  legacyHelp.hidden = !active || classic;
  if (button.hidden === !showClassic) return;
  button.hidden = !showClassic;
  if (!showClassic) {
    guide.hidden = true;
    button.setAttribute("aria-expanded", "false");
    return;
  }
  if (button.onclick) return;
  for (const kind of CLASSIC_KINDS) {
    const canvas = guide.querySelector<HTMLCanvasElement>(`canvas[data-pickup="${kind}"]`);
    if (canvas) drawPickupLegend(canvas, kind);
  }
  bindGuide(button, guide);
}

function bindGuide(button: HTMLButtonElement, guide: HTMLElement): void {
  const closeButton = guide.querySelector<HTMLButtonElement>("#classic-guide-close");
  if (!closeButton) return;
  let scrollX = 0;
  let scrollY = 0;
  const closeGuide = () => {
    guide.hidden = true;
    button.setAttribute("aria-expanded", "false");
    document.getElementById("arena")?.focus({ preventScroll: true });
    window.scrollTo(scrollX, scrollY);
  };
  closeButton.onclick = closeGuide;
  button.onclick = () => {
    if (!guide.hidden) {
      closeGuide();
      return;
    }
    scrollX = window.scrollX;
    scrollY = window.scrollY;
    guide.hidden = false;
    button.setAttribute("aria-expanded", "true");
    closeButton.focus({ preventScroll: true });
    guide.scrollIntoView({ block: "nearest" });
  };
}
