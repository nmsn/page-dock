import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const releaseDir = fileURLToPath(new URL("./release", import.meta.url));

export default defineConfig({
  base: "./",
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    // Packaging writes here; it must not reload the running development app.
    watch: { ignored: [`${releaseDir}/**`] },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
