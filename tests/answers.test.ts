import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { overlap } from "../src/lib/engine/boxes";
import { findMistake, KNOWN } from "../src/lib/engine/check";
import {
  likeness,
  LookReader,
  Memory,
  pickAlike,
  readColours,
  Streak,
  toUnitLength,
  type Look,
} from "../src/lib/engine/looks";
import { DETECTOR, LOOKS, WITHOUT_GAPS } from "../src/lib/engine/models";
import type { Ort } from "../src/lib/engine/ort";
import { ProcessorPreparer, toGrid, toPlanes } from "../src/lib/engine/prepare-processor";
import { GRID, type Box } from "../src/lib/engine/protocol";
import { readWords } from "../src/lib/engine/read-words";
import { renumber } from "../src/lib/engine/renumber";
import { bestGuesses } from "../src/lib/guesses";
import { NAME_GROUPS } from "../src/lib/names";

const raw = (score: number) => Math.log(score / (1 - score));

/** Builds a raw detector answer from plain boxes. */
function answer(things: { label: number; score: number; box: Box }[], names = 91, guesses = 30) {
  const scores = new Float32Array(guesses * names).fill(raw(0.01));
  const boxes = new Float32Array(guesses * 4).fill(0.5);
  things.forEach(({ label, score, box: { x, y, w, h } }, i) => {
    scores[i * names + label] = raw(score);
    boxes.set([x + w / 2, y + h / 2, w, h], i * 4);
  });
  return [scores, boxes, names] as const;
}

const right = KNOWN.map(({ labels, box }) => ({ label: labels[0]!, score: 0.9, box }));

describe("the test photo", () => {
  it("accepts a model that sees what is there", () => {
    expect(findMistake(...answer(right))).toBeNull();
  });

  it("notices a model that finds nothing", () => {
    expect(findMistake(...answer([]))).toMatch(/found nothing/);
  });

  it("notices missing, misplaced and misnamed things", () => {
    expect(findMistake(...answer(right.slice(1)))).toMatch(/missed 1 of 4/);
    const shifted = right.map((thing, i) => (i === 0 ? { ...thing, box: { x: 0.4, y: 0.1, w: 0.3, h: 0.2 } } : thing));
    expect(findMistake(...answer(shifted))).toMatch(/missed 1 of 4/);
    expect(findMistake(...answer(right.map((thing) => ({ ...thing, label: 88 }))))).toMatch(/missed 4 of 4/);
  });

  it("notices a model that repeats itself", () => {
    const doubles = Array.from({ length: 60 }, () => right[0]!);
    expect(findMistake(...answer([...right, ...doubles], 91, 80))).toMatch(/far too many/);
  });
});

describe("a model that counts its names without gaps", () => {
  it("knows the same 80 names as the page", () => {
    expect(WITHOUT_GAPS).toHaveLength(80);
    expect(WITHOUT_GAPS).toEqual(NAME_GROUPS.flatMap(({ labels }) => labels).toSorted((a, b) => a - b));
  });

  it("gets its scores moved to the usual numbers", () => {
    const [car, dog, toothbrush] = [2, 16, 79];
    const scores = new Float32Array(3 * 80).fill(-6);
    [car, dog, toothbrush].forEach((name, guess) => (scores[guess * 80 + name] = 2));
    const moved = renumber(scores, WITHOUT_GAPS);
    expect(moved.names).toBe(91);
    const best = [0, 1, 2].map((guess) => {
      const own = moved.scores.subarray(guess * 91, (guess + 1) * 91);
      return own.indexOf(Math.max(...own));
    });
    expect(best).toEqual([3, 18, 90]);
    expect(moved.scores.filter((score) => score === -6)).toHaveLength(3 * 79);
    expect(moved.scores[12], "a number that nothing has").toBeLessThan(-50);
  });

  it("passes the test photo with them", () => {
    const [scores, boxes] = answer(
      right.map((thing) => ({ ...thing, label: WITHOUT_GAPS.indexOf(thing.label) })),
      80,
    );
    const moved = renumber(scores, WITHOUT_GAPS);
    expect(findMistake(moved.scores, boxes, moved.names)).toBeNull();
  });
});

