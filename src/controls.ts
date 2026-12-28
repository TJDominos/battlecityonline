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
  private pending?: { key: string; direction: Direction; seq?: number };
  private seq = -1;
  private fireSeq = 0;
  private acknowledgedFire = 0;
  private lives?: number;

  get dead(): boolean { return this.lives === 0; }
  holds(key: string): boolean { return this.held.has(key); }

  press(key: string, action: Action): void {
    if (this.held.get(key) === action) return;
    if (action === "fire" && !this.firing()) this.fireSeq++;
    if (action !== "fire") this.pending = { key, direction: action };
    this.held.delete(key);
    this.held.set(key, action);
  }

  release(key: string, cancel = false): boolean {
    if (cancel && this.pending?.key === key) this.pending = undefined;
    return this.held.delete(key);
  }

  clear(): void {
    this.held.clear();
    this.pending = undefined;
    this.fireSeq = this.acknowledgedFire;
  }

  sync(tank: Tank): boolean {
    const lostLife = tank.lives < (this.lives ?? 1);
    this.lives = tank.lives;
    this.seq = Math.max(this.seq, tank.lastSeq);
    this.acknowledgedFire = tank.lastFireSeq;
    this.fireSeq = Math.max(this.fireSeq, this.acknowledgedFire);
    if (this.pending?.seq !== undefined && tank.lastSeq >= this.pending.seq) this.pending = undefined;
    return lostLife;
  }

  reset(): void {
    this.acknowledgedFire = 0;
    this.clear();
    this.seq = -1;
    this.lives = undefined;
  }

  private firing(): boolean { return [...this.held.values()].includes("fire"); }

  sample(room = false): Input {
    let dir: Direction | null = null;
    for (const action of this.held.values()) if (action !== "fire") dir = action;
    this.seq++;
    if (this.pending) {
      dir = this.pending.direction;
      if (room) this.pending.seq ??= this.seq;
      else this.pending = undefined;
    }
    return { dir, fire: this.firing(), seq: this.seq, fireSeq: this.fireSeq };
  }
}

interface Touch {
  pad: Pad;
  capture: HTMLButtonElement;
  active?: HTMLButtonElement;
}

export class Controls {
  readonly p1 = new Pad();
  readonly p2 = new Pad();
  private readonly devices: HTMLElement[];
  private readonly keys = Array.from(document.querySelectorAll<HTMLElement>("[data-key]"));
  private readonly touches = new Map<number, Touch>();
  private layout: Layout = "off";

  constructor(private readonly region: HTMLElement, template: HTMLTemplateElement, private readonly onChange: () => void) {
    this.devices = [this.buildDevice(template, this.p1), this.buildDevice(template, this.p2)];
    region.append(...this.devices);
    window.addEventListener("keydown", event => this.onKeyDown(event));
    window.addEventListener("keyup", event => this.onKeyUp(event));
    window.addEventListener("blur", () => {
      this.clear();
      this.onChange();
    });
    this.show("off");
  }

  show(layout: Layout, name = "Amber"): void {
    if (layout === "off") this.clear();
    this.layout = layout;
    this.region.hidden = layout === "off";
    this.devices[1].hidden = layout !== "coop";
    this.label(this.devices[0], name);
    this.label(this.devices[1], "Cyan");
  }

  sync(first?: Tank, second?: Tank): void {
    this.syncPad(this.p1, this.devices[0], first);
    this.syncPad(this.p2, this.devices[1], second);
  }

  private syncPad(pad: Pad, device: HTMLElement, tank?: Tank): void {
    if (!tank) return;
    const wasDead = pad.dead;
    if (pad.sync(tank)) this.clearPad(pad);
    if (pad.dead !== wasDead) {
      device.querySelectorAll("button").forEach(button => { button.disabled = pad.dead; });
    }
  }

  clear(): void {
    this.clearPad(this.p1);
    this.clearPad(this.p2);
  }

  reset(): void {
    this.clear();
    this.p1.reset();
    this.p2.reset();
    this.region.querySelectorAll("button:disabled").forEach(button => button.removeAttribute("disabled"));
  }

