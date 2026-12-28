import type { Count, Pattern, Spot, Thing } from "./core/types";
import type { Box } from "./engine/protocol";
import { wayAcross } from "./patterns";
import type { Trail } from "./session.svelte";

/** The canvas over the video. Sizes are in CSS pixels. */
export interface Sheet {
  context: CanvasRenderingContext2D;
  width: number;
  height: number;
  font: string;
}

/** The inks of the timeline, dark enough to carry white words on any video. */
const INKS = ["#1d5fbd", "#c8401a", "#7a3aa8", "#8f6200", "#0a747e", "#b8246f", "#2f7d32", "#6a5442"];
/** The viewer's own lines and areas. */
const OWN = "#12231b";
const PAPER = "#f2f8f4";
/** Every stroke gets a pale edge, or it would vanish on dark pictures. */
const EDGE = "rgba(242, 248, 244, 0.85)";

function stroke({ context }: Sheet, colour: string, width: number, trace: () => void): void {
  context.lineJoin = "round";
  context.lineCap = "round";
  for (const [ink, thickness] of [
    [EDGE, width + 2],
    [colour, width],
  ] as const) {
    context.strokeStyle = ink;
    context.lineWidth = thickness;
    context.beginPath();
    trace();
    context.stroke();
  }
}

/** Writes a few words on a small plate of their own colour. */
function write({ context, width, font }: Sheet, text: string, x: number, y: number, plate: string, ink: string): void {
  context.font = font;
  context.textBaseline = "middle";
  const size = context.measureText(text).width;
  const left = Math.min(Math.max(x, 0), Math.max(0, width - size - 10));
  context.fillStyle = plate;
  context.fillRect(left, y - 9, size + 10, 18);
  context.fillStyle = ink;
  context.fillText(text, left + 5, y + 0.5);
}

export function paintThings(
  sheet: Sheet,
  things: readonly Thing[],
  trails: ReadonlyMap<number, Trail>,
  look: { inkOf(label: number): number; titleOf(label: number, id: number): string },
): void {
  const { context, width, height } = sheet;
  for (const thing of things) {
    const ink = INKS[look.inkOf(thing.label) % INKS.length]!;
    const trail = trails.get(thing.id);
    const [x, y, w, h] = [thing.x * width, thing.y * height, thing.w * width, thing.h * height];
    if (trail && trail.length > 1) {
      context.globalAlpha = 0.75;
      stroke(sheet, ink, 1.5, () => {
        for (const spot of trail) context.lineTo(spot.x * width, spot.y * height);
        // The box is drawn where the thing is by now, a little further than the last answer.
        context.lineTo(x + w / 2, y + h);
      });
      context.globalAlpha = 1;
    }
    stroke(sheet, ink, 2, () => context.rect(x, y, w, h));
    // Tiny boxes in a crowd stay readable without their names.
    if (w > 26 || h > 40) {
      const above = y > 20;
      write(sheet, look.titleOf(thing.label, thing.id), x - 1, above ? y - 10 : y + 10, ink, "#fff");
    }
  }
}

/** The box the viewer is placing. Everything outside it dims. */
export function paintMark(sheet: Sheet, { x, y, w, h }: Box): void {
  const { context, width, height } = sheet;
  context.fillStyle = "rgba(0, 0, 0, 0.45)";
  context.beginPath();
  context.rect(0, 0, width, height);
  context.rect(x * width, y * height, w * width, h * height);
  context.fill("evenodd");
  stroke(sheet, PAPER, 2.5, () => context.rect(x * width, y * height, w * width, h * height));
}

const place = (spot: Spot, width: number, height: number): [number, number] => [spot[0] * width, spot[1] * height];

export function paintPattern(sheet: Sheet, pattern: Pattern, count: Count | undefined, isSelected: boolean): void {
  const { context, width, height } = sheet;
  const { there, back } = count ?? { there: 0, back: 0 };
  if (pattern.kind === "crosses") {
    const [a, b] = [place(pattern.from, width, height), place(pattern.to, width, height)];
    stroke(sheet, OWN, isSelected ? 3.5 : 2.5, () => {
      context.moveTo(...a);
      context.lineTo(...b);
    });
    const [middleX, middleY] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const aspect = width / height;
    const right = wayAcross(pattern.from, pattern.to, 1, aspect).arrow;
    const left = wayAcross(pattern.from, pattern.to, -1, aspect).arrow;
    write(sheet, `${there} ${right}   ${left} ${back}`, middleX + 8, middleY, OWN, PAPER);
    return;
  }
  if (!("area" in pattern) || pattern.area.length < 3) return;
  const corners = pattern.area.map((spot) => place(spot, width, height));
  context.beginPath();
  for (const corner of corners) context.lineTo(...corner);
  context.closePath();
  context.globalAlpha = isSelected ? 0.16 : 0.08;
  context.fillStyle = OWN;
  context.fill();
  context.globalAlpha = 1;
  context.setLineDash([7, 5]);
  stroke(sheet, OWN, isSelected ? 2.5 : 1.75, () => {
    for (const corner of corners) context.lineTo(...corner);
    context.closePath();
  });
  context.setLineDash([]);
  const highest = corners.reduce((best, corner) => (corner[1] < best[1] ? corner : best));
  write(sheet, String(there + back), highest[0] + 6, highest[1] + 13, OWN, PAPER);
}
