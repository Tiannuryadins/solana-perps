import { defineConfig } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

export default defineConfig({
  // GitHub Pages serves the repo at /solana-perps/
  base: "/solana-perps/",
  plugins: [
    nodePolyfills({
      include: ["buffer"],
      globals: { Buffer: true, global: true },
    }),
  ],
  define: {
    global: "globalThis",
  },
  optimizeDeps: {
    include: ["@pm-amm/sdk", "@pm-amm/sdk/math", "@anchor-lang/core", "buffer", "bs58"],
  },
  build: {
    target: "es2020",
    outDir: "dist",
    sourcemap: false,
  },
});
