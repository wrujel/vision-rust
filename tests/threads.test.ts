import { describe, expect, it } from "vitest";
import type { Thread } from "../src/lib/core/types";
import { paintMarks, paintPaper, paintThreads, paintWhole, placeAt, type Chart } from "../src/lib/threads";

/** Stands in for a canvas: writes down every shape together with how it was painted. */
function paper(width: number, height: number, view: Chart["view"]) {
  const filled: { colour: string; at: number[] }[] = [];
  const framed: number[][] = [];
  const drawn: { colour: string; alpha: number; thickness: number; path: number[][] }[] = [];
  let path: number[][] = [];
  const context = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    globalAlpha: 1,
    fillRect: (...at: number[]) => filled.push({ colour: context.fillStyle, at }),
    strokeRect: (...at: number[]) => framed.push(at),
    beginPath: () => (path = []),
    moveTo: (...at: number[]) => path.push(at),
    lineTo: (...at: number[]) => path.push(at),
    rect: (...at: number[]) => path.push(at),
    stroke: () =>
      drawn.push({ colour: context.strokeStyle, alpha: context.globalAlpha, thickness: context.lineWidth, path }),
    fill: () => drawn.push({ colour: context.fillStyle, alpha: context.globalAlpha, thickness: 0, path }),
  };
  const colours = { page: "page", sheet: "sheet", rule: "rule", ink: "ink" };
  const chart: Chart = { context: context as unknown as CanvasRenderingContext2D, width, height, view, colours };
  const filledWith = (colour: string) => filled.filter((shape) => shape.colour === colour).map(({ at }) => at);
  return { chart, context, drawn, framed, filledWith };
}

describe("painting the timeline", () => {
  // Ten pixels for each second.
  const minute = { from: 0, to: 60 };

  it("is brighter where the video was watched, with a line at every round moment and under every row", () => {
    const { chart, filledWith } = paper(600, 200, minute);
    paintPaper(
      chart,
      [{ y0: 20, height: 50 }],
      [
        [10, 20],
        [70, 80], // not on this page
      ],
    );
    expect(filledWith("page")).toEqual([[0, 0, 600, 200]]);
    expect(filledWith("sheet")).toEqual([[100, 0, 100, 200]]);
    expect(filledWith("rule")).toEqual([
      ...[0, 100, 200, 300, 400, 500, 600].map((x) => [x, 0, 1, 200]),
      [0, 69, 600, 1],
    ]);
  });

  it("draws each thread in its own row, and fades the others when one is raised", () => {
    const rows = [{ label: 3, ink: "blue", y0: 0, height: 52 }];
    const threads: Thread[] = [
      { id: 1, label: 3, path: new Float32Array([0, 0, 30, 1]) },
      { id: 2, label: 3, path: new Float32Array([10, 0.5, 20, 2]) }, // runs out of the picture
      { id: 3, label: 1, path: new Float32Array([0, 0, 30, 1]) }, // has no row
    ];
    const plain = paper(600, 52, minute);
    paintThreads(plain.chart, rows, threads, null);
    expect(plain.drawn.map(({ colour, alpha, thickness, path }) => [colour, alpha, thickness, path])).toEqual([
      ["blue", 1, 1.6, [[0, 6], [300, 46]]], // prettier-ignore
      ["blue", 1, 1.6, [[100, 26], [200, 46]]], // prettier-ignore
    ]);

    const raised = paper(600, 52, minute);
    paintThreads(raised.chart, rows, threads, 2);
    expect(raised.drawn.map(({ alpha, thickness }) => [alpha, thickness])).toEqual([
      [0.25, 1.6],
      [1, 3],
    ]);
    expect(raised.context.globalAlpha).toBe(1);
  });

  it("lets marks point the way things went, and draws plain ones where there is no way", () => {
    const { chart, drawn } = paper(600, 80, minute);
    const rows = [
      { pattern: 1, falls: true, y0: 0, height: 40 },
      { pattern: 2, falls: null, y0: 40, height: 40 },
    ];
    paintMarks(chart, rows, [
      { pattern: 1, time: 30, amount: 1 },
      { pattern: 1, time: 30, amount: -1 },
      { pattern: 2, time: 6, amount: 4 },
      { pattern: 9, time: 6, amount: 1 }, // has no row
    ]);
    expect(drawn.map(({ colour }) => colour)).toEqual(["ink", "ink", "ink"]);
    const [there, back, plain] = drawn.map(({ path }) => path);
    expect(there!.at(-1)).toEqual([300, 29]);
    expect(back!.at(-1)).toEqual([300, 11]);
    expect(plain).toEqual([[58.5, 51, 3, 18]]);
  });

  it("shows the whole video as one strip, with a frame around the part below", () => {
    const { chart, framed, filledWith } = paper(600, 20, { from: 0, to: 600 });
    paintWhole(chart, { from: 60, to: 180 }, [[0, 100]], [{ pattern: 1, time: 50, amount: 1 }]);
    expect(filledWith("sheet")).toEqual([[0, 0, 100, 20]]);
    expect(filledWith("ink")).toEqual([[50, 0, 1, 20]]);
    expect(framed).toEqual([[60.75, 0.75, 118.5, 18.5]]);
  });

  it("knows the place of a thing that was seen once, or twice at the same moment", () => {
    expect(placeAt(new Float32Array([2, 0.5]), 2)).toBe(0.5);
    expect(placeAt(new Float32Array([1, 0.25, 1, 0.75]), 1)).toBe(0.25);
  });
});
