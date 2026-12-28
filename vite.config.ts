import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defaultClientConditions, defineConfig } from "vite";
import { runtimeFiles } from "./scripts/runtime-files.ts";

/**
 * Isolates the page, which WebAssembly needs for several threads, without asking anything of the
 * YouTube player inside it. Browsers that do not know the header ignore it and use one thread.
 */
const headers = { "Document-Isolation-Policy": "isolate-and-credentialless" };

export default defineConfig({
  plugins: [svelte(), runtimeFiles()],
  resolve: {
    // Picks the build of ONNX Runtime that loads its WebAssembly from /runtime/.
    conditions: ["onnxruntime-web-use-extern-wasm", ...defaultClientConditions],
  },
  optimizeDeps: { exclude: ["onnxruntime-web", "@mediapipe/tasks-vision"] },
  worker: { format: "es" },
  build: {
    target: "es2023",
    assetsInlineLimit: 0,
    // The page itself, and the hidden frame that a model runs in.
    rolldownOptions: { input: ["index.html", "model.html"] },
  },
  server: { headers },
  preview: { headers },
});
