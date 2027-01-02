// The package installer prepares the Git SDK. Verify the installed public entry points.
import { RoomClient, RuntimeClient } from "#browser-sdk";
import { createGameServer } from "#server-sdk";

if ([RoomClient, RuntimeClient, createGameServer].some(entry => typeof entry !== "function")) {
  throw new Error("The installed RandSeed SDKs are missing required entry points. Run npm ci in a clean dependency tree.");
}
