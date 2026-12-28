import type { Mark, Report, Thread } from "./core/types";
import { ticks } from "./time";
import type { View } from "./view";

/** One row of the timeline, in pixels from its upper edge. */
export interface Row {
  y0: number;
  height: number;
}

export interface KindRow extends Row {
  label: number;
  ink: string;
}

export interface PatternRow extends Row {
  pattern: number;
  /** Whether crossings to the right-hand side of the line point down. Null draws plain marks. */
  falls: boolean | null;
}

export interface Chart {
  context: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** The seconds that the full width stands for. */
  view: View;
  colours: { page: string; sheet: string; rule: string; ink: string };
}

const PADDING = 6;

/** The video position a pixel stands for, and back. */
export const timeAt = (x: number, width: number, { from, to }: View) =>
  Math.min(to, Math.max(from, from + (x / width) * (to - from)));
export const xAt = (time: number, { width, view }: Pick<Chart, "width" | "view">) =>
  ((time - view.from) / (view.to - view.from)) * width;

/** Where a thread runs inside its row: the left of the picture is up, the right is down. */
const yAt = (place: number, row: Row) =>
  row.y0 + PADDING + Math.min(1, Math.max(0, place)) * (row.height - 2 * PADDING);

/** Paints the ruled paper, brighter where the video was already watched. */
export function paintPaper(chart: Chart, rows: readonly Row[], covered: Report["covered"]): void {
  const { context, width, height, colours } = chart;
  context.fillStyle = colours.page;
  context.fillRect(0, 0, width, height);
  context.fillStyle = colours.sheet;
  for (const [start, end] of covered) {
    const [left, right] = [Math.max(0, xAt(start, chart)), Math.min(width, xAt(end, chart))];
    if (right >= 0 && left <= width) context.fillRect(left, 0, Math.max(1, right - left), height);
  }
  context.fillStyle = colours.rule;
  for (const time of ticks(chart.view.from, chart.view.to, Math.max(2, width / 90)))
    context.fillRect(Math.round(xAt(time, chart)), 0, 1, height);
  for (const row of rows) context.fillRect(0, row.y0 + row.height - 1, width, 1);
}

export function paintThreads(
  chart: Chart,
  rows: readonly KindRow[],
  threads: readonly Thread[],
  raised: number | null,
): void {
  const { context } = chart;
  context.lineJoin = "round";
  context.lineCap = "round";
  const byLabel = new Map(rows.map((row) => [row.label, row]));
  // One stroke for each thread. A single one for a whole row took twice as long.
  for (const thread of threads) {
    const row = byLabel.get(thread.label);
    if (!row) continue;
    context.globalAlpha = raised === null || raised === thread.id ? 1 : 0.25;
    context.strokeStyle = row.ink;
    context.lineWidth = raised === thread.id ? 3 : 1.6;
    context.beginPath();
    for (let i = 0; i < thread.path.length; i += 2) {
      context.lineTo(xAt(thread.path[i]!, chart), yAt(thread.path[i + 1]!, row));
    }
    context.stroke();
  }
  context.globalAlpha = 1;
}

export function paintMarks(chart: Chart, rows: readonly PatternRow[], marks: readonly Mark[]): void {
  const { context, colours } = chart;
  context.fillStyle = colours.ink;
  const byPattern = new Map(rows.map((row) => [row.pattern, row]));
  for (const mark of marks) {
    const row = byPattern.get(mark.pattern);
    if (!row) continue;
    const middle = row.y0 + row.height / 2;
    const x = xAt(mark.time, chart);
    context.beginPath();
    if (row.falls !== null) {
      const tip = mark.amount > 0 === row.falls ? 9 : -9;
      context.moveTo(x - 5, middle - tip / 2);
      context.lineTo(x + 5, middle - tip / 2);
      context.lineTo(x, middle + tip);
    } else {
      context.rect(x - 1.5, middle - 9, 3, 18);
    }
    context.fill();
  }
}

/** Paints the whole video as one narrow strip: what was watched, what happened, and the part below. */
export function paintWhole(chart: Chart, shown: View, covered: Report["covered"], marks: readonly Mark[]): void {
  const { context, width, height, colours } = chart;
  context.fillStyle = colours.rule;
  context.fillRect(0, 0, width, height);
  context.fillStyle = colours.sheet;
  for (const [start, end] of covered)
    context.fillRect(xAt(start, chart), 0, Math.max(1, xAt(end, chart) - xAt(start, chart)), height);
  context.fillStyle = colours.ink;
  for (const { time } of marks) context.fillRect(xAt(time, chart), 0, 1, height);
  context.strokeStyle = colours.ink;
  context.lineWidth = 1.5;
  const left = xAt(shown.from, chart);
  context.strokeRect(left + 0.75, 0.75, Math.max(4, xAt(shown.to, chart) - left - 1.5), height - 1.5);
}

/** Where a thread is at `time`, or null when it does not exist then. */
export function placeAt(path: Float32Array, time: number): number | null {
  if (path.length < 2 || time < path[0]! || time > path[path.length - 2]!) return null;
  for (let i = 2; i < path.length; i += 2) {
    const [before, after] = [path[i - 2]!, path[i]!];
    if (time > after) continue;
    const share = after > before ? (time - before) / (after - before) : 0;
    return path[i - 1]! + share * (path[i + 1]! - path[i - 1]!);
  }
  return path[path.length - 1]!;
}

/** The thread under a point, if one passes within a few pixels. */
export function threadNear(
  x: number,
  y: number,
  chart: Pick<Chart, "width" | "view">,
  rows: readonly KindRow[],
  threads: readonly Thread[],
): Thread | null {
  const row = rows.find(({ y0, height }) => y >= y0 && y < y0 + height);
  if (!row) return null;
  const time = timeAt(x, chart.width, chart.view);
  let nearest: Thread | null = null;
  let least = 9;
  for (const thread of threads) {
    if (thread.label !== row.label) continue;
    const place = placeAt(thread.path, time);
    if (place === null) continue;
    const distance = Math.abs(yAt(place, row) - y);
    if (distance < least) [nearest, least] = [thread, distance];
  }
  return nearest;
}
