import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { youtubeExtractPlugin } from "./vite.youtube-plugin";
import { readdirSync, readFileSync } from "node:fs";

/* The character maps of the PDF reader go into the build as they are
   (src/lib/ingest/pdf.ts asks for them by name). */
const pdfCharacterMaps = {
  name: "pdf-character-maps",
  generateBundle(this: { emitFile(f: { type: "asset"; fileName: string; source: Uint8Array }): string }) {
    const from = "node_modules/pdfjs-dist/cmaps";
    for (const f of readdirSync(from)) this.emitFile({ type: "asset", fileName: `cmaps/${f}`, source: readFileSync(`${from}/${f}`) });
  },
};

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react(), tailwindcss(), youtubeExtractPlugin(), pdfCharacterMaps],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
