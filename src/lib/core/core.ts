import type { Arrival, Mark, Pattern, Report, Source, Thing, Thread } from "./types";

/** The functions of `core/src/wasm.rs`. Addresses are byte offsets into `memory`. */
interface Door {
  memory: WebAssembly.Memory;
  session_new(): number;
  session_free(session: number): void;
  numbers(session: number, length: number): number;
  text(session: number, length: number): number;
  arrive(session: number, time: number, aspect: number): number;
  see(session: number, source: number, time: number): void;
  see_detr(session: number, guesses: number, names: number, time: number): void;
  show(session: number, time: number): number;
  peek(session: number, time: number): number;
  shown(session: number): number;
  set_patterns(session: number): number;
  report(session: number): number;
  threads(session: number, from: number, to: number): number;
  marks(session: number, from: number, to: number, columns: number): number;
  numbers_at(session: number): number;
  text_at(session: number): number;
  revision(session: number): number;
  reset(session: number): void;
}

const NUMBERS_PER_THING = 8;
const NUMBERS_PER_MARK = 3;

/**
 * The Rust core: follows things, checks patterns, keeps the timeline.
 *
 * The core's memory can move during any call, so every read and write looks it up again.
 */
export class Core {
  readonly #door: Door;
  readonly #session: number;

  private constructor(door: Door) {
    this.#door = door;
    this.#session = door.session_new();
  }

  static async load(file: BufferSource | Response | Promise<Response>): Promise<Core> {
    const { instance } =
      file instanceof ArrayBuffer || ArrayBuffer.isView(file)
        ? await WebAssembly.instantiate(file as BufferSource)
        : await WebAssembly.instantiateStreaming(file as Response | Promise<Response>);
    return new Core(instance.exports as unknown as Door);
  }

  /** Announces a frame. Call it before `seeDetr` or `see` for the same frame. */
  arrive(grid: Float32Array | null, time: number, aspect: number): Arrival {
    this.#write(grid ?? new Float32Array());
    const flags = this.#door.arrive(this.#session, time, aspect);
    return { jumped: (flags & 1) !== 0, cut: (flags & 2) !== 0 };
  }

  /** Takes the raw answer of the detector: all scores, then all boxes. */
  seeDetr(scores: Float32Array, boxes: Float32Array, names: number, time: number): void {
    const guesses = boxes.length / 4;
    this.#write(scores, boxes);
    this.#door.see_detr(this.#session, guesses, names, time);
  }

  /** Takes boxes from a slower model. */
  see(source: Source, found: Omit<Thing, "id" | "source">[], time: number): void {
    this.#write(new Float32Array(found.flatMap((b) => [b.x, b.y, b.w, b.h, b.score, b.label])));
    this.#door.see(this.#session, source, time);
  }

  /** Updates, logs and checks the screen at `time`. */
  show(time: number): Thing[] {
    return this.#things(this.#door.show(this.#session, time));
  }

  /** Where everything is at `time`, for drawing. Logs nothing. */
  peek(time: number): Thing[] {
    return this.#things(this.#door.peek(this.#session, time));
  }

  /** Replaces the patterns. New ones also look back over everything already watched. */
  setPatterns(patterns: Pattern[]): void {
    const text = new TextEncoder().encode(JSON.stringify(patterns));
    const at = this.#door.text(this.#session, text.length);
    new Uint8Array(this.#door.memory.buffer, at, text.length).set(text);
    const problem = this.#door.set_patterns(this.#session);
    if (problem > 0) throw new Error(`The core does not understand a pattern: ${this.#text(problem)}`);
  }

  report(): Report {
    return JSON.parse(this.#text(this.#door.report(this.#session))) as Report;
  }

  /** The path of everything that was there between two times. */
  threads(from: number, to: number): Thread[] {
    const n = this.#numbers(this.#door.threads(this.#session, from, to));
    const threads: Thread[] = [];
    for (let i = 0; i < n.length;) {
      const corners = n[i + 2]!;
      threads.push({ id: n[i]!, label: n[i + 1]!, path: n.subarray(i + 3, i + 3 + corners * 2) });
      i += 3 + corners * 2;
    }
    return threads;
  }

  /** What happened between two times, for a timeline that is so many pixels wide. */
  marks(from: number, to: number, columns: number): Mark[] {
    const n = this.#numbers(this.#door.marks(this.#session, from, to, columns));
    return Array.from({ length: n.length / NUMBERS_PER_MARK }, (_, index) => {
      const i = index * NUMBERS_PER_MARK;
      return { pattern: n[i]!, time: n[i + 1]!, amount: n[i + 2]! };
    });
  }

  /** Changes whenever the report would. */
  get revision(): number {
    return this.#door.revision(this.#session);
  }

  /** Forgets the video, keeps the patterns. */
  reset(): void {
    this.#door.reset(this.#session);
  }

  free(): void {
    this.#door.session_free(this.#session);
  }

  #write(...parts: Float32Array[]): void {
    const length = parts.reduce((sum, part) => sum + part.length, 0);
    const at = this.#door.numbers(this.#session, length);
    const room = new Float32Array(this.#door.memory.buffer, at, length);
    let offset = 0;
    for (const part of parts) {
      room.set(part, offset);
      offset += part.length;
    }
  }

  /** A copy of the numbers that the core has just written down. */
  #numbers(length: number): Float32Array {
    return new Float32Array(this.#door.memory.buffer, this.#door.numbers_at(this.#session), length).slice();
  }

  #text(length: number): string {
    const at = this.#door.text_at(this.#session);
    return new TextDecoder().decode(new Uint8Array(this.#door.memory.buffer, at, length));
  }

  #things(count: number): Thing[] {
    const at = this.#door.shown(this.#session);
    const n = new Float32Array(this.#door.memory.buffer, at, count * NUMBERS_PER_THING);
    return Array.from({ length: count }, (_, index) => {
      const i = index * NUMBERS_PER_THING;
      return {
        id: n[i]!,
        label: n[i + 1]!,
        x: n[i + 2]!,
        y: n[i + 3]!,
        w: n[i + 4]!,
        h: n[i + 5]!,
        score: n[i + 6]!,
        source: n[i + 7] as Source,
      };
    });
  }
}
