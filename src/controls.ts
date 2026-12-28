import type { Direction, Input, Tank } from "./model.js";

type Action = Direction | "fire";
type Layout = "solo" | "coop" | "off";
const WASD: Partial<Record<string, Action>> = {
  KeyW: "up", KeyA: "left", KeyS: "down", KeyD: "right", Space: "fire",
};
const ARROWS: Partial<Record<string, Action>> = {
  ArrowUp: "up", ArrowLeft: "left", ArrowDown: "down", ArrowRight: "right", Enter: "fire",
};

class Pad {
  private readonly held = new Map<string, Action>();
  private seq = -1;
  private fireSeq = 0;

  press(key: string, action: Action): void {
    if (this.held.has(key)) return;
    if (action === "fire" && !this.firing()) this.fireSeq++;
    this.held.set(key, action);
  }

  release(key: string): void { this.held.delete(key); }
  clear(): void { this.held.clear(); }

  align(tank?: Tank): void {
    this.seq = Math.max(this.seq, tank?.lastSeq ?? -1);
    this.fireSeq = Math.max(this.fireSeq, tank?.lastFireSeq ?? -1);
  }

  reset(): void {
    this.clear();
    this.seq = -1;
    this.fireSeq = 0;
  }

  private firing(): boolean { return [...this.held.values()].includes("fire"); }

  sample(): Input {
    let dir: Direction | null = null;
    for (const action of this.held.values()) if (action !== "fire") dir = action;
    this.seq++;
    return { dir, fire: this.firing(), seq: this.seq, fireSeq: this.fireSeq };
  }
}

export class Controls {
  readonly p1 = new Pad();
  readonly p2 = new Pad();
  private readonly devices: HTMLElement[];
  private layout: Layout = "off";

  constructor(private readonly region: HTMLElement, template: HTMLTemplateElement, onBlur: () => void) {
    this.devices = [this.buildDevice(template, this.p1), this.buildDevice(template, this.p2)];
    region.append(...this.devices);
    window.addEventListener("keydown", event => this.onKeyDown(event));
    window.addEventListener("keyup", event => this.onKeyUp(event));
    window.addEventListener("blur", () => {
      this.clear();
      onBlur();
    });
    this.show("off");
  }

  show(layout: Layout, seat: "p1" | "p2" = "p1"): void {
    if (layout === "off") this.clear();
    this.layout = layout;
    this.region.hidden = layout === "off";
    this.devices[1].hidden = layout !== "coop";
    this.label(this.devices[0], seat);
    this.label(this.devices[1], "p2");
  }

  clear(): void {
    this.p1.clear();
    this.p2.clear();
    this.region.querySelectorAll("[data-held]").forEach(button => button.removeAttribute("data-held"));
  }

  reset(): void {
    this.clear();
    this.p1.reset();
    this.p2.reset();
  }

  private label(device: HTMLElement, seat: "p1" | "p2"): void {
    device.classList.toggle("cyan", seat === "p2");
    device.setAttribute("aria-label", seat === "p2" ? "Cyan tank" : "Amber tank");
  }

  private buildDevice(template: HTMLTemplateElement, pad: Pad): HTMLElement {
    const device = template.content.firstElementChild?.cloneNode(true);
    if (!(device instanceof HTMLElement)) throw new Error("Missing touch control template.");
    device.querySelectorAll("button").forEach(button => this.bindButton(button, pad));
    return device;
  }

  private bindButton(button: HTMLButtonElement, pad: Pad): void {
    const action = button.dataset.action as Action;
    button.addEventListener("pointerdown", event => {
      if (this.layout === "off" || event.button !== 0) return;
      event.preventDefault();
      pad.press("touch-" + event.pointerId, action);
      button.dataset.held = "true";
      button.setPointerCapture(event.pointerId);
    });
    const release = (event: PointerEvent) => {
      pad.release("touch-" + event.pointerId);
      delete button.dataset.held;
    };
    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("lostpointercapture", release);
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (this.layout === "off" || event.ctrlKey || event.metaKey || event.altKey) return;
    const action = WASD[event.code] ?? ARROWS[event.code];
    if (!action) return;
    if (action === "fire" && event.target instanceof HTMLButtonElement) return;
    event.preventDefault();
    const pad = this.layout === "coop" && ARROWS[event.code] ? this.p2 : this.p1;
    if (!event.repeat) pad.press(event.code, action);
  }

  private onKeyUp(event: KeyboardEvent): void {
    this.p1.release(event.code);
    this.p2.release(event.code);
  }
}
