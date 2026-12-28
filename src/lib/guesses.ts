import type { Guess } from "./engine/protocol";
import { VEHICLES } from "./names";

/** Low on purpose: a thing without a proper name still gets a faint box. */
const LEAST = 0.08;
/** From this score on, the name of a guess says what kind of thing it is. */
const NAMED = 0.3;
const MOST = 12;

/** Cars, trucks, buses and motorcycles are mixed up too often to tell them apart. */
export const kindOf = (label: number): number => (VEHICLES.includes(label) ? VEHICLES[0]! : label);

/** The detector's surest boxes, whatever their names. */
export function bestGuesses(scores: Float32Array, boxes: Float32Array, names: number): Guess[] {
  const least = Math.log(LEAST / (1 - LEAST));
  const named = Math.log(NAMED / (1 - NAMED));
  const found: { score: number; guess: Guess }[] = [];
  for (let index = 0; index < boxes.length / 4; index++) {
    let [label, score] = [0, -Infinity];
    for (let name = 0; name < names; name++) {
      if (scores[index * names + name]! > score) [label, score] = [name, scores[index * names + name]!];
    }
    if (!(score >= least)) continue;
    const [cx, cy, w, h] = [0, 1, 2, 3].map((i) => boxes[index * 4 + i]!) as [number, number, number, number];
    const kind = score >= named ? kindOf(label) : 0;
    found.push({ score, guess: { x: cx - w / 2, y: cy - h / 2, w, h, kind } });
  }
  return found
    .toSorted((a, b) => b.score - a.score)
    .slice(0, MOST)
    .map(({ guess }) => guess);
}
