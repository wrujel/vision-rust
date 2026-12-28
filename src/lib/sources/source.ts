export type SourceKind = "sample" | "file" | "camera" | "youtube";

/** A picture and the moment of the video that it shows. Whoever gets one must close its frame. */
export interface Picture {
  frame: VideoFrame;
  time: number;
}

/** Hands out a copy of a picture. When nobody asks for it, nothing is copied. */
export type Take = () => Picture | null;

export interface SourceEvents {
  /** A new picture is on screen. */
  onFrame(take: Take, time: number): void;
  /** Something about playing, length or sharing changed. */
  onChange(): void;
  onProblem(message: string): void;
}

/** Something that plays pictures: a file, a camera or a YouTube player. */
export interface VideoSource {
  readonly kind: SourceKind;
  readonly title: string;
  /** What belongs on the stage. */
  readonly element: HTMLElement;
  /** Whether pictures can be read now. A YouTube player needs the viewer's permission first. */
  readonly canSee: boolean;
  /** Seconds, or Infinity for a camera. 0 while unknown. */
  readonly duration: number;
  readonly time: number;
  readonly playing: boolean;
  start(events: SourceEvents): void;
  play(): void;
  pause(): void;
  seek(time: number): void;
  /** The picture on screen right now. */
  still(): Picture | null;
  dispose(): void;
}
