import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  resolve: { alias: [{ find: /^phaser$/, replacement: "phaser/dist/phaser.esm.js" }] },
  optimizeDeps: { exclude: ["phaser"] },
  plugins: [{
    name: "phaser-local-window-input",
    enforce: "pre",
    transform(code, id) {
      if (!id.endsWith("/node_modules/phaser/dist/phaser.esm.js")) return;
      // Keep Phaser's pointer and touch listeners inside the game document.
      return code.replaceAll("window.top", "window");
    },
  }],
  server: {
    fs: {
      deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/private/**"],
    },
    watch: { ignored: ["**/private/**", "**/.local/**"] },
  },
});
