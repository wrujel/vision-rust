import { Meter, RESTING, type Pace } from "./engine/meter";

/** What works on the pictures: the three models, and the page itself. */
export type Worker = "detector" | "words" | "marker" | "page";

export interface Use {
  pace: Pace;
  /** Bytes in the computer's memory. Null where the browser does not tell. */
  memory: number | null;
  /** Bytes on the graphics card that the models asked for. */
  graphics: number;
}

const IDLE: Use = { pace: RESTING, memory: null, graphics: 0 };
const WORKERS: Worker[] = ["detector", "words", "marker", "page"];
/** Milliseconds between two looks at the memory. Each one makes the browser clean up a little. */
const MEMORY_RHYTHM = 10_000;

/** Whose memory it is, by the address of the worker or frame. */
const ownerOf = (url: string): Worker =>
  WORKERS.find((name) => new RegExp(`/${name}\\.worker|/model\\.html\\?${name}`).test(url)) ?? "page";

/** Measures what the page and its models use. A page cannot see how busy the whole computer is. */
export class Usage {
  uses = $state.raw<Record<Worker, Use>>({ detector: IDLE, words: IDLE, marker: IDLE, page: IDLE });
  /** Bytes that all of them hold together. The memory is null until the browser has told it. */
  readonly together = $derived.by(() => {
    const all = Object.values(this.uses);
    const memory = all.some((use) => use.memory === null) ? null : all.reduce((sum, use) => sum + use.memory!, 0);
    return { memory, graphics: all.reduce((sum, use) => sum + use.graphics, 0) };
  });
  readonly #meters = new Map(WORKERS.map((name) => [name, new Meter()]));
  readonly #graphics = new Map<Worker, number>();
  #memory: ReadonlyMap<Worker, number> | null = null;
  #isStopped = false;

  /** Notes one finished piece of work: how long it was waited for and how long it took. */
  note(who: Worker, delay: number, work: number, graphics?: number): void {
    this.#meters.get(who)!.note(delay, work);
    if (graphics !== undefined) this.#graphics.set(who, graphics);
  }

  /** Does something for the page and notes how long it took. */
  time<T>(work: () => T): T {
    const start = performance.now();
    const result = work();
    const took = performance.now() - start;
    this.note("page", took, took);
    return result;
  }

  /** Brings `uses` up to date. */
  refresh(): void {
    const use = (who: Worker): Use => ({
      pace: this.#meters.get(who)!.pace(),
      memory: this.#memory && (this.#memory.get(who) ?? 0),
      graphics: this.#graphics.get(who) ?? 0,
    });
    this.uses = { detector: use("detector"), words: use("words"), marker: use("marker"), page: use("page") };
  }

  /** A model was put away with everything it held. */
  drop(who: Worker): void {
    this.#graphics.delete(who);
  }

  /** Asks the browser for the memory again and again. */
  async watchMemory(): Promise<void> {
    while (!this.#isStopped && self.crossOriginIsolated && performance.measureUserAgentSpecificMemory) {
      try {
        const { breakdown } = await performance.measureUserAgentSpecificMemory();
        const memory = new Map<Worker, number>();
        for (const { bytes, attribution } of breakdown) {
          const owner = ownerOf(attribution[0]?.url ?? "");
          memory.set(owner, (memory.get(owner) ?? 0) + bytes);
        }
        this.#memory = memory;
      } catch {
        return; // The browser does not tell. Everything else still works.
      }
      await new Promise((resolve) => setTimeout(resolve, MEMORY_RHYTHM));
    }
  }

  stop(): void {
    this.#isStopped = true;
  }
}
