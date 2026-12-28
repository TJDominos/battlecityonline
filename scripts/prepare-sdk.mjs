import { execFileSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);
const browser = {
  sha: "347d53dd35535de67f18ec9f17c096cb3ee8d4b9",
  directory: "browser",
  tsconfig: "tsconfig.json",
  archivePaths: ["packages/game-sdk/package.json", "packages/game-sdk/tsconfig.json", "packages/game-sdk/src"],
  strip: 2,
};
const server = {
  sha: "1989be912d3819760c29a6607ac4db91bbd691d9",
  directory: "server",
  tsconfig: "node/tsconfig.json",
  archivePaths: ["package.json", "node/tsconfig.json", "node/src"],
  strip: 0,
};

function sourceContains(directory, sha) {
  try {
    execFileSync("git", ["-C", directory, "cat-file", "-e", `${sha}^{commit}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function findGamecreator() {
  if (process.env.RANDSEED_GAMECREATOR_SOURCE) return resolve(process.env.RANDSEED_GAMECREATOR_SOURCE);
  for (let path = root; path !== dirname(path); path = dirname(path)) {
    if (existsSync(join(path, ".git")) && sourceContains(path, browser.sha)) return path;
  }
  return undefined;
}

function stageArchive(sdk, repo, target) {
  const archive = join(target, ".sources.tar");
  const fd = openSync(archive, "w");
  try {
    execFileSync("git", ["-C", repo, "archive", sdk.sha, ...sdk.archivePaths], {
      stdio: ["ignore", fd, "inherit"],
    });
  } finally {
    closeSync(fd);
  }
  execFileSync("tar", ["-xf", archive, "--strip-components", String(sdk.strip), "-C", target], { stdio: "inherit" });
  unlinkSync(archive);
}

function prepare(sdk, repo) {
  const target = join(root, ".local", "sdk", sdk.directory);
  const marker = join(target, ".snapshot");
  const index = join(target, dirname(sdk.tsconfig), "dist", "index.js");
  if (existsSync(marker) && existsSync(index) && readFileSync(marker, "utf8") === sdk.sha) return;
  if (!repo || !sourceContains(repo, sdk.sha)) {
    throw new Error(`SDK commit ${sdk.sha} is missing. Set RANDSEED_GAMECREATOR_SOURCE or RANDSEED_SERVER_SDK_SOURCE to the corresponding checkout.`);
  }
  mkdirSync(target, { recursive: true });
  stageArchive(sdk, repo, target);
  execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", join(target, sdk.tsconfig)], { stdio: "inherit" });
  writeFileSync(marker, sdk.sha);
}

const gamecreator = findGamecreator();
prepare(browser, gamecreator);
prepare(server, process.env.RANDSEED_SERVER_SDK_SOURCE ?? (gamecreator && resolve(gamecreator, "../RandseedSDK")));
