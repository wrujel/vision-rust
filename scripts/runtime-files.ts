import { createReadStream, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { Plugin } from "vite";

/**
 * The model runtimes load their own WebAssembly files by address. Bundling those files breaks
 * them (their worker threads would start the whole app again), so they are served untouched
 * under /runtime/, both by the dev server and in the build.
 */
const PACKAGES: Record<string, { from: string; files: string[] }> = {
  "onnxruntime-web": {
    from: "dist",
    files: [
      "ort-wasm-simd-threaded.asyncify.mjs",
      "ort-wasm-simd-threaded.asyncify.wasm",
      "ort-wasm-simd-threaded.mjs",
      "ort-wasm-simd-threaded.wasm",
    ],
  },
  "@mediapipe/tasks-vision": {
    from: "wasm",
    // Workers load the first pair, frames the second.
    files: [
      "mask_tracker_wasm_module_internal.js",
      "mask_tracker_wasm_module_internal.wasm",
      "mask_tracker_wasm_internal.js",
      "mask_tracker_wasm_internal.wasm",
    ],
  },
};

const require = createRequire(import.meta.url);

/** Walks up from a package's entry file to its folder; not every package exports package.json. */
function packageFolder(name: string): string {
  let folder = path.dirname(require.resolve(name));
  while (path.basename(path.dirname(folder)) !== "node_modules" && !folder.endsWith(path.normalize(name))) {
    const parent = path.dirname(folder);
    if (parent === folder) throw new Error(`Cannot find the folder of ${name}`);
    folder = parent;
  }
  return folder;
}

function findFiles(): Map<string, string> {
  const files = new Map<string, string>();
  for (const [name, { from, files: names }] of Object.entries(PACKAGES)) {
    const folder = path.join(packageFolder(name), from);
    for (const file of names) files.set(file, path.join(folder, file));
  }
  return files;
}

export function runtimeFiles(): Plugin {
  const files = findFiles();
  return {
    name: "vision-rust-runtime-files",
    configureServer(server) {
      server.middlewares.use("/runtime", (request, response, next) => {
        const name = path.basename(new URL(request.url ?? "/", "http://dev").pathname);
        const file = files.get(name);
        if (!file) return next();
        response.setHeader("Content-Type", name.endsWith(".wasm") ? "application/wasm" : "text/javascript");
        response.setHeader("Content-Length", statSync(file).size);
        response.setHeader("Cache-Control", "max-age=3600");
        createReadStream(file).pipe(response);
      });
    },
    generateBundle() {
      // Workers are bundled separately and would add the files a second time.
      if (this.environment.name !== "client" || this.meta.watchMode) return;
      for (const [name, file] of files) {
        this.emitFile({
          type: "asset",
          fileName: `runtime/${name}`,
          source: readFileSync(file),
        });
      }
    },
  };
}