describe("typed words", () => {
  it("stretches boxes back from the square to the picture", () => {
    // A wide picture fills the upper 9/16 of the square.
    const [box] = readWords(new Float32Array([raw(0.7)]), new Float32Array([0.5, 0.28125, 0.2, 0.1125]), 1, 16 / 9);
    expect(box).toMatchObject({ word: 0 });
    expect(box!.x).toBeCloseTo(0.4);
    expect(box!.y).toBeCloseTo(0.4);
    expect(box!.w).toBeCloseTo(0.2);
    expect(box!.h).toBeCloseTo(0.2);
    expect(box!.score).toBeCloseTo(0.7);
  });

  it("keeps the surest of several boxes on one thing, for each word by itself", () => {
    const place = [0.5, 0.5, 0.4, 0.4];
    const scores = new Float32Array([raw(0.4), raw(0.6), raw(0.8), raw(0.05)]);
    const found = readWords(scores, new Float32Array([...place, ...place]), 2, 1);
    expect(found.map(({ word, score }) => [word, Math.round(score * 10) / 10])).toEqual([
      [0, 0.8],
      [1, 0.6],
    ]);
  });

  it("ignores the grey part of the square and broken numbers", () => {
    const below = new Float32Array([0.5, 0.9, 0.1, 0.1]);
    expect(readWords(new Float32Array([raw(0.9)]), below, 1, 16 / 9)).toEqual([]);
    expect(readWords(new Float32Array([Number.NaN]), below, 1, 1)).toEqual([]);
  });

  it("does not drown in boxes for one word", () => {
    const places = Array.from({ length: 64 }, (_, i) => [((i % 8) + 0.5) / 8, (Math.floor(i / 8) + 0.5) / 8, 0.1, 0.1]);
    const scores = new Float32Array(64).fill(raw(0.5));
    expect(readWords(scores, new Float32Array(places.flat()), 1, 1)).toHaveLength(40);
  });

  it("measures overlap", () => {
    const box = { x: 0, y: 0, w: 1, h: 1 };
    expect(overlap(box, box)).toBe(1);
    expect(overlap(box, { x: 0.5, y: 0, w: 1, h: 1 })).toBeCloseTo(1 / 3);
    expect(overlap(box, { x: 2, y: 0, w: 1, h: 1 })).toBe(0);
  });
});

