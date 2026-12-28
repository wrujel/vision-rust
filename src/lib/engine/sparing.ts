/** Milliseconds after which a picture that stays the same is answered again. */
const STILL_THERE = 100;
/**
 * So many pictures a second are enough to follow and count things. Some videos have 60, and looking at
 * all of them would only keep the graphics card busy.
 */
const ENOUGH = 31;
/** Pictures do not come evenly, so this many may follow each other closely. */
const SPARE = 2;

/**
 * Decides which pictures are worth running the model. A fast screen hands over many pictures of a video
 * twice. Those are left out, or everything would seem to stop and go. But where nothing moves for
 * longer, the last answer is still true and is given again.
 */
export class Sparing<Answer> {
  #grid = new Float32Array();
  #answer: Answer | null = null;
  #answeredAt = 0;
  #credit = SPARE;
  #creditAt = 0;

  /** The answer for a picture with this colour grid, or null when it should be left out. */
  async answer(grid: Float32Array, look: () => Promise<Answer>, now = () => performance.now()): Promise<Answer | null> {
    const isRepeated =
      this.#answer !== null && grid.length === this.#grid.length && grid.every((value, i) => value === this.#grid[i]);
    if (isRepeated && now() - this.#answeredAt < STILL_THERE) return null;
    if (!isRepeated) {
      if (!this.#mayLook(now())) return null;
      this.#answer = await look();
      this.#grid = grid.slice();
    }
    this.#answeredAt = now();
    return this.#answer;
  }

  #mayLook(at: number): boolean {
    this.#credit = Math.min(SPARE, this.#credit + ((at - this.#creditAt) / 1000) * ENOUGH);
    this.#creditAt = at;
    if (this.#credit < 1) return false;
    this.#credit -= 1;
    return true;
  }
}
