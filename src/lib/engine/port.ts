/** The model's side of the line to the page, with typed messages. */
export interface Port<In, Out> {
  send(message: Out, handOver?: Transferable[]): void;
  /** Messages are handled one after another, in order. */
  listen(handle: (message: In) => Promise<void> | void): void;
}

interface Line {
  postMessage(message: unknown, transfer: Transferable[]): void;
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  /** Only the line of a frame has to be told that someone listens. */
  start?(): void;
}

/** A worker talks to the page through its global scope. The project uses the types of a page, where that is something else. */
let line = globalThis as unknown as Line;

/** A frame gets its line from the page. Call this before the code of the model is loaded. */
export function answerThrough(given: MessagePort): void {
  line = given;
}

export function openPort<In, Out>(onError: (error: unknown) => Out): Port<In, Out> {
  const send = (message: Out, handOver: Transferable[] = []) => line.postMessage(message, handOver);
  let queue: Promise<void> = Promise.resolve();
  return {
    send,
    listen(handle) {
      line.addEventListener("message", ({ data }) => {
        queue = queue.then(() => handle(data as In)).catch((error: unknown) => send(onError(error)));
      });
      line.start?.();
    },
  };
}

/** This many pictures in a row may go wrong before the worker gives up. */
const MOST_FAILURES = 5;

/**
 * Lets single pictures fail. A video of hours has some that cannot be read, and none of them may stop
 * everything. When one after the other fails, the model itself is broken.
 */
export function forgive(onSkip: () => void): (look: () => Promise<void>) => Promise<void> {
  let failures = 0;
  return async (look) => {
    try {
      await look();
      failures = 0;
    } catch (error) {
      failures += 1;
      if (failures >= MOST_FAILURES) throw error;
      onSkip();
    }
  };
}

/** A short reason a person can read, from whatever was thrown. */
export function reasonOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.length > 240 ? `${text.slice(0, 240)}…` : text;
}

/** Tells the page when the graphics card drops the connection, for example after a driver reset. */
export function watchForLoss(device: GPUDevice, tell: (message: string) => void): void {
  void device.lost.then(({ reason, message }) => {
    if (reason !== "destroyed") tell(message || "The graphics card stopped answering.");
  });
}
