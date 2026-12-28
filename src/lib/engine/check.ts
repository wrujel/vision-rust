/**
 * A model file can load without an error and still answer nonsense. So every start runs one photo
 * with known contents: a frame of the sample clip, `public/check/photo.webp`.
 */
import { overlap } from "./boxes";
import type { Box } from "./protocol";

export const PHOTO = "check/photo.webp";

interface Known {
  /** Any of these names is right: a van may be called a car or a truck. */
  labels: readonly number[];
  box: Box;
}

/** Large, clear things in the photo, measured by eye on a grid and not by a model. */
export const KNOWN: readonly Known[] = [
  { labels: [3], box: { x: 0.031, y: 0.5375, w: 0.318, h: 0.182 } }, // the green car
  { labels: [3, 8], box: { x: 0.549, y: 0.507, w: 0.143, h: 0.118 } }, // the black off-road car
  { labels: [1], box: { x: 0.672, y: 0.5556, w: 0.105, h: 0.4444 } }, // the woman in black
  { labels: [1], box: { x: 0.7695, y: 0.5625, w: 0.16, h: 0.4375 } }, // the woman in the orange dress
];

/** A thing counts as found from this score and overlap on. */
const LEAST_SCORE = 0.4;
const LEAST_OVERLAP = 0.6;

/** Compares a raw detector answer with the known contents. Returns what is wrong, or null. */
export function findMistake(
  scores: Float32Array,
  boxes: Float32Array,
  names: number,
  known: readonly Known[] = KNOWN,
): string | null {
  const found: { label: number; box: Box }[] = [];
  for (let guess = 0; guess < boxes.length / 4; guess++) {
    let label = 0;
    for (let i = 1; i < names; i++) {
      if (scores[guess * names + i]! > scores[guess * names + label]!) label = i;
    }
    if (1 / (1 + Math.exp(-scores[guess * names + label]!)) < LEAST_SCORE) continue;
    const [cx, cy, w, h] = boxes.subarray(guess * 4, guess * 4 + 4) as unknown as [number, number, number, number];
    found.push({ label, box: { x: cx - w / 2, y: cy - h / 2, w, h } });
  }
  if (found.length === 0) return "it found nothing in the test photo";
  const missed = known.filter(
    ({ labels, box }) => !found.some((f) => labels.includes(f.label) && overlap(f.box, box) >= LEAST_OVERLAP),
  );
  if (missed.length > 0) return `it missed ${missed.length} of ${known.length} things in the test photo`;
  if (found.length > known.length * 6 + 20) return `it saw ${found.length} things in the test photo, far too many`;
  return null;
}
