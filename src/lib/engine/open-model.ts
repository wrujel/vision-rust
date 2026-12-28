export type ModelName = "detector" | "words" | "marker";

/** Something that runs a model and answers messages, such as a worker. */
export interface Runner extends EventTarget {
  postMessage(message: unknown, handOver: Transferable[]): void;
  /** Ends it at once, with everything it holds. */
  terminate(): void;
}

/**
 * Chrome and its relatives. In their workers the graphics card must not be used.
 *
 * Chrome is trying out a new way for workers to hear back from the graphics card. Chrome 158 calls
 * it `WebGPUMultithreadDawnWireOnWorkers` and has it switched on for some people. Answers then arrive
 * on another thread, the one that carries every message of the page. Now and then that thread and
 * the worker wait for each other forever, because each holds what the other needs. From then on the
 * whole page stands still. With this detector it once took 29 minutes. `docs/chrome-worker-freeze.md`
 * has the details and a small page that freezes within a minute.
 *
 * No page can find out whether this is switched on. But it only concerns workers, so here the models
 * run on the page's own thread. A picture holds that up for a few milliseconds at a time.
 */
const isChromium = "userAgentData" in navigator;

/** Starts the code of a model: in a worker, or in a hidden frame when a worker could lock up. */
export function openModel(name: ModelName, usesCard = true): Runner {
  if (usesCard && isChromium) return new ModelFrame(name);
  // The bundler finds the files of workers only when they are written out like this.
  switch (name) {
    case "detector":
      return new Worker(new URL("./detector.worker.ts", import.meta.url), { type: "module", name });
    case "words":
      return new Worker(new URL("./words.worker.ts", import.meta.url), { type: "module", name });
    case "marker":
      return new Worker(new URL("./marker.worker.ts", import.meta.url), { type: "module", name });
  }
}

/**
 * Behaves like a worker, but works on the page's own thread. A frame has its own memory and its own
 * connection to the graphics card, and all of that is gone when the frame is removed.
 */
class ModelFrame extends EventTarget implements Runner {
  readonly #frame = document.createElement("iframe");
  readonly #line: MessagePort;

  constructor(name: ModelName) {
    super();
    const { port1, port2 } = new MessageChannel();
    this.#line = port1;
    port1.onmessage = ({ data }) => this.dispatchEvent(new MessageEvent("message", { data }));

    const frame = this.#frame;
    frame.hidden = true;
    frame.src = `${import.meta.env.BASE_URL}model.html?${name}`;
    frame.addEventListener("load", () => {
      // Without a connection the browser shows its own page there, which nobody can talk to.
      if (frame.contentDocument) frame.contentWindow!.postMessage(null, location.origin, [port2]);
      else this.dispatchEvent(new ErrorEvent("error", { message: "A part of this page could not be loaded." }));
    });
    document.body.append(frame);
  }

  postMessage(message: unknown, handOver: Transferable[]): void {
    this.#line.postMessage(message, handOver);
  }

  terminate(): void {
    this.#line.close();
    this.#frame.remove();
  }
}
