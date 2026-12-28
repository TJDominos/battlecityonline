import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { expect } from "@playwright/test";

const GAME_ID = "ironwood-platform-fixture";
const root = fileURLToPath(new URL("../", import.meta.url));

function runtimeBootstrap() {
  const source = process.env.RANDSEED_GAMECREATOR_SOURCE;
  if (!source) throw new Error("Set RANDSEED_GAMECREATOR_SOURCE to the Gamecreator checkout.");
  const pin = readFileSync(new URL("../.local/sdk/browser/.snapshot", import.meta.url), "utf8");
  try {
    return execFileSync("git", ["-C", source, "show", pin + ":worker/src/runtime-channel.js"], { encoding: "utf8" });
  } catch {
    throw new Error("Could not read the pinned Worker runtime bootstrap.");
  }
}

function startGame(createPlatform, createState, step, pickupTicks) {
  const platform = createPlatform();
  let lastPair;
  let tick = 0;
  document.querySelector("#unlock").onclick = () => platform.unlock();
  document.querySelector("#fullscreen").onclick = async () => {
    document.body.dataset.fullscreen = String(await platform.fullscreen());
  };
  globalThis.game = {
    platform,
    async status() {
      const { hosted, storage } = await platform.ready;
      return { hosted, storage: Boolean(storage) };
    },
    cue(kind, tickGap = 1) {
      const previous = createState("solo");
      previous.tick = tick;
      const next = step(previous, {
        p1: { dir: null, fire: kind === "fire", seq: 1, fireSeq: kind === "fire" ? 1 : 0 },
      });
      next.tick = tick += tickGap;
      if (kind === "hit") {
        previous.effects.push({ x: 32, y: 32, ttl: 1 });
        next.effects.push({ x: 64, y: 64, ttl: 5 });
      }
      if (kind === "pickup") {
        next.seed++;
        Object.assign(next.players[0], { pickupKind: "star", pickupTicks });
      }
      if (kind === "respawn") Object.assign(next.players[0], { cooldown: 14, lives: 2 });
      lastPair = [previous, next];
      platform.play(...lastPair);
    },
    replay() { platform.play(...lastPair); },
  };
  document.body.dataset.fixtureReady = "true";
}

function startShell(RuntimeHostBridge, createGameRuntimeState, mountRuntimeDocument, gameId) {
  let saved = null;
  let pending = 0;
  let unmount;
  globalThis.mountGame = (source, options = {}) => {
    unmount?.();
    const frame = document.createElement("iframe");
    frame.sandbox = "allow-scripts allow-same-origin";
    document.body.append(frame);
    const calls = [];
    const capabilities = ["runtime.getState", "sound.setMuted"];
    if (options.display) capabilities.push("display.requestFullscreen");
    if (options.storage) capabilities.push("storage.getProgress", "storage.saveProgress", "storage.flush");
    globalThis.shell = { calls, viewport: null, fullscreen: false };
    const bridge = new RuntimeHostBridge({
      frame, gameId, runtimeOrigin: new URL(source).origin, capabilities,
      initialState: createGameRuntimeState(options.muted),
      onViewportChange(viewport) { shell.viewport = viewport; },
      async onRequestFullscreen() {
        calls.push("display.requestFullscreen");
        return shell.fullscreen;
      },
      async onStorageRequest(method, payload) {
        calls.push(method);
        if (method === "storage.getProgress") return saved;
        if (method === "storage.saveProgress") {
          saved = { ...payload, revision: (saved?.revision ?? 0) + 1 };
          pending = 1;
          return { status: "queued" };
        }
        const flushed = pending;
        pending = 0;
        if (flushed) bridge.notifyProgressSync({ slotId: "auto", status: "synced" });
        return { flushed, pending };
      },
    });
    shell.setMuted = muted => bridge.setState(createGameRuntimeState(muted));
    shell.remount = () => mountGame(source, options);
    bridge.start();
    const dispose = mountRuntimeDocument(frame, source, gameId, shell.remount);
    unmount = () => {
      bridge.stop();
      dispose();
      frame.remove();
    };
  };
}

