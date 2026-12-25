import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5179,
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:4179",
      "/project": "http://127.0.0.1:4179",
      "/renders": "http://127.0.0.1:4179",
      "/fonts": "http://127.0.0.1:4179",
      "/ml-universal-runtime.js": "http://127.0.0.1:4179",
      "/__ml-preview-media.js": "http://127.0.0.1:4179",
      "/ws": {
        target: "ws://127.0.0.1:4179",
        ws: true
      }
    }
  }
});
