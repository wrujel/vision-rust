import type { Picture, SourceEvents, SourceKind, VideoSource } from "./source";

/** A `<video>` element as a source: the sample clip, a file of the viewer or a camera. */
export class ElementSource implements VideoSource {
  readonly kind: SourceKind;
  readonly title: string;
  readonly element: HTMLVideoElement;
  readonly #cleanUp: () => void;
  #events: SourceEvents | null = null;
  #waiting = 0;
  /** Whether a picture came since the video was loaded. */
  #hasPlayed = false;

  private constructor(kind: SourceKind, title: string, element: HTMLVideoElement, cleanUp: () => void) {
    this.kind = kind;
    this.title = title;
    this.element = element;
    this.#cleanUp = cleanUp;
  }

  static #video(): HTMLVideoElement {
    const video = document.createElement("video");
    video.playsInline = true;
    // The browser's own full screen would leave the boxes behind.
    video.setAttribute("controlslist", "nofullscreen");
    video.disablePictureInPicture = true;
    // Browsers only start a video by themselves when it is silent.
    video.muted = true;
    return video;
  }

  static sample(address: string, title: string): ElementSource {
    const video = this.#video();
    video.src = address;
    video.loop = true;
    video.controls = true;
    video.autoplay = true;
    return new ElementSource("sample", title, video, () => {});
  }

  static file(file: File): ElementSource {
    const video = this.#video();
    const address = URL.createObjectURL(file);
    video.src = address;
    video.controls = true;
    video.autoplay = true;
    return new ElementSource("file", file.name, video, () => URL.revokeObjectURL(address));
  }

  static async camera(): Promise<ElementSource> {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    const video = this.#video();
    video.srcObject = stream;
    video.autoplay = true;
    return new ElementSource("camera", "Your camera", video, () => stream.getTracks().forEach((track) => track.stop()));
  }

  get canSee(): boolean {
    return true;
  }

  get duration(): number {
    return Number.isNaN(this.element.duration) ? 0 : this.element.duration;
  }

  get time(): number {
    return this.element.currentTime;
  }

  get playing(): boolean {
    return !this.element.paused && !this.element.ended;
  }

  start(events: SourceEvents): void {
    this.#events = events;
    for (const name of ["play", "pause", "ended", "durationchange", "seeked", "loadedmetadata"] as const) {
      this.element.addEventListener(name, () => this.#events?.onChange());
    }
    // Pictures that arrive during a jump are skipped, so a paused video shows its new one here.
    this.element.addEventListener("seeked", () => {
      if (this.element.paused) this.#events?.onFrame(() => this.still(), this.time);
    });
    this.element.addEventListener("error", () => this.#onError());
    this.#waitForPicture();
  }

  play(): void {
    // Refused when the page was never clicked. The controls are right there, so nothing is lost.
    this.element.play().catch(() => {});
  }

  pause(): void {
    this.element.pause();
  }

  seek(time: number): void {
    this.element.currentTime = time;
  }

  still(): Picture | null {
    try {
      // The next picture may be there before the browser announced it, so each one tells its own time.
      // The clock of a camera's pictures has nothing to do with the time on the page.
      const frame = new VideoFrame(this.element);
      return { frame, time: this.kind === "camera" ? this.time : frame.timestamp / 1e6 };
    } catch {
      return null; // no picture yet
    }
  }

  dispose(): void {
    this.#events = null;
    this.element.cancelVideoFrameCallback(this.#waiting);
    this.element.pause();
    this.element.removeAttribute("src");
    this.element.srcObject = null;
    this.element.load();
    this.#cleanUp();
  }

  /**
   * A video that has played already can play again: it only lost its decoder, such as when the graphics
   * card starts over. It goes on where it was.
   */
  #onError(): void {
    if (!this.#events) return;
    if (!this.#hasPlayed || this.kind === "camera") {
      this.#events.onProblem("This browser cannot play that video. MP4 (H.264) and WebM work almost everywhere.");
      return;
    }
    const { time } = this;
    this.#hasPlayed = false;
    this.element.autoplay = !this.element.paused;
    this.element.load();
    this.element.currentTime = time;
  }

  #waitForPicture(): void {
    this.#waiting = this.element.requestVideoFrameCallback((_, { mediaTime }) => {
      if (!this.#events) return;
      // First of all, so that a picture that goes wrong is not the last one.
      this.#waitForPicture();
      this.#hasPlayed = true;
      // The old picture can still come by once while the video jumps.
      if (!this.element.seeking) {
        this.#events.onFrame(() => this.still(), this.kind === "camera" ? this.time : mediaTime);
      }
    });
  }
}
