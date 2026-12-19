import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The specimen of motion: the real components of the console on a page of their own.
// Built with, from packages/ui (the folder is given relative to this one):
//   bunx vite build --config .impeccable/review/motion/vite.config.ts --outDir ./site-before --emptyOutDir
//   bun .impeccable/review/motion/inline.ts
// One script without a second chunk, so that inline.ts can fold the page into one file.
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "./",
  plugins: [react()],
  build: {
    outDir: "site",
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