  private clearPad(pad: Pad): void {
    pad.clear();
    for (const [id, touch] of this.touches) {
      if (touch.pad !== pad) continue;
      this.touches.delete(id);
      touch.active?.removeAttribute("data-held");
      if (touch.capture.hasPointerCapture(id)) touch.capture.releasePointerCapture(id);
    }
    this.paintKeys();
  }

  private label(device: HTMLElement, name: string): void {
    device.dataset.color = name.split(" ")[0].toLowerCase();
    device.setAttribute("aria-label", name + " tank");
  }

  private buildDevice(template: HTMLTemplateElement, pad: Pad): HTMLElement {
    const device = template.content.firstElementChild?.cloneNode(true);
    if (!(device instanceof HTMLElement)) throw new Error("Missing touch control template.");
    device.querySelectorAll("button").forEach(button => this.bindButton(button, pad));
    return device;
  }

  private bindButton(button: HTMLButtonElement, pad: Pad): void {
    button.addEventListener("pointerdown", event => {
      if (this.layout === "off" || pad.dead || event.button !== 0) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      const touch = { pad, capture: button };
      this.touches.set(event.pointerId, touch);
      this.updateTouch(event.pointerId, touch, button);
    });
    button.addEventListener("pointermove", event => this.slide(event));
    button.addEventListener("pointerup", event => this.releaseTouch(event, false));
    button.addEventListener("pointercancel", event => this.releaseTouch(event, true));
    button.addEventListener("lostpointercapture", event => this.releaseTouch(event, true));
  }

  private slide(event: PointerEvent): void {
    const touch = this.touches.get(event.pointerId);
    const dpad = touch?.capture.closest(".dpad");
    if (!touch || !dpad) return;
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    const target = hit?.closest<HTMLButtonElement>("button[data-action]");
    if (target && dpad.contains(target)) this.updateTouch(event.pointerId, touch, target);
    else if (!dpad.contains(hit)) this.updateTouch(event.pointerId, touch);
  }

  private updateTouch(id: number, touch: Touch, button?: HTMLButtonElement): void {
    if (touch.active === button) return;
    const previous = touch.active;
    touch.active = button;
    if (button) {
      touch.pad.press("touch-" + id, button.dataset.action as Action);
      button.dataset.held = "true";
    } else {
      touch.pad.release("touch-" + id, true);
    }
    this.paintReleasedButton(previous);
    this.onChange();
  }

  private releaseTouch(event: PointerEvent, cancel: boolean): void {
    const id = event.pointerId;
    const touch = this.touches.get(id);
    if (!touch) return;
    this.touches.delete(id);
    touch.pad.release("touch-" + id, cancel);
    this.paintReleasedButton(touch.active);
    this.onChange();
  }

  private paintReleasedButton(button?: HTMLButtonElement): void {
    if (button && ![...this.touches.values()].some(touch => touch.active === button)) {
      button.removeAttribute("data-held");
    }
  }

  private paintKeys(): void {
    for (const key of this.keys) {
      const code = key.dataset.key ?? "";
      key.toggleAttribute("data-held", this.p1.holds(code) || this.p2.holds(code));
    }
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (this.layout === "off" || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target instanceof HTMLElement
      && (event.target.isContentEditable || event.target.matches("input, textarea, select"))) return;
    const action = WASD[event.code] ?? ARROWS[event.code];
    if (!action || (action === "fire" && event.target instanceof HTMLButtonElement)) return;
    event.preventDefault();
    const pad = this.layout === "coop" && ARROWS[event.code] ? this.p2 : this.p1;
    if (event.repeat || pad.dead) return;
    pad.press(event.code, action);
    this.paintKeys();
    this.onChange();
  }

  private onKeyUp(event: KeyboardEvent): void {
    const first = this.p1.release(event.code);
    const second = this.p2.release(event.code);
    if (!first && !second) return;
    this.paintKeys();
    this.onChange();
  }
}
