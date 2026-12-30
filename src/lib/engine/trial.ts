/**
 * A phone that runs out of memory closes the page without a word to it. Safari then loads the page again
 * by itself. If that starts the same model once more, it is closed again, until Safari gives up on it.
 *
 * So what is being tried is noted, and the note is taken away when that is over or when the page is left.
 * One that is still there when the page loads tells what the last page did not survive.
 *
 * Only this tab can read the note. Another one must not take a start that goes on next to it for one that
 * went wrong.
 */
const NOTE = "vision-rust:trial";
/** A model that has worked for so many milliseconds is trusted. Memory may also run out after the start. */
const TRUSTED = 60_000;

export class Trial {
  readonly #name: string;
  readonly #over = new AbortController();

  constructor(name: string) {
    this.#name = name;
    const { signal } = this.#over;
    // A page that nobody sees may be closed at any time, so that says nothing about the model.
    document.addEventListener("visibilitychange", () => this.#note(!document.hidden), { signal });
    addEventListener("pagehide", () => this.#note(false), { signal });
    this.#note(!document.hidden);
  }

  /** The model works. The trial ends when it has done so for a while. */
  pass(): void {
    setTimeout(() => this.end(), TRUSTED);
  }

  end(): void {
    // By now the note may belong to the next trial.
    if (this.#over.signal.aborted) return;
    this.#over.abort();
    this.#note(false);
  }

  #note(isRunning: boolean): void {
    try {
      if (isRunning) sessionStorage.setItem(NOTE, this.#name);
      else if (sessionStorage.getItem(NOTE) === this.#name) sessionStorage.removeItem(NOTE);
    } catch {
      // Where nothing can be kept, the page has to do without.
    }
  }
}

/** What the last page in this tab did not survive, or null. It is only told once. */
export function takeCulprit(): string | null {
  try {
    const culprit = sessionStorage.getItem(NOTE);
    sessionStorage.removeItem(NOTE);
    return culprit;
  } catch {
    return null;
  }
}
