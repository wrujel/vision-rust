import { overlap } from "./boxes";
import type { Box } from "./protocol";

export type WordBox = Box & { word: number; score: number };

const LEAST_SCORE = 0.15;
/** Two boxes for the same word that share this much are the same thing. */
const SAME = 0.5;
const MOST_PER_WORD = 40;

/**
 * Reads the answer of the word search: one score per place and word, one box per place.
 *
 * The model saw a square with the picture in its upper left and grey in the rest, so boxes have to
 * be stretched back to the picture of the given shape (`aspect` is width / height).
 */
export function readWords(scores: Float32Array, places: Float32Array, words: number, aspect: number): WordBox[] {
  const [wide, tall] = [Math.max(1, 1 / aspect), Math.max(1, aspect)];
  const least = Math.log(LEAST_SCORE / (1 - LEAST_SCORE));
  const found: WordBox[] = [];
  for (let word = 0; word < words; word++) {
    const candidates: WordBox[] = [];
    for (let place = 0; place < places.length / 4; place++) {
      const raw = scores[place * words + word]!;
      if (!(raw >= least)) continue;
      const [cx, cy, w, h] = [0, 1, 2, 3].map((i) => places[place * 4 + i]!) as [number, number, number, number];
      const [left, right] = [Math.max(0, (cx - w / 2) * wide), Math.min(1, (cx + w / 2) * wide)];
      const [upper, lower] = [Math.max(0, (cy - h / 2) * tall), Math.min(1, (cy + h / 2) * tall)];
      if (right <= left || lower <= upper) continue;
      candidates.push({ word, score: 1 / (1 + Math.exp(-raw)), x: left, y: upper, w: right - left, h: lower - upper });
    }
    const kept: WordBox[] = [];
    for (const box of candidates.toSorted((a, b) => b.score - a.score)) {
      if (kept.length >= MOST_PER_WORD) break;
      if (!kept.some((other) => overlap(other, box) > SAME)) kept.push(box);
    }
    found.push(...kept);
  }
  return found;
}
