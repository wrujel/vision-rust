import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { Core } from "../src/lib/core/core";
import { Source, type Pattern } from "../src/lib/core/types";
import { placeAt, threadNear, timeAt } from "../src/lib/threads";
import { follow } from "../src/lib/view";

/** The real compiled core, the same file the page loads. */
const file = readFileSync(new URL("../src/lib/core/core.wasm", import.meta.url));
const WIDE = 16 / 9;
const CAR = 3;

const line: Pattern = { id: 1, labels: [CAR], kind: "crosses", from: [0.5, 1], to: [0.5, 0] };

/** A raw detector answer with one car whose left edge is at `x`. */
function carAt(x: number): [Float32Array, Float32Array, number] {
  const names = 91;
  const scores = new Float32Array(names).fill(-6);
  scores[CAR] = 2.5;
  return [scores, new Float32Array([x + 0.05, 0.5, 0.1, 0.1]), names];
}

function drive(core: Core, from: number, to: number) {
  for (let time = from; time < to; time += 1 / 30) {
    core.arrive(null, time, WIDE);
    core.seeDetr(...carAt(0.05 + 0.2 * time), time);
    core.show(time);
  }
}

describe("the core from JavaScript", () => {
  let core: Core;
  beforeEach(async () => {
    core = await Core.load(file);
  });

  it("follows a car, counts it and draws its thread", () => {
    core.setPatterns([line]);
    drive(core, 0, 4);
    const [thing] = core.peek(3.95);
    expect(thing).toMatchObject({ id: 1, label: CAR, source: Source.Live });
    expect(thing!.x).toBeCloseTo(0.05 + 0.2 * 3.95, 1);

    const { latest, counts, kinds, covered } = core.report();
    expect(latest).toHaveLength(1);
    expect(latest[0]).toMatchObject({ pattern: 1, label: CAR, amount: 1 });
    expect(latest[0]!.time).toBeCloseTo(2, 0);
    expect(counts).toEqual([{ pattern: 1, there: 1, back: 0 }]);
    expect(kinds).toEqual([CAR]);
    expect(covered).toHaveLength(1);

    const [thread] = core.threads(0, 4);
    expect(thread).toMatchObject({ id: 1, label: CAR });
    expect(placeAt(thread!.path, 2)).toBeCloseTo(0.5, 1);
  });

  it("hands out only the part of the timeline that is shown", () => {
    core.setPatterns([line]);
    drive(core, 0, 4);
    expect(core.marks(1, 3, 100)).toMatchObject([{ pattern: 1, amount: 1 }]);
    expect(core.marks(3, 4, 100)).toEqual([]);
    expect(core.threads(3, 4)).toHaveLength(1);
    expect(core.threads(20, 30)).toEqual([]);
  });

  it("counts what went by before the line was drawn", () => {
    drive(core, 0, 4);
    const before = core.revision;
    core.setPatterns([line]);
    expect(core.revision).not.toBe(before);
    expect(core.report().latest).toHaveLength(1);
  });

  it("joins boxes from slower models", () => {
    const found = [{ label: 1000, x: 0.1, y: 0.1, w: 0.2, h: 0.2, score: 0.8 }];
    for (const time of [0, 0.2, 0.4]) {
      core.arrive(null, time, WIDE);
      core.see(Source.Words, found, time);
      core.show(time);
    }
    expect(core.peek(0.4)).toMatchObject([{ label: 1000, source: Source.Words }]);
  });

  it("notices jumps and starts over when told", () => {
    drive(core, 0, 2);
    expect(core.arrive(null, 30, WIDE)).toEqual({ jumped: true, cut: false });
    core.reset();
    expect(core.report().kinds).toEqual([]);
  });

  it("starts from an answer of the server, and can be let go", async () => {
    const other = await Core.load(new Response(file, { headers: { "Content-Type": "application/wasm" } }));
    drive(other, 0, 1);
    expect(other.peek(0.95)).toHaveLength(1);
    expect(core.report().kinds).toEqual([]);
    other.free();
  });

  it("explains a pattern it does not understand", () => {
    expect(() => core.setPatterns([{ id: 1, labels: [], kind: "flies" } as unknown as Pattern])).toThrow(/flies/);
  });
});

describe("threads on the timeline", () => {
  const path = new Float32Array([1, 0, 3, 1, 5, 1]);
  const rows = [{ label: CAR, ink: "", y0: 100, height: 52 }];
  const view = { from: 0, to: 6 };
  const chart = { width: 600, view };

  it("finds the place at any time", () => {
    expect([0.5, 1, 2, 4, 5, 5.5].map((time) => placeAt(path, time))).toEqual([null, 0, 0.5, 1, 1, null]);
    expect(placeAt(new Float32Array(), 1)).toBeNull();
  });

  it("finds the thread under the pointer", () => {
    const thread = { id: 7, label: CAR, path };
    // Two seconds in, the thread is in the middle of its row.
    expect(threadNear(200, 126, chart, rows, [thread])).toBe(thread);
    expect(threadNear(200, 145, chart, rows, [thread])).toBeNull();
    expect(threadNear(200, 20, chart, rows, [thread])).toBeNull();
    expect(threadNear(200, 126, chart, rows, [{ ...thread, label: 1 }])).toBeNull();
  });

  it("keeps times inside the part that is shown", () => {
    expect([-5, 300, 900].map((x) => timeAt(x, 600, view))).toEqual([0, 3, 6]);
    expect([-5, 300, 900].map((x) => timeAt(x, 600, { from: 60, to: 180 }))).toEqual([60, 120, 180]);
  });
});

describe("the part of the video on the timeline", () => {
  const start = { from: 0, to: 60 };

  it("shows a short video whole", () => {
    expect(follow(start, 10, 36, 1200, false)).toEqual({ from: 0, to: 36 });
    expect(follow(start, 10, 170, 1200, false)).toEqual({ from: 0, to: 170 });
  });

  it("turns the pages of a long one, and stays while the present is on the page", () => {
    const first = follow(start, 0, 7200, 1200, false);
    expect(first).toEqual({ from: 0, to: 120 });
    expect(follow(first, 119, 7200, 1200, false)).toBe(first);
    const second = follow(first, 120, 7200, 1200, false);
    expect(second).toEqual({ from: 90, to: 210 });
    // Jumping back shows what came right before.
    expect(follow(second, 45, 7200, 1200, false)).toEqual({ from: 15, to: 135 });
  });

  it("does not run past the end, except for a camera", () => {
    const last = follow(start, 7190, 7200, 1200, false);
    expect(last).toEqual({ from: 7080, to: 7200 });
    expect(follow(last, 7200, 7200, 1200, false)).toBe(last);
    expect(follow(start, 300, 300, 1200, true)).toEqual({ from: 270, to: 390 });
  });

  it("begins a new page when the window changes", () => {
    expect(follow({ from: 90, to: 210 }, 100, 7200, 2000, false)).toEqual({ from: 50, to: 250 });
  });
});