describe("finding a marked thing again", () => {
  const unit = (...values: number[]) => toUnitLength(new Float32Array(values));
  const look = (...values: number[]): Look => ({ whole: unit(...values), parts: unit(...values), colours: unit(1) });

  it("takes the one that clearly looks the same", () => {
    const candidates = [look(0, 1, 0), look(0.9, 0.2, 0), look(0, 0, 1)];
    expect(pickAlike([look(1, 0, 0)], candidates)).toEqual({ index: 1, isSure: true });
  });

  it("remembers several looks of one thing", () => {
    expect(pickAlike([look(1, 0, 0), look(0, 0, 1)], [look(0, 1, 0), look(0, 0.1, 1)])).toEqual({
      index: 1,
      isSure: true,
    });
  });

  it("is less strict with a person, if nobody else comes close", () => {
    const [marked, later, other] = [look(1, 0, 0), look(0.83, 0.56, 0), look(0.75, 0, 0.66)];
    const isSure = (candidates: Look[], kind?: number) => pickAlike([marked], candidates, kind)?.isSure;
    expect([isSure([later]), isSure([later], 1), isSure([later, other], 1)]).toEqual([false, true, false]);
  });

  it("keeps the looks that differ most, and always the first", () => {
    const first = look(1, 0);
    const memory = new Memory(first);
    // Turns slowly to one side, with a small tremble at every step.
    for (let i = 1; i <= 60; i++) memory.notice(look(1, i * 0.03 + (i % 2) * 0.001));
    expect(memory.looks[0]).toBe(first);
    expect(memory.looks.length).toBeGreaterThan(2);
    expect(memory.looks.length).toBeLessThanOrEqual(Memory.MOST);
    expect(pickAlike(memory.looks, [look(1, 1.8)])).toEqual({ index: 0, isSure: true });
    expect(pickAlike([first], [look(1, 1.8)])).toBeNull();
  });

  it("gives up a look that says little when there are too many, but never the first", () => {
    const first = look(1);
    const memory = new Memory(first);
    // Each one is somewhat like the first, and less like all the others.
    for (let i = 1; i <= 14; i++) memory.notice(look(1, ...Array.from({ length: i }, () => 0), 0.9));
    expect(memory.looks).toHaveLength(Memory.MOST);
    expect(memory.looks[0]).toBe(first);
  });

  it("notices when following slipped onto something else, and forgets nothing for it", () => {
    const memory = new Memory(look(1, 0, 0));
    const stranger = look(0, 0, 1);
    expect([memory.notice(stranger), memory.notice(look(1, 0, 0)), memory.notice(stranger)]).toEqual([
      true,
      true,
      true,
    ]);
    expect(memory.notice(stranger)).toBe(false);
    expect(memory.looks).toHaveLength(1);
  });

  it("does not take the same shape in another colour", () => {
    const red = { ...look(1, 0, 0), colours: unit(1, 0) };
    const blue = { ...look(1, 0, 0), colours: unit(0.2, 1) };
    expect(pickAlike([red], [blue])).toBeNull();
    expect(pickAlike([red], [red])).toEqual({ index: 0, isSure: true });
  });

  it("believes a match only when it lasts", () => {
    const [here, near, elsewhere] = [0.1, 0.13, 0.7].map((x) => ({ x, y: 0.4, w: 0.2, h: 0.2 })) as [Box, Box, Box];
    const streak = new Streak();
    expect([streak.add(here, 0), streak.add(near, 150), streak.add(here, 290)]).toEqual([false, false, false]);
    expect(streak.add(near, 320)).toBe(true);
    expect([streak.add(elsewhere, 450), streak.add(null, 600), streak.add(elsewhere, 900)]).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("does not let a weaker look at the same place erase the surer ones", () => {
    const at = (x: number): Box => ({ x, y: 0.4, w: 0.2, h: 0.2 });
    const streak = new Streak();
    // A car that drives on and gets smaller: 0.88, 0.90, 0.858, 0.88.
    const seen = [
      streak.add(at(0.5), 0),
      streak.add(at(0.53), 160),
      streak.add(at(0.56), 320, false),
      streak.add(at(0.59), 480),
    ];
    expect(seen).toEqual([false, false, false, true]);
    // On its own it proves nothing, and somewhere else it starts from nothing.
    const other = new Streak();
    for (let i = 0; i < 9; i++) expect(other.add(at(0.5), i * 160, false)).toBe(false);
    expect([other.add(at(0.5), 1500), other.add(at(0.1), 1700, false), other.add(at(0.5), 1900)]).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("sums up colours, with pale and dark as grey", () => {
    const paint = (r: number, g: number, b: number) =>
      readColours(
        new Uint8ClampedArray(48 * 48 * 4).map((_, i) => [r, g, b, 255][i % 4]!),
        48,
      );
    const alike = (a: Float32Array, b: Float32Array) => a.reduce((sum, v, i) => sum + v * b[i]!, 0);
    expect(alike(paint(200, 20, 20), paint(180, 25, 20))).toBeGreaterThan(0.9);
    expect(alike(paint(200, 20, 20), paint(20, 60, 200))).toBeLessThan(0.1);
    expect(alike(paint(240, 240, 240), paint(20, 20, 20))).toBeLessThan(0.1);
  });

  it("does not guess between twins or among strangers", () => {
    expect(pickAlike([look(1, 0, 0)], [look(1, 0.1, 0), look(1, 0, 0.1)])).toBeNull();
    expect(pickAlike([look(1, 0, 0)], [look(0, 1, 0)])).toBeNull();
    expect(pickAlike([look(1, 0, 0)], [])).toBeNull();
  });

  it("compares looks by their direction only", () => {
    expect(likeness(look(2, 0, 0), look(9, 0, 0))).toBeCloseTo(1, 5);
    expect(toUnitLength(new Float32Array(3))).toEqual(new Float32Array(3));
  });

  it("offers the detector's surest boxes, whatever their names", () => {
    const things = [
      { label: 5, score: 0.1, box: { x: 0, y: 0, w: 0.2, h: 0.2 } },
      { label: 8, score: 0.6, box: { x: 0.5, y: 0.5, w: 0.2, h: 0.2 } },
    ];
    const guesses = bestGuesses(...answer(things));
    expect(guesses.map(({ kind }) => kind)).toEqual([3, 0]); // a truck counts as a car; the other is a guess
    expect(guesses[0]!.x).toBeCloseTo(0.5);
  });
});

/** A canvas on which everything comes out in one colour. It notes where pictures were drawn from. */
function useCanvas(colour: number[] | null): number[][] {
  const cuts: number[][] = [];
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
      getContext() {
        const pixels = this.width * this.height * 4;
        return (
          colour && {
            fillRect: () => {},
            drawImage: (_: unknown, ...cut: number[]) => cuts.push(cut),
            getImageData: () => ({ data: new Uint8ClampedArray(pixels).map((__, i) => colour[i % 4]!) }),
          }
        );
      }
    },
  );
  return cuts;
}

describe("looking at cut-outs", () => {
  let cuts: number[][];
  beforeEach(() => (cuts = useCanvas([200, 20, 20, 255])));
  afterEach(() => vi.unstubAllGlobals());

  class Tensor {
    constructor(
      readonly type: string,
      readonly data: Float32Array,
      readonly dims: number[],
    ) {}
  }
  const picture = { width: 100, height: 50 } as ImageBitmap;
  // For each cut-out one token for the whole and two for its parts, with two numbers each.
  const says = { dims: [2, 3, 2], data: new Float32Array([3, 4, 1, 0, 1, 0, 0, 2, 0, 1, 0, 1]) };
  const boxes: Box[] = [
    { x: 0.1, y: 0.2, w: 0.5, h: 0.5 },
    { x: 0.5, y: 0.5, w: 0.25, h: 0.5 },
  ];

  it("cuts them out with a little around them, and splits what the model says", async () => {
    const run = vi.fn<(given: Record<string, Tensor>) => Promise<object>>(async () => ({ last_hidden_state: says }));
    const session = { inputNames: ["pixel_values"], outputNames: ["last_hidden_state"], run };
    const reader = new LookReader({ Tensor } as unknown as typeof Ort, session as unknown as Ort.InferenceSession);
    expect(await reader.read(picture, [])).toEqual([]);
    expect(run).not.toHaveBeenCalled();

    const [one, two] = await reader.read(picture, boxes);
    expect(cuts[0]!.slice(0, 4).map((n) => Math.round(n * 1000) / 1000)).toEqual([6, 8, 58, 29]);
    expect(cuts[0]!.slice(4)).toEqual([0, 0, LOOKS.size, LOOKS.size]);
    const { dims, data } = run.mock.calls[0]![0]["pixel_values"]!;
    expect(dims).toEqual([2, 3, LOOKS.size, LOOKS.size]);
    expect(data[0]).toBeCloseTo((200 / 255 - LOOKS.mean[0]) / LOOKS.spread[0], 4);
    expect([...one!.whole].map((n) => Math.round(n * 10) / 10)).toEqual([0.6, 0.8]);
    expect([one!.parts, two!.whole, two!.parts].map((list) => [...list])).toEqual([
      [1, 0],
      [0, 1],
      [0, 1],
    ]);
    expect(likeness(one!, one!)).toBeCloseTo(1, 5);
  });

  it("copes with a model whose answer has another name", async () => {
    const session = { inputNames: ["x"], outputNames: ["features"], run: async () => ({ features: says }) };
    const reader = new LookReader({ Tensor } as unknown as typeof Ort, session as unknown as Ort.InferenceSession);
    expect(await reader.read(picture, boxes)).toHaveLength(2);
  });
});

describe("pictures on the processor", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads a frame through a canvas", () => {
    const cuts = useCanvas([255, 0, 51, 255]);
    const preparer = new ProcessorPreparer(24);
    preparer.prepare({} as VideoFrame);
    expect(cuts).toEqual([[0, 0, 24, 24]]);
    expect([0, 24 * 24, 2 * 24 * 24].map((i) => Math.round(preparer.planes[i]! * 10) / 10)).toEqual([1, 0, 0.2]);
    expect(preparer.readGrid()).toHaveLength(GRID.columns * GRID.rows * 3);
  });

  it("says so when the browser gives it no canvas", () => {
    useCanvas(null);
    expect(() => new ProcessorPreparer(24)).toThrow("cannot read video frames");
  });

  it("splits colours into planes", () => {
    const planes = new Float32Array(6);
    toPlanes(new Uint8ClampedArray([255, 0, 51, 255, 0, 255, 102, 255]), planes);
    expect([...planes].map((v) => Math.round(v * 10) / 10)).toEqual([1, 0, 0, 1, 0.2, 0.4]);
  });

  it("is right about the colours in a picture that the grid does not divide evenly", () => {
    const { size } = DETECTOR.light;
    expect(size % GRID.rows).not.toBe(0);
    const planes = new Float32Array(3 * size * size).fill(0.4);
    expect(toGrid(planes, size).every((colour) => Math.abs(colour - 0.4) < 1e-5)).toBe(true);
  });

  it("averages each cell of the colour grid", () => {
    const size = 96;
    const planes = new Float32Array(3 * size * size);
    // Red grows from left to right, green is full in the lower half, blue is empty.
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        planes[y * size + x] = Math.floor(x / 6) / 16;
        planes[size * size + y * size + x] = y < size / 2 ? 0 : 1;
      }
    }
    const grid = toGrid(planes, size);
    expect(grid).toHaveLength(GRID.columns * GRID.rows * 3);
    expect(grid[0]).toBeCloseTo(0);
    expect(grid[(GRID.columns - 1) * 3]).toBeCloseTo(15 / 16);
    expect(grid[1]).toBeCloseTo(0);
    expect(grid[(GRID.rows - 1) * GRID.columns * 3 + 1]).toBeCloseTo(1);
    expect(grid[2]).toBe(0);
  });
});
