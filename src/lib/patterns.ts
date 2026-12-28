import type { Pattern, PatternEvent, Spot } from "./core/types";
import { listNames, type OwnNames } from "./names";

export type Kind = Pattern["kind"];

export interface KindInfo {
  /** Completes "Tell me when a car …". */
  verb: string;
  /** Works in a drawn area or, without one, in the whole picture. */
  anywhere?: boolean;
}

export const KINDS: Record<Kind, KindInfo> = {
  crosses: { verb: "crosses a line" },
  enters: { verb: "enters an area" },
  stays: { verb: "stays", anywhere: true },
  gathers: { verb: "is in a group", anywhere: true },
  meets: { verb: "touches" },
};

/** The points a viewer can move, with the words a screen reader says for each. */
export function spotsOf(pattern: Pattern): { spot: Spot; label: string }[] {
  if (pattern.kind === "crosses") {
    return [
      { spot: pattern.from, label: "First end of the line" },
      { spot: pattern.to, label: "Second end of the line" },
    ];
  }
  return "area" in pattern ? pattern.area.map((spot, i) => ({ spot, label: `Corner ${i + 1} of the area` })) : [];
}

/** Whether it has a place in the picture that the viewer can change. */
export const canMove = (pattern: Pattern) => spotsOf(pattern).length > 0;

export function moveSpot(pattern: Pattern, index: number, spot: Spot): Pattern {
  if (pattern.kind === "crosses") return { ...pattern, [index === 0 ? "from" : "to"]: spot };
  if (!("area" in pattern)) return pattern;
  return { ...pattern, area: pattern.area.map((old, i) => (i === index ? spot : old)) };
}

/** One short line that says what a pattern looks for. */
export function describe(pattern: Pattern, own: OwnNames): string {
  const many = listNames(pattern.labels, 2, own);
  const Many = many.charAt(0).toUpperCase() + many.slice(1);
  const within = "area" in pattern && pattern.area.length > 2 ? " in the area" : "";
  switch (pattern.kind) {
    case "crosses":
      return `${Many} crossing the line`;
    case "enters":
      return `${Many} entering the area`;
    case "stays":
      return `${Many} staying ${pattern.seconds} seconds or longer${within}`;
    case "gathers":
      return `More than ${pattern.moreThan} ${many} at once${within}`;
    case "meets":
      return `${Many} touching ${listNames(pattern.with, 2, own)}`;
  }
}

const ARROWS = ["→", "↘", "↓", "↙", "←", "↖", "↑", "↗"];
const WAYS = ["right", "down and right", "down", "down and left", "left", "up and left", "up", "up and right"];

export interface Way {
  arrow: string;
  words: string;
  /** Whether its mark on the timeline points down: the threads run down when things move right. */
  falls: boolean;
}

/** Which way a thing moves when it crosses to the right-hand side of the line (`amount` 1) or back. */
export function wayAcross(from: Spot, to: Spot, amount: number, aspect: number): Way {
  const [dx, dy] = [(to[0] - from[0]) * aspect, to[1] - from[1]];
  // The right-hand side, seen while walking from `from` to `to` on a picture whose y grows downwards.
  const angle = Math.atan2(dx * amount, -dy * amount);
  const eighth = (Math.round(angle / (Math.PI / 4)) + 8) % 8;
  return { arrow: ARROWS[eighth]!, words: WAYS[eighth]!, falls: eighth <= 2 || eighth === 7 };
}

/** What happened, for one mark on the timeline. */
export function describeEvent(event: PatternEvent, pattern: Pattern, own: OwnNames, aspect: number): string {
  const one = listNames(event.label ? [event.label] : pattern.labels, 1, own);
  const One = one.charAt(0).toUpperCase() + one.slice(1);
  switch (pattern.kind) {
    case "crosses":
      return `${One} crossed, going ${wayAcross(pattern.from, pattern.to, event.amount, aspect).words}`;
    case "enters":
      return `${One} entered the area`;
    case "stays":
      return `${One} stayed ${pattern.seconds} seconds`;
    case "gathers":
      return `${event.amount} ${listNames(pattern.labels, 2, own)} at once`;
    case "meets":
      return `${listNames(pattern.labels, 1, own)} touched ${listNames(pattern.with, 1, own)}`.replace(/^./, (c) =>
        c.toUpperCase(),
      );
  }
}
