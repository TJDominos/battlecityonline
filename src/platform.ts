import { getRandseedGameId, MAX_RUNTIME_FRAME_WIDTH, RuntimeClient } from "#browser-sdk";
import type { RuntimeCapability, RuntimeStorage } from "#browser-sdk";
import type { State } from "./model.js";
import { createSound } from "./sound.js";

const STORAGE_CAPABILITIES: readonly RuntimeCapability[] = [
  "storage.getProgress", "storage.saveProgress", "storage.flush",
];
const VIEWPORT_HEIGHT = 720;

interface PlatformReady {
  hosted: boolean;
  storage?: RuntimeStorage;
}

interface Platform {
  ready: Promise<PlatformReady>;
  fullscreen(): Promise<boolean>;
  setVolume(value: number): void;
  unlock(): void;
  play(previous: State, next: State): void;
}

function embeddedRuntime(): boolean {
  return window.parent !== window && !document.querySelector('meta[name="ironwood-local-room"]');
}

async function enterFullscreen(): Promise<boolean> {
  if (document.fullscreenElement) return true;
  if (!document.fullscreenEnabled || !document.documentElement.requestFullscreen) return false;
  try {
    await document.documentElement.requestFullscreen();
    return Boolean(document.fullscreenElement);
  } catch {
    return false;
  }
}

export function createPlatform(): Platform {
  const hosted = embeddedRuntime();
  const sound = createSound(hosted);
  let runtime: RuntimeClient | undefined;

  async function connect(): Promise<PlatformReady> {
    if (!hosted) return { hosted };
    try {
      if (!getRandseedGameId()) return { hosted };
      runtime = new RuntimeClient({
        viewport: { designWidth: MAX_RUNTIME_FRAME_WIDTH, designHeight: VIEWPORT_HEIGHT, resizeMode: "responsive" },
      });
      runtime.onStateChanged(state => sound.setMuted(state.sound.muted));
      const state = await runtime.connect();
      sound.setMuted(state.sound.muted);
      const capabilities = runtime.getCapabilities();
      return STORAGE_CAPABILITIES.every(capability => capabilities.includes(capability))
        ? { hosted, storage: runtime.storage }
        : { hosted };
    } catch {
      runtime?.disconnect();
      runtime = undefined;
      return { hosted };
    }
  }

  const ready = connect();
  return {
    ready,
    async fullscreen() {
      if (!hosted) return window.parent === window && enterFullscreen();
      await ready;
      if (!runtime?.getCapabilities().includes("display.requestFullscreen")) return false;
      try {
        return await runtime.display.requestFullscreen();
      } catch {
        return false;
      }
    },
    setVolume: sound.setVolume,
    unlock: sound.unlock,
    play: sound.play,
  };
}
