/** Before the sigmoid: as good as impossible. */
const NEVER = -100;

/**
 * Moves the scores of a detector that counts its names in its own way to the usual numbers. `numbers` tells
 * the usual number of each name. Those that it does not know get no chance.
 */
export function renumber(scores: Float32Array, numbers: readonly number[]) {
  const names = Math.max(...numbers) + 1;
  const guesses = scores.length / numbers.length;
  const moved = new Float32Array(guesses * names).fill(NEVER);
  for (let guess = 0; guess < guesses; guess++) {
    for (let i = 0; i < numbers.length; i++) {
      moved[guess * names + numbers[i]!] = scores[guess * numbers.length + i]!;
    }
  }
  return { scores: moved, names };
}
