import { readFile } from "node:fs/promises";

const config = new URL("../../randseed.fullstack.json", import.meta.url);

export default async function verifyBuild({ assert }) {
  const { frontend, backend, room } = JSON.parse(await readFile(config, "utf8"));
  const root = new URL("../../", import.meta.url);
  const document = await readFile(new URL(`${frontend.assetsPath}/index.html`, root), "utf8");
  const script = document.match(/<script type="module"[^>]*src="(\.\/assets\/[^"/]+\.js)"/);
  assert.ok(script, "The browser artifact references a bundled entry script.");
  const bundle = await readFile(new URL(script[1], new URL(`${frontend.assetsPath}/`, root)));
  assert.ok(bundle.length > 0, "The browser entry script is present in the artifact.");

  const { openGame } = await import(new URL(backend.entrypoint, root).href);
  const lobby = openGame();
  const manifest = lobby.manifest();
  assert.equal(room.allocationPolicy, "open");
  assert.equal(manifest.title, "Tank Battle Online");
  assert.equal(manifest.minPlayers, 1);
  assert.equal(manifest.maxPlayers, 16);
  assert.equal(manifest.activeRosterVersion, 1);
  assert.equal(manifest.playerViewMode, "private");
}
