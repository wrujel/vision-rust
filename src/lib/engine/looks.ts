/**
 * Tells whether two cut-outs show the same thing: what DINOv2 makes of them, times how well their
 * colours agree.
 *
 * The limits below were measured on 838 cut-outs of the sample, with 15 cars named by eye. Marking
 * any of them and looking through the rest of the clip gave no wrong car, except between two black
 * cars that a person would mix up too. The price: a thing seen from a new side stays lost.
 *
 * People dress differently, while cars of one colour look the same. So a person may be a little
 * less alike when nobody else comes close. That found ten times as many people again, with about
 * 4 wrong ones in 191 marks. The same rule for cars gave more wrong ones than right ones.
 */
import { overlap } from "./boxes";
import { LOOKS } from "./models";
import type { Ort } from "./ort";
import type { Box } from "./protocol";

/** How something looks, as three lists of numbers that each have length 1. */
export interface Look {
  /** What the model says about the whole cut-out. */
  whole: Float32Array;
  /** The average of what it says about the parts. */
  parts: Float32Array;
  colours: Float32Array;
}

/** From this likeness on, something can be the thing that was lost. */
const ALIKE = 0.86;
/** From here on it may be. Such a look proves nothing, but it does not speak against surer ones. */
const LIKELY = 0.8;
/** The best match must also beat the second best clearly, or it is a guess between twins. */
const CLEARLY = 0.03;
/** The other way for a person to be recognised. */
const PERSON = { label: 1, alike: 0.8, clearly: 0.12 };
/** Below this, following has probably slipped onto something else. */
const STRANGE = 0.4;
/** A look is worth remembering between these two: surely the same thing, but not seen like this. */
const FAMILIAR = 0.6;
const OLD_NEWS = 0.92;

const dot = (a: Float32Array, b: Float32Array) => a.reduce((sum, value, i) => sum + value * b[i]!, 0);

/** How alike two looks are: 1 the same, around 0 unrelated. */
export const likeness = (a: Look, b: Look) =>
  ((dot(a.whole, b.whole) + dot(a.parts, b.parts)) / 2) * dot(a.colours, b.colours);

const bestLikeness = (known: readonly Look[], look: Look) => Math.max(...known.map((one) => likeness(one, look)));

/** What is remembered of one thing: how it looked when it was marked, and later looks that differ. */
export class Memory {
  static readonly MOST = 10;
  readonly looks: Look[];
  /** How many times in a row it did not look like itself. */
  #doubts = 0;

  constructor(first: Look) {
    this.looks = [first];
  }

  /**
   * Notes how the followed thing looks now. False when it has been a stranger twice in a row: when
   * something passes in front, the tracker can slip onto that and follow it happily.
   */
  notice(look: Look): boolean {
    const alike = bestLikeness(this.looks, look);
    this.#doubts = alike < STRANGE ? this.#doubts + 1 : 0;
    if (alike >= FAMILIAR && alike < OLD_NEWS) {
      this.looks.push(look);
      if (this.looks.length > Memory.MOST) this.looks.splice(this.#leastUseful(), 1);
    }
    return this.#doubts < 2;
  }

  /** The look that is most like another one. The first is never given up: it is what was marked. */
  #leastUseful(): number {
    const repeats = this.looks.map((look, i) => bestLikeness(this.looks.toSpliced(i, 1), look));
    return repeats.indexOf(Math.max(...repeats.slice(1)), 1);
  }
}

/** Which candidate looks like the lost thing, and whether this look is enough to say so. */
export interface Match {
  index: number;
  isSure: boolean;
}

/** The candidate that looks like the lost thing, or null when none does or two are too similar. */
export function pickAlike(known: readonly Look[], candidates: readonly Look[], kind = 0): Match | null {
  const scores = candidates.map((candidate) => bestLikeness(known, candidate));
  const order = scores.map((score, index) => ({ index, score })).toSorted((a, b) => b.score - a.score);
  const [best, second] = order;
  if (!best) return null;
  const lead = best.score - (second?.score ?? 0);
  if (best.score < LIKELY || lead < CLEARLY) return null;
  const isPerson = kind === PERSON.label && best.score >= PERSON.alike && lead >= PERSON.clearly;
  return { index: best.index, isSure: best.score >= ALIKE || isPerson };
}

/**
 * One match can be luck. It counts when several sure looks find it at about one place. A weaker look
 * at that place in between does no harm: a thing that turns or gets smaller is not always as clear.
 */
export class Streak {
  static readonly LOOKS = 3;
  static readonly MILLISECONDS = 300;
  #box: Box | null = null;
  #count = 0;
  #since = 0;

