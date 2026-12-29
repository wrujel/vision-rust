import type { Runner } from "./open-model";
import type { Progress } from "./protocol";

/** What the page shows about a model. */
export type Status =
  | { state: "off" }
  | { state: "loading"; share: number; bytes?: number }
  | { state: "preparing" }
  | { state: "ready" }
  | { state: "failed"; message: string };

interface Handlers<Out> {
  onStatus(status: Status): void;
  /** Everything that is not progress. */
  onMessage(message: Exclude<Out, Progress>): void;
}

/**
 * The page's side of one model worker. It takes one frame at a time: while it is busy, frames are
 * skipped and not queued, so its answers are always about the newest picture.
 */
export class Helper<In extends { type: string }, Out extends { type: string }> {
  readonly #worker: Runner;
  readonly #handlers: Handlers<Out>;
  #ready = false;
  /** When the picture was handed over that is being looked at now. */
  #busySince: number | null = null;
  #ticket = 0;

  constructor(worker: Runner, handlers: Handlers<Out>) {
    this.#worker = worker;
    this.#handlers = handlers;
    worker.addEventListener("message", (event) => this.#receive((event as MessageEvent<Out>).data));
    worker.addEventListener("error", (event) =>
      this.#fail((event as ErrorEvent).message || "The model stopped unexpectedly."),
    );
  }

  /** Whether a frame would be looked at right now. */
  get wantsFrame(): boolean {
    return this.#ready && this.#busySince === null;
  }

  /** Milliseconds since the last picture was handed over, or 0 when its answer is there. */
  get waiting(): number {
    return this.#busySince === null ? 0 : performance.now() - this.#busySince;
  }

  send(message: In, handOver: Transferable[] = []): void {
    this.#worker.postMessage(message, handOver);
  }

  /** Hands over a frame and returns the number its answer will carry. */
  look(build: (ticket: number) => { message: In; handOver: Transferable[] }): number {
    this.#ticket += 1;
    const { message, handOver } = build(this.#ticket);
    // Only a picture that was really handed over will get an answer.
    this.send(message, handOver);
    this.#busySince = performance.now();
    return this.#ticket;
  }

  stop(): void {
    this.#ready = false;
    this.#worker.terminate();
  }

  /** Gives up on a worker that does not answer any more. */
  giveUp(message: string): void {
    this.#fail(message);
  }

  #receive(message: Out): void {
    const progress = message as unknown as Progress;
    switch (progress.type) {
      case "loading":
        this.#handlers.onStatus({ state: "loading", share: progress.share, bytes: progress.bytes });
        return;
      case "preparing":
        this.#handlers.onStatus({ state: "preparing" });
        return;
      case "skipped":
        this.#busySince = null;
        return;
      case "failed":
        this.#fail(progress.message);
        return;
    }
    if (message.type === "ready") {
      this.#ready = true;
      this.#handlers.onStatus({ state: "ready" });
    }
    if (message.type === "answer") this.#busySince = null;
    this.#handlers.onMessage(message as Exclude<Out, Progress>);
  }

  #fail(message: string): void {
    this.#ready = false;
    this.#handlers.onStatus({ state: "failed", message });
  }
}
