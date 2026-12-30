/** Messages between the page and its model workers. */

/** Where a model runs: on the graphics card (WebGPU) or on the processor (WebAssembly). */
export type Backend = "graphics" | "processor";

/** One way of running the detector. */
export interface Choice {
  backend: Backend;
  /** The full model instead of the quick one. Only a graphics card has the strength for it. */
  exact: boolean;
  /** The small model for phones. It runs on the processor. */
  light: boolean;
}

/** The colour grid that travels with each answer, so the core can notice scene cuts. */
export const GRID = { columns: 16, rows: 12 } as const;

/** A box in shares of the picture. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A box from the detector, and what kind of thing it shows: a label, or 0 when that is unsure. */
export type Guess = Box & { kind: number };

/** Sent by every worker. */
export type Progress =
  /** `bytes` is the size of everything that is being fetched. */
  | { type: "loading"; share: number; bytes?: number }
  /** The file is there; the model is being built and checked. */
  | { type: "preparing" }
  /** This one picture could not be used. The next one may be fine. */
  | { type: "skipped" }
  | { type: "failed"; message: string };

/** What every answer tells about the work behind it. */
export interface Effort {
  ticket: number;
  milliseconds: number;
  /** Bytes of graphics memory that the worker holds. */
  graphics: number;
}

export type ToDetector = ({ type: "start" } & Choice) | { type: "frame"; frame: VideoFrame; ticket: number };

export type FromDetector =
  | Progress
  | { type: "ready"; backend: Backend; card: string; milliseconds: number }
  | ({
      type: "answer";
      scores: Float32Array;
      boxes: Float32Array;
      names: number;
      grid: Float32Array;
    } & Effort);

export type ToWords =
  { type: "start" } | { type: "words"; words: string[] } | { type: "frame"; frame: VideoFrame; ticket: number };

export type FromWords =
  Progress | { type: "ready" } | ({ type: "answer"; found: (Box & { word: number; score: number })[] } & Effort);

export type ToMarker =
  | { type: "start" }
  /** Starts following what the box holds in this frame. The worker says when it is ready to go on. */
  | { type: "mark"; id: number; frame: VideoFrame; box: Guess }
  | { type: "drop"; id: number }
  /** The scene changed: look for the marked things again instead of following blindly. */
  | { type: "lost" }
  /** `candidates` are boxes from the detector where a lost thing could be. */
  | { type: "frame"; frame: VideoFrame; ticket: number; candidates: Guess[] };

export type FromMarker =
  | Progress
  | { type: "ready" }
  | { type: "marked"; id: number }
  | ({ type: "answer"; found: (Box & { id: number; score: number })[] } & Effort);
