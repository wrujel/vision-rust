import { describe, expect, it } from "vitest";
import type { Pattern, PatternEvent, Spot } from "../src/lib/core/types";
import { ANIMALS, FIRST_MARKED, FIRST_WORD, listNames, nameOf, titleOf, VEHICLES, withArticle } from "../src/lib/names";
import { canMove, describe as say, describeEvent, moveSpot, spotsOf, wayAcross } from "../src/lib/patterns";
import { clock, ticks } from "../src/lib/time";

const none = new Map<number, string>();
const WIDE = 16 / 9;
const event = (changes: Partial<PatternEvent>): PatternEvent => ({
  pattern: 1,
  time: 5,
  label: 3,
  things: [1],
  amount: 1,
  ...changes,
});

describe("names", () => {
  it("knows one and many", () => {
    expect([nameOf(1, 1, none), nameOf(1, 2, none), nameOf(6, 3, none)]).toEqual(["person", "people", "buses"]);
    expect([nameOf(999, 1, none), nameOf(999, 2, none)]).toEqual(["thing", "things"]);
    expect(nameOf(1000, 2, new Map([[1000, "yellow taxi"]]))).toBe("yellow taxi");
  });

  it("puts names together", () => {
    expect(listNames([], 2, none)).toBe("things");
    expect(listNames([3, 18, 1], 2, none)).toBe("cars, dogs or people");
    expect(listNames(VEHICLES.toReversed(), 1, none)).toBe("vehicle");
    expect(listNames(ANIMALS, 2, none)).toBe("animals");
  });

  it("numbers things, but not the only one of its name", () => {
    const own = new Map([
      [FIRST_WORD, "yellow taxi"],
      [FIRST_MARKED, "mark 1"],
    ]);
    expect([titleOf(3, 12, own), titleOf(FIRST_WORD, 7, own), titleOf(FIRST_MARKED, 9, own)]).toEqual([
      "car 12",
      "yellow taxi 7",
      "mark 1",
    ]);
  });

  it("chooses the article", () => {
    expect([3, 28, 5, 56, 20, 87].map(withArticle)).toEqual([
      "a car",
      "an umbrella",
      "an aeroplane",
      "broccoli",
      "a sheep",
      "a pair of scissors",
    ]);
  });
});

describe("patterns in words", () => {
  const down: Pattern = { id: 1, labels: [...VEHICLES], kind: "crosses", from: [0.5, 0], to: [0.5, 1] };

  it("describes every kind", () => {
    const area: Spot[] = [
      [0, 0],
      [1, 0],
      [1, 1],
    ];
    expect(say(down, none)).toBe("Vehicles crossing the line");
    expect(say({ id: 1, labels: [1], kind: "enters", area }, none)).toBe("People entering the area");
    expect(say({ id: 1, labels: [1], kind: "stays", area: [], seconds: 10 }, none)).toBe(
      "People staying 10 seconds or longer",
    );
    expect(say({ id: 1, labels: [1], kind: "gathers", area, moreThan: 3 }, none)).toBe(
      "More than 3 people at once in the area",
    );
    expect(say({ id: 1, labels: [1], kind: "meets", with: [18], gap: 0 }, none)).toBe("People touching dogs");
  });

  it("says which way something went across", () => {
    // Drawn downwards, the right-hand side of the line is the left half of the picture.
    expect(wayAcross([0.5, 0], [0.5, 1], 1, WIDE)).toEqual({ arrow: "←", words: "left", falls: false });
    expect(wayAcross([0.5, 0], [0.5, 1], -1, WIDE)).toEqual({ arrow: "→", words: "right", falls: true });
    expect(wayAcross([0, 0.5], [1, 0.5], 1, WIDE)).toEqual({ arrow: "↓", words: "down", falls: true });
    expect(wayAcross([1, 0.5], [0, 0.5], 1, WIDE)).toEqual({ arrow: "↑", words: "up", falls: false });
  });

  it("tells what happened", () => {
    expect(describeEvent(event({ amount: -1 }), down, none, WIDE)).toBe("Car crossed, going right");
    const door: Pattern = { id: 1, labels: [1], kind: "enters", area: [] };
    expect(describeEvent(event({ label: 1 }), door, none, WIDE)).toBe("Person entered the area");
    const bench: Pattern = { id: 1, labels: [1], kind: "stays", area: [], seconds: 10 };
    expect(describeEvent(event({ label: 18 }), bench, none, WIDE)).toBe("Dog stayed 10 seconds");
    const crowd: Pattern = { id: 1, labels: [1], kind: "gathers", area: [], moreThan: 3 };
    expect(describeEvent(event({ label: 1, amount: 9 }), crowd, none, WIDE)).toBe("9 people at once");
    const touch: Pattern = { id: 1, labels: [1], kind: "meets", with: [], gap: 0 };
    expect(describeEvent(event({ label: 0 }), touch, none, WIDE)).toBe("Person touched thing");
  });

  it("moves one point and leaves the rest", () => {
    expect(spotsOf(down)).toHaveLength(2);
    expect(moveSpot(down, 1, [0.2, 0.9])).toEqual({ ...down, to: [0.2, 0.9] });
    const touch: Pattern = { id: 1, labels: [], kind: "meets", with: [], gap: 0 };
    expect(spotsOf(touch)).toEqual([]);
    expect(moveSpot(touch, 0, [0, 0])).toBe(touch);
    const area: Spot[] = [
      [0, 0],
      [1, 0],
      [1, 1],
    ];
    const door: Pattern = { id: 1, labels: [1], kind: "enters", area };
    expect(spotsOf(door).map(({ label }) => label)).toEqual([1, 2, 3].map((i) => `Corner ${i} of the area`));
    expect(moveSpot(door, 1, [0.9, 0.1])).toEqual({ ...door, area: [area[0], [0.9, 0.1], area[2]] });
    expect(moveSpot(down, 0, [0.4, 0])).toEqual({ ...down, from: [0.4, 0] });
    expect([down, door, touch].map(canMove)).toEqual([true, true, false]);
  });
});

describe("time", () => {
  it("writes short and long times", () => {
    expect([0, 7.9, 754, 3723, Number.NaN, Infinity].map(clock)).toEqual([
      "0:00",
      "0:07",
      "12:34",
      "1:02:03",
      "0:00",
      "0:00",
    ]);
  });

  it("picks round moments that fit", () => {
    expect(ticks(0, 36, 8)).toEqual([0, 5, 10, 15, 20, 25, 30, 35]);
    expect(ticks(0, 3600, 6)).toEqual([0, 600, 1200, 1800, 2400, 3000, 3600]);
    expect(ticks(95, 215, 6)).toEqual([120, 150, 180, 210]);
    expect(ticks(0, 0, 6)).toEqual([]);
    expect(ticks(0, Infinity, 6)).toEqual([]);
    expect(ticks(0, 200_000, 5).length).toBeLessThanOrEqual(6);
  });
});
