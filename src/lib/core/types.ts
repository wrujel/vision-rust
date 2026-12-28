/** A corner or end point: 0 to 1 across and 0 to 1 down the picture. */
export type Spot = [x: number, y: number];

/** Which model found a thing. The numbers are the ones the Rust core uses. */
export const Source = { Live: 0, Words: 1, Marked: 2 } as const;
export type Source = (typeof Source)[keyof typeof Source];

/** A followed thing at one moment, in shares of the picture. */
export interface Thing {
  id: number;
  label: number;
  x: number;
  y: number;
  w: number;
  h: number;
  score: number;
  source: Source;
}

export interface Arrival {
  /** The viewer moved to another moment. */
  jumped: boolean;
  /** The video itself changed to another shot. */
  cut: boolean;
}

export type Rule =
  | { kind: "crosses"; from: Spot; to: Spot }
  | { kind: "enters"; area: Spot[] }
  | { kind: "stays"; area: Spot[]; seconds: number }
  | { kind: "gathers"; area: Spot[]; moreThan: number }
  | { kind: "meets"; with: number[]; gap: number };

/** A rule about certain names. No names means anything. */
export type Pattern = { id: number; labels: number[] } & Rule;

export interface PatternEvent {
  pattern: number;
  time: number;
  /** 0 when the event is about several names. */
  label: number;
  things: number[];
  /** crosses: 1 to the right-hand side of the line, -1 back. gathers: the most at once. */
  amount: number;
}

/** How often a pattern happened. A line can be crossed there and back; everything else only counts up. */
export interface Count {
  pattern: number;
  there: number;
  back: number;
}

/** Something that happened, as the timeline draws it. */
export type Mark = Pick<PatternEvent, "pattern" | "time" | "amount">;

/** Where one thing was over time, as few straight pieces. */
export interface Thread {
  id: number;
  label: number;
  /** Pairs: a time, and the place from left (0) to right (1). */
  path: Float32Array;
}

/** What the page shows about the whole video. It stays small, however long someone watches. */
export interface Report {
  /** Stretches of the video that were analysed. */
  covered: [start: number, end: number][];
  /** Names of what was seen for a while, in the order they first appeared. */
  kinds: number[];
  counts: Count[];
  /** What happened last, the newest first. */
  latest: PatternEvent[];
}

export const EMPTY_REPORT: Report = { covered: [], kinds: [], counts: [], latest: [] };
