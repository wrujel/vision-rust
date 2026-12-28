import type * as Ort from "onnxruntime-web";
import type { Backend } from "./protocol";

export type { Ort };

/** More threads than this hardly help and would starve the rest of the page. */
const MOST_THREADS = 4;

/**
 * Loads the build of ONNX Runtime that fits. The package's plain import must not be used: it
 * still brings an older, slower engine for the graphics card.
 */
export async function loadOrt(backend: Backend): Promise<typeof Ort> {
  const graphics = backend === "graphics";
  const ort = (graphics ? await import("onnxruntime-web/webgpu") : await import("onnxruntime-web/wasm")) as typeof Ort;
  const file = graphics ? "ort-wasm-simd-threaded.asyncify" : "ort-wasm-simd-threaded";
  const folder = new URL(`${import.meta.env.BASE_URL}runtime/`, self.location.origin);
  ort.env.wasm.wasmPaths = { mjs: new URL(`${file}.mjs`, folder), wasm: new URL(`${file}.wasm`, folder) };
  // Several threads need an isolated page. Next to the graphics card one is enough.
  ort.env.wasm.numThreads =
    graphics || !self.crossOriginIsolated ? 1 : Math.min(MOST_THREADS, Math.ceil(navigator.hardwareConcurrency / 2));
  ort.env.logLevel = "error";
  if (graphics) ort.env.webgpu.powerPreference = "high-performance";
  return ort;
}

export async function buildSession(
  ort: typeof Ort,
  model: Uint8Array,
  backend: Backend,
): Promise<Ort.InferenceSession> {
  // One provider only: a model that cannot run on the graphics card must fail here, where the
  // page can switch to the processor file, and not crawl along unnoticed.
  return ort.InferenceSession.create(model, {
    executionProviders: [backend === "graphics" ? "webgpu" : "wasm"],
    graphOptimizationLevel: "all",
  });
}

/** The graphics device the runtime works on. Sharing it keeps frames on the graphics card. */
export async function graphicsDevice(ort: typeof Ort): Promise<GPUDevice> {
  return (await ort.env.webgpu.device) as GPUDevice;
}
