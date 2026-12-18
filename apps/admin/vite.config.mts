import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The panel is served only on this machine. The dev proxy forwards /api to the
// homologation API on the same host, so the API needs no extra CORS origin.
export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: { "/api": { target: "http://127.0.0.1:3001", changeOrigin: false } },
  },
  preview: { host: "127.0.0.1", port: 5174, strictPort: true },
  build: { outDir: "dist", sourcemap: false },
});
