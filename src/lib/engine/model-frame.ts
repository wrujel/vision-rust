/** The inside of `model.html`: runs one model in a hidden frame. See `open-model.ts` for the reason. */
import type { ModelName } from "./open-model";
import { answerThrough, reasonOf } from "./port";

const MODELS: Record<ModelName, () => Promise<unknown>> = {
  detector: () => import("./detector.worker"),
  words: () => import("./words.worker"),
  marker: () => import("./marker.worker"),
};

addEventListener("message", ({ source, ports: [line] }) => {
  if (source !== parent || !line) return;
  answerThrough(line);
  MODELS[location.search.slice(1) as ModelName]().catch((error: unknown) =>
    line.postMessage({ type: "failed", message: reasonOf(error) }),
  );
});
