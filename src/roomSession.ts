import { RuntimeClientError } from "#browser-sdk";
import type { RuntimeCapability } from "#browser-sdk";
import type { PlatformReady } from "./platform.js";
import type { createProgress } from "./progress.js";
import { canUseProgress, hasProgressCapability } from "./soloAccess.js";

export type AuthorizeRoom = (signal: AbortSignal) => Promise<void>;

const NO_ROOM_SESSION = "Online play is unavailable for this release.";
type ProgressGate = Pick<ReturnType<typeof createProgress>, "suspend" | "restore" | "retire">;

function definiteRefusal(error: unknown): boolean {
  return error instanceof RuntimeClientError
    && (error.code === "ROOM_SESSION_DENIED" || error.code === "ROOM_SESSION_ACTION_REQUIRED");
}

function legacyRenewalAvailable(initial: readonly RuntimeCapability[], current: readonly RuntimeCapability[]): boolean {
  return current.includes("room.refreshSession") && !initial.includes("room.startSession")
    && !current.includes("room.startSession") && !hasProgressCapability(initial) && !hasProgressCapability(current);
}

async function authorizeHosted(
  { runtime, capabilities = [] }: PlatformReady,
  progress: ProgressGate,
  signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  if (!runtime) throw new Error(NO_ROOM_SESSION);
  const current = runtime.getCapabilities();
  const onDemand = current.includes("room.startSession");
  if (!onDemand && !legacyRenewalAvailable(capabilities, current)) throw new Error(NO_ROOM_SESSION);

  const suspension = progress.suspend();
  let requested = false;
  try {
    await suspension?.settled;
    signal.throwIfAborted();
    requested = true;
    if (onDemand) {
      const { started } = await runtime.startRoomSession({ signal });
      if (started !== true) throw new Error("Multiplayer startup could not be confirmed.");
    } else {
      if (!legacyRenewalAvailable(capabilities, runtime.getCapabilities())) throw new Error(NO_ROOM_SESSION);
      const { renewed } = await runtime.refreshRoomSession();
      if (renewed !== true || !legacyRenewalAvailable(capabilities, runtime.getCapabilities())) {
        throw new Error(NO_ROOM_SESSION);
      }
    }
    signal.throwIfAborted();
    progress.retire();
  } catch (error) {
    if (suspension && (!requested || (!signal.aborted && onDemand && definiteRefusal(error)))
      && canUseProgress(runtime.getCapabilities())) {
      progress.restore(runtime.storage);
    } else {
      progress.retire();
    }
    throw error;
  }
}

export function createRoomAuthorization(ready: Promise<PlatformReady>, progress: ProgressGate): AuthorizeRoom {
  let pending = false;
  return async signal => {
    if (pending) throw new Error("A room request is already in progress. Try again.");
    pending = true;
    try {
      await authorizeHosted(await ready, progress, signal);
    } finally {
      pending = false;
    }
  };
}