  /** Notes where the match of this look was, or null for none. True when it can be believed. */
  add(box: Box | null, now: number, isSure = true): boolean {
    const isSamePlace = box !== null && this.#box !== null && this.#count > 0 && overlap(this.#box, box) >= 0.4;
    if (!isSamePlace) [this.#count, this.#since] = [0, now];
    if (box && isSure) this.#count += 1;
    this.#box = box;
    return isSure && this.#count >= Streak.LOOKS && now - this.#since >= Streak.MILLISECONDS;
  }
}

export function toUnitLength(values: Float32Array): Float32Array {
  const length = Math.hypot(...values);
  return length > 0 ? values.map((value) => value / length) : values;
}

const HUES = 12;
const GREYS = 6;

/**
 * How much of each colour a picture holds: twelve hues, and six greys for everything pale or dark.
 * `pixels` is red, green, blue, alpha. Neighbouring colours share a pixel, so a little more light
 * does not move it to another place at once.
 */
export function readColours(pixels: Uint8ClampedArray, size: number): Float32Array {
  const amounts = new Float32Array(HUES + GREYS);
  // The middle, where the thing covers most of the cut-out.
  for (let y = Math.round(size * 0.18); y < size * 0.82; y += 6) {
    for (let x = Math.round(size * 0.14); x < size * 0.86; x += 6) {
      const [r, g, b] = [0, 1, 2].map((i) => pixels[(y * size + x) * 4 + i]! / 255) as [number, number, number];
      const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)];
      const range = most - least;
      const strength = most > 0 ? range / most : 0;
      // Hardly any hue in a pale or very dark pixel: it counts as grey.
      const hued = Math.min(1, Math.max(0, (strength - 0.12) / 0.18)) * Math.min(1, most / 0.25);
      share(amounts, HUES, GREYS, Math.min(GREYS - 1.001, most * (GREYS - 1)), 1 - hued);
      if (hued === 0) continue;
      const sixth = most === r ? ((g - b) / range + 6) % 6 : most === g ? (b - r) / range + 2 : (r - g) / range + 4;
      share(amounts, 0, HUES, (sixth / 6) * HUES, hued);
    }
  }
  // Square roots, so that the product of two such lists measures how much they overlap.
  return toUnitLength(amounts.map(Math.sqrt));
}

/** Adds `amount` to the two places around `at` in a ring of `count` places that starts at `start`. */
function share(amounts: Float32Array, start: number, count: number, at: number, amount: number): void {
  const low = Math.floor(at) % count;
  amounts[start + low]! += amount * (1 - (at % 1));
  amounts[start + ((low + 1) % count)]! += amount * (at % 1);
}

/** Cuts boxes out of a picture and describes them. */
export class LookReader {
  readonly #ort: typeof Ort;
  readonly #session: Ort.InferenceSession;
  readonly #canvas: OffscreenCanvasRenderingContext2D;

  constructor(ort: typeof Ort, session: Ort.InferenceSession) {
    this.#ort = ort;
    this.#session = session;
    this.#canvas = new OffscreenCanvas(LOOKS.size, LOOKS.size).getContext("2d", { willReadFrequently: true })!;
  }

  async read(picture: ImageBitmap, boxes: readonly Box[]): Promise<Look[]> {
    if (boxes.length === 0) return [];
    const { size, mean, spread } = LOOKS;
    const plane = size * size;
    const input = new Float32Array(boxes.length * 3 * plane);
    const colours = boxes.map((box, index) => {
      // A little of the surroundings helps the model to see where the thing ends.
      const margin = 0.08;
      const [x, y] = [(box.x - box.w * margin) * picture.width, (box.y - box.h * margin) * picture.height];
      const [w, h] = [box.w * (1 + 2 * margin) * picture.width, box.h * (1 + 2 * margin) * picture.height];
      this.#canvas.fillStyle = "#808080";
      this.#canvas.fillRect(0, 0, size, size);
      this.#canvas.drawImage(picture, x, y, w, h, 0, 0, size, size);
      const { data } = this.#canvas.getImageData(0, 0, size, size);
      for (let channel = 0; channel < 3; channel++) {
        const start = (index * 3 + channel) * plane;
        for (let i = 0; i < plane; i++) {
          input[start + i] = (data[i * 4 + channel]! / 255 - mean[channel]!) / spread[channel]!;
        }
      }
      return readColours(data, size);
    });
    const pixels = new this.#ort.Tensor("float32", input, [boxes.length, 3, size, size]);
    const output = await this.#session.run({ [this.#session.inputNames[0]!]: pixels });
    const hidden = output["last_hidden_state"] ?? output[this.#session.outputNames[0]!]!;
    const [, tokens = 1, width = 1] = hidden.dims;
    const values = hidden.data as Float32Array;
    return boxes.map((_, i) => {
      // The first token of each picture sums it up; the others stand for its parts.
      const own = values.subarray(i * tokens * width, (i + 1) * tokens * width);
      const parts = new Float32Array(width);
      for (let at = width; at < own.length; at++) parts[at % width]! += own[at]!;
      return { whole: toUnitLength(own.slice(0, width)), parts: toUnitLength(parts), colours: colours[i]! };
    });
  }
}
