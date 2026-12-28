/** How fast something works, and how much of the time. */
export interface Pace {
  /** Pictures a second. */
  rate: number;
  /** Milliseconds from handing over a picture to its answer. */
  delay: number;
  /** Share of the time spent working, from 0 to 1. */
  busy: number;
}

export const RESTING: Pace = { rate: 0, delay: 0, busy: 0 };

/** Milliseconds that count. Short enough to notice at once when nothing comes any more. */
const WINDOW = 2000;

/** Measures the pace of the last two seconds. */
export class Meter {
  #notes: { at: number; delay: number; work: number }[] = [];
  /** When the current stretch of work began. */
  #since = 0;

  /** Notes one finished piece of work: how long it was waited for, and how long it took. */
  note(delay: number, work: number, now = performance.now()): void {
    if (this.#notes.length === 0 || now - this.#notes.at(-1)!.at > WINDOW) this.#since = now - delay;
    this.#notes.push({ at: now, delay, work });
    this.#dropOld(now);
  }

  pace(now = performance.now()): Pace {
    this.#dropOld(now);
    const count = this.#notes.length;
    if (count === 0) return RESTING;
    const time = Math.min(WINDOW, Math.max(1, now - this.#since));
    const sum = (what: "delay" | "work") => this.#notes.reduce((total, note) => total + note[what], 0);
    return { rate: (count / time) * 1000, delay: sum("delay") / count, busy: Math.min(1, sum("work") / time) };
  }

  #dropOld(now: number): void {
    const first = this.#notes.findIndex(({ at }) => now - at < WINDOW);
    this.#notes = first < 0 ? [] : first === 0 ? this.#notes : this.#notes.slice(first);
  }
}
