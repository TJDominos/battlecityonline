import { getRandseedGameId, MAX_RUNTIME_FRAME_WIDTH, RuntimeClient } from "#browser-sdk";
import type { RuntimeCapability, RuntimeStorage } from "#browser-sdk";
import type { State } from "./model.js";
import { canUseProgress } from "./soloAccess.js";
import { createSound } from "./sound.js";

const VIEWPORT_HEIGHT = 720;

export interface PlatformReady {
  hosted: boolean;
  standalone: boolean;
  runtime?: RuntimeClient;
  capabilities?: readonly RuntimeCapability[];
  storage?: RuntimeStorage;
}

interface Platform {
  ready: Promise<PlatformReady>;
  standalone: boolean;
  fullscreen(): Promise<boolean>;
  disconnect(): void;
  setVolume(value: number): void;
  unlock(): void;
  play(previous: State, next: State): void;
}

function localRoomHarness(): boolean {
  return import.meta.env.DEV && Boolean(document.querySelector('meta[name="ironwood-local-room"]'));
}

function standaloneDocument(local: boolean): boolean {
  try {
    const framed = window.frameElement || window.location.ancestorOrigins?.length;
    if (framed || document.querySelector('meta[name="randseed-host-origin"]')) return false;
    return local || !getRandseedGameId();
  } catch {
    return false;
  }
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
  const local = localRoomHarness();
  const standalone = standaloneDocument(local);
  const hosted = !local && !standalone;
  const sound = createSound(hosted);
  let runtime: RuntimeClient | undefined;

  async function connect(): Promise<PlatformReady> {
    const context = { hosted, standalone };
    if (!hosted) return context;
    try {
      if (!getRandseedGameId()) return context;
      runtime = new RuntimeClient({
        viewport: { designWidth: MAX_RUNTIME_FRAME_WIDTH, designHeight: VIEWPORT_HEIGHT, resizeMode: "responsive" },
      });
      runtime.onStateChanged(state => sound.setMuted(state.sound.muted));
      const state = await runtime.connect();
      sound.setMuted(state.sound.muted);
      const capabilities = runtime.getCapabilities();
      const storage = canUseProgress(capabilities)
        ? runtime.storage : undefined;
      return { ...context, runtime, capabilities, storage };
    } catch {
      runtime?.disconnect();
      runtime = undefined;
      return context;
    }
  }

  const ready = connect();
  return {
    ready,
    standalone,
    disconnect() {
      runtime?.disconnect();
      runtime = undefined;
    },
    async fullscreen() {
      if (!hosted) return standalone && enterFullscreen();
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