function runtimeHead(url, bootstrap) {
  const host = url.searchParams.get("host");
  const hostMeta = host ? `<meta name="randseed-host-origin" content="${new URL(host).origin}">` : "";
  const gameMeta = url.searchParams.has("no-id") ? "" : `<meta name="randseed-game-id" content="${GAME_ID}">`;
  const localMeta = url.searchParams.has("local") ? '<meta name="ironwood-local-room" content="enabled">' : "";
  return `${hostMeta}${gameMeta}${localMeta}<script>${bootstrap}</script>`;
}

function gamePage(url, bootstrap) {
  return `<!doctype html><html><head>${runtimeHead(url, bootstrap)}</head>
<body><button id="unlock">Unlock</button><button id="fullscreen">Fullscreen</button>
<script type="module">
import { createPlatform } from "/src/platform.ts";
import { MAX_PICKUP_TICKS } from "/src/model.ts";
import { createState, step } from "/src/simulation.ts";
(${startGame})(createPlatform, createState, step, MAX_PICKUP_TICKS);
</script></body></html>`;
}

function shellPage() {
  return `<!doctype html><body><script type="module">
import { createGameRuntimeState, RuntimeHostBridge, mountRuntimeDocument } from "/.local/sdk/browser/dist/host.js";
(${startShell})(RuntimeHostBridge, createGameRuntimeState, mountRuntimeDocument, ${JSON.stringify(GAME_ID)});
</script></body>`;
}

function appRuntimeHtml(bootstrap) {
  return {
    name: "fixture-runtime-bootstrap",
    config: () => ({ optimizeDeps: { include: ["phaser"] } }),
    transformIndexHtml(html, context) {
      const url = new URL(context.originalUrl ?? context.path, "http://127.0.0.1");
      return html.replace("<head>", "<head>" + runtimeHead(url, bootstrap));
    },
  };
}

async function startServer(t, path, render, cacheDir, plugins = []) {
  const server = createHttpServer();
  const vite = await createServer({
    root, configFile: false, cacheDir, plugins, optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: { server }, watch: null },
  });
  t.after(() => vite.close());
  server.on("request", (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    if (url.pathname === path) {
      response.writeHead(200, { "Content-Type": "text/html" }).end(render(url));
    } else {
      vite.middlewares(request, response);
    }
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return new URL(path, `http://127.0.0.1:${server.address().port}`);
}

export async function startHarness(t) {
  const bootstrap = runtimeBootstrap();
  const game = await startServer(
    t, "/platform-fixture.html", url => gamePage(url, bootstrap), ".local/platform-game-vite", [appRuntimeHtml(bootstrap)],
  );
  const shell = await startServer(t, "/shell-fixture.html", shellPage, ".local/platform-shell-vite");
  game.searchParams.set("host", shell.origin);
  return { game, shell, app: new URL("/" + game.search, game) };
}

export function observeAudio() {
  const NativeAudioContext = window.AudioContext;
  const probe = { waves: [] };
  window.soundProbe = probe;
  window.AudioContext = class extends NativeAudioContext {
    constructor() {
      super();
      probe.context = this;
      probe.output = undefined;
    }

    createGain() {
      const node = super.createGain();
      if (this === probe.context && !probe.output) probe.output = node;
      return node;
    }

    createOscillator() {
      const oscillator = super.createOscillator();
      const start = oscillator.start.bind(oscillator);
      oscillator.start = time => {
        probe.waves.push({ waveform: oscillator.type, time });
        start(time);
      };
      return oscillator;
    }
  };
}

export async function expectGain(frame, value) {
  await expect.poll(() => frame.locator("body").evaluate(() => soundProbe.output?.gain.value))
    .toBeCloseTo(value);
}

export async function waveforms(frame) {
  return frame.locator("body").evaluate(() => soundProbe.waves.map(wave => wave.waveform));
}
