import type { Thing } from "./core/types";
import { Helper, type Status } from "./engine/helper";
import { openModel } from "./engine/open-model";
import type { FromMarker, FromWords, Guess, ToMarker, ToWords } from "./engine/protocol";
import { FIRST_MARKED, FIRST_WORD } from "./names";
import type { Take } from "./sources/source";

/** Boxes with the number of their name, ready for the core. */
export type Found = Omit<Thing, "id" | "source">[];

interface Sent {
  ticket: number;
  time: number;
  /** Changes with every jump and cut. An answer from before is about another picture. */
  moment: number;
}

type Report = (found: Found, time: number) => void;
/** Hears about every answer: how long it was waited for, how long it took, and the graphics memory. */
type OnEffort = (delay: number, work: number, graphics: number) => void;

/**
 * Milliseconds that a model stays loaded when nobody needs it any more. The word search alone holds
 * about half a gigabyte. Its file stays in the browser, so it is back in a few seconds.
 */
const PUT_AWAY = 30_000;

/** Looks for typed words. Its model is only fetched when the first word is added. */
export class WordSearch {
  /** The words with the numbers of their names. Removed words keep their number. */
  words = $state.raw<ReadonlyMap<number, string>>(new Map());
  status = $state.raw<Status>({ state: "off" });
  #helper: Helper<ToWords, FromWords> | null = null;
  #sent: Sent | null = null;
  #searching: number[] = [];
  #next = FIRST_WORD;
  #sentAt = 0;
  #putAway: ReturnType<typeof setTimeout> | undefined;
  readonly #report: Report;
  readonly #onEffort: OnEffort;

  constructor(report: Report, onEffort: OnEffort) {
    this.#report = report;
    this.#onEffort = onEffort;
  }

