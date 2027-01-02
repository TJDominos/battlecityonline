import type { RuntimeCapability, RuntimeStorage } from "#browser-sdk";

const STORAGE_CAPABILITIES: readonly RuntimeCapability[] = [
  "storage.getProgress", "storage.saveProgress", "storage.flush",
];

const AUTHORITY_ERRORS: ReadonlySet<unknown> = new Set([
  "CAPABILITY_UNAVAILABLE", "CLIENT_DISCONNECTED", "NOT_CONNECTED", "REQUEST_TIMEOUT",
  "PROGRESS_DISABLED", "UNAUTHORIZED", "FORBIDDEN", "HTTP_401", "HTTP_403",
  "ROOM_ACCESS_CHANGED", "ROOM_RELEASE_CHANGED", "PREVIEW_ACCESS_DENIED",
]);

export const MEMORY_ONLY = "Solo saving is unavailable. Progress will be lost when you leave.";
export const REOPEN_TO_SAVE = "Solo saving is paused for this page. Reopen the game to save progress.";

export interface ProgressReady {
  hosted: boolean;
  standalone?: boolean;
  storage?: RuntimeStorage;
}

export function hasProgressCapability(capabilities: readonly RuntimeCapability[]): boolean {
  return STORAGE_CAPABILITIES.some(capability => capabilities.includes(capability));
}

export function canUseProgress(capabilities: readonly RuntimeCapability[]): boolean {
  return STORAGE_CAPABILITIES.every(capability => capabilities.includes(capability));
}

export function lostStorageAuthority(code: unknown): boolean {
  return AUTHORITY_ERRORS.has(code);
}
