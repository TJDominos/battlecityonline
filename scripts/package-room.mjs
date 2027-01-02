import { readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
const { backend } = JSON.parse(readFileSync(new URL("../randseed.fullstack.json", import.meta.url), "utf8"));

await build({
  root,
  configFile: false,
  publicDir: false,
  define: { HOSTED_ROOM_PACKAGE: true },
  ssr: { noExternal: ["@randseed/server-sdk"] },
  build: {
    ssr: "server/entry.ts",
    target: "node24",
    outDir: dirname(backend.entrypoint),
    emptyOutDir: true,
    rollupOptions: {
      output: { entryFileNames: basename(backend.entrypoint), inlineDynamicImports: true },
    },
  },
});