  add(text: string): void {
    const word = text.trim().replace(/\s+/g, " ").slice(0, 60);
    if (!word || [...this.words.values()].includes(word)) return;
    this.words = new Map([...this.words, [this.#next++, word]]);
    clearTimeout(this.#putAway);
    this.#helper ??= this.#start();
    this.#tell();
  }

  remove(label: number): void {
    this.words = new Map([...this.words].filter(([known]) => known !== label));
    this.#tell();
    this.#rest();
  }

  offer(take: Take, moment: number): void {
    if (!this.#helper?.wantsFrame || this.words.size === 0) return;
    const picture = take();
    if (!picture) return;
    const { frame, time } = picture;
    this.#searching = [...this.words.keys()];
    const ticket = this.#helper.look((n) => ({ message: { type: "frame", frame, ticket: n }, handOver: [frame] }));
    this.#sent = { ticket, time, moment };
    this.#sentAt = performance.now();
  }

  /** Forgets the words, for a new video. */
  clear(): void {
    this.words = new Map();
    this.#sent = null;
    this.#rest();
  }

  stop(): void {
    clearTimeout(this.#putAway);
    this.#helper?.stop();
    this.#helper = null;
    this.status = { state: "off" };
  }

  /** Puts the model away when no word needs it for a while. */
  #rest(): void {
    clearTimeout(this.#putAway);
    if (this.#helper && this.words.size === 0) this.#putAway = setTimeout(() => this.stop(), PUT_AWAY);
  }

  /** Set by the session: which moment of the video counts now. */
  moment = 0;

  #tell(): void {
    this.#helper?.send({ type: "words", words: [...this.words.values()] });
  }

  #start(): Helper<ToWords, FromWords> {
    const helper = new Helper<ToWords, FromWords>(openModel("words"), {
      onStatus: (status) => {
        this.status = status;
        if (status.state !== "failed") return;
        // The next word starts a new worker.
        helper.stop();
        this.#helper = null;
      },
      onMessage: (message) => {
        const sent = this.#sent;
        if (message.type !== "answer" || !sent || sent.ticket !== message.ticket) return;
        this.#onEffort(performance.now() - this.#sentAt, message.milliseconds, message.graphics);
        if (sent.moment !== this.moment) return;
        const found = message.found.flatMap(({ word, ...box }) => {
          const label = this.#searching[word];
          return label !== undefined && this.words.has(label) ? [{ ...box, label }] : [];
        });
        this.#report(found, sent.time);
      },
    });
    helper.send({ type: "start" });
    return helper;
  }
}

/** Follows things the viewer drew a box around. */
export class MarkSearch {
  /** The marked things with the numbers of their names. */
  marks = $state.raw<ReadonlyMap<number, string>>(new Map());
  /** The ones that were found in the last picture. */
  inSight = $state.raw<ReadonlySet<number>>(new Set());
  status = $state.raw<Status>({ state: "off" });
  moment = 0;
  #helper: Helper<ToMarker, FromMarker> | null = null;
  #sent: Sent | null = null;
  #next = FIRST_MARKED;
  /** Who waits until a mark is being followed. */
  readonly #waiting = new Map<number, () => void>();
  #sentAt = 0;
  #putAway: ReturnType<typeof setTimeout> | undefined;
  readonly #report: Report;
  readonly #onEffort: OnEffort;

  constructor(report: Report, onEffort: OnEffort) {
    this.#report = report;
    this.#onEffort = onEffort;
  }

  /** Follows what the box holds. Done when following has started, or when it cannot. */
  add(frame: VideoFrame, box: Guess): Promise<void> {
    const id = this.#next++;
    this.marks = new Map([...this.marks, [id, `mark ${id - FIRST_MARKED + 1}`]]);
    clearTimeout(this.#putAway);
    this.#helper ??= this.#start();
    // The worker handles messages in order, so this one waits there until the model is ready.
    this.#helper.send({ type: "mark", id, frame, box }, [frame]);
    return new Promise((resolve) => this.#waiting.set(id, resolve));
  }

  remove(label: number): void {
    this.marks = new Map([...this.marks].filter(([known]) => known !== label));
    this.#helper?.send({ type: "drop", id: label });
    this.#stopWaiting(label);
    this.#rest();
  }

  offer(take: Take, moment: number, candidates: Guess[]): void {
    if (!this.#helper?.wantsFrame || this.marks.size === 0) return;
    const picture = take();
    if (!picture) return;
    const { frame, time } = picture;
    const ticket = this.#helper.look((n) => ({
      message: { type: "frame", frame, ticket: n, candidates },
      handOver: [frame],
    }));
    this.#sent = { ticket, time, moment };
    this.#sentAt = performance.now();
  }

  /** The scene changed: what is followed now is something else. */
  lose(): void {
    if (this.marks.size > 0) this.#helper?.send({ type: "lost" });
  }

  clear(): void {
    for (const id of this.marks.keys()) this.remove(id);
    this.inSight = new Set();
    this.#sent = null;
  }

  stop(): void {
    clearTimeout(this.#putAway);
    this.#helper?.stop();
    this.#helper = null;
    this.status = { state: "off" };
  }

  /** Puts the models away when no mark needs them for a while. */
  #rest(): void {
    clearTimeout(this.#putAway);
    if (this.#helper && this.marks.size === 0) this.#putAway = setTimeout(() => this.stop(), PUT_AWAY);
  }

  #stopWaiting(id: number): void {
    this.#waiting.get(id)?.();
    this.#waiting.delete(id);
  }

  #start(): Helper<ToMarker, FromMarker> {
    const helper = new Helper<ToMarker, FromMarker>(openModel("marker"), {
      onStatus: (status) => {
        this.status = status;
        if (status.state !== "failed") return;
        // The next mark starts a new worker. The old ones are lost with this one.
        helper.stop();
        this.#helper = null;
        for (const id of this.marks.keys()) this.remove(id);
      },
      onMessage: (message) => {
        if (message.type === "marked") {
          this.inSight = new Set([...this.inSight, message.id]);
          this.#stopWaiting(message.id);
        }
        const sent = this.#sent;
        if (message.type !== "answer" || !sent || sent.ticket !== message.ticket) return;
        this.#onEffort(performance.now() - this.#sentAt, message.milliseconds, message.graphics);
        if (sent.moment !== this.moment) return;
        const found = message.found.filter(({ id }) => this.marks.has(id));
        if (found.length !== this.inSight.size || found.some(({ id }) => !this.inSight.has(id))) {
          this.inSight = new Set(found.map(({ id }) => id));
        }
        this.#report(
          found.map(({ id, ...box }) => ({ ...box, label: id })),
          sent.time,
        );
      },
    });
    helper.send({ type: "start" });
    return helper;
  }
}
