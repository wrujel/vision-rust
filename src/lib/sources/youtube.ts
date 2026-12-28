import type { Picture, SourceEvents, VideoSource } from "./source";
import type { YouTubeLink } from "./youtube-link";

/** The parts of YouTube's own player interface that are used here. */
interface Player {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  getVideoData?(): { title?: string };
  destroy(): void;
}

interface PlayerLibrary {
  Player: new (
    element: HTMLElement,
    options: {
      events: { onReady(): void; onStateChange(event: { data: number }): void; onError(event: { data: number }): void };
    },
  ) => Player;
}

declare global {
  interface Window {
    YT?: PlayerLibrary & { loaded?: number };
    onYouTubeIframeAPIReady?: () => void;
  }
}

const PLAYING = 1;
/** Milliseconds after a jump in which the player may still show the old picture. */
const JUMPING = 250;
/** Seconds that a captured picture is old when it arrives here, measured in a window of Chrome. */
const ON_THE_WAY = 0.01;
/** The most pixels across that any model can use. */
const WIDEST = 1280;
/**
 * Pictures a second. Most videos have 24 to 30, but a limit of 30 would lose some of those: they do not
 * come evenly, and one that comes a little early is dropped. Of a video with 60 this takes every second.
 */
const RHYTHM = 40;

/**
 * How large the captured pictures should be. Without a limit the browser copies every pixel of a large
 * screen, thirty times a second. With a limit above the player's own size it draws the whole tab
 * larger, only to deliver that many. It counts what is asked for at the start; later changes would
 * only shrink the finished pictures.
 */
function limitsFor({ clientWidth, clientHeight }: HTMLElement): MediaTrackConstraints {
  const scale = Math.min(devicePixelRatio, WIDEST / Math.max(1, clientWidth));
  const most = (size: number) => ({ max: Math.max(1, Math.ceil(size * scale)) });
  return { width: most(clientWidth), height: most(clientHeight), frameRate: { ideal: RHYTHM } };
}

const PROBLEMS: Record<number, string> = {
  2: "That link does not lead to a video.",
  5: "YouTube could not play this video here.",
  100: "This video was removed or is private.",
  101: "The owner of this video does not allow it to play on other sites.",
  150: "The owner of this video does not allow it to play on other sites.",
  153: "YouTube did not recognise this page. Turn off anything that hides the page's address, such as a privacy extension.",
};

/** Only desktop Chrome and Edge can hand a page the pictures of a player inside it. */
export function canShareTab(): boolean {
  return (
    "RestrictionTarget" in self &&
    "MediaStreamTrackProcessor" in self &&
    Boolean(navigator.mediaDevices?.getDisplayMedia)
  );
}

let library: Promise<PlayerLibrary> | null = null;

function loadLibrary(): Promise<PlayerLibrary> {
  library ??= new Promise<PlayerLibrary>((resolve, reject) => {
    if (window.YT?.loaded) {
      resolve(window.YT);
      return;
    }
    window.onYouTubeIframeAPIReady = () => resolve(window.YT!);
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.addEventListener("error", () => {
      library = null;
      script.remove();
      reject(new Error("YouTube could not be reached."));
    });
    document.head.append(script);
  });
  return library;
}

/**
 * The official YouTube player.
 *
 * A page may not read the player's pictures. Chrome and Edge offer one way: the viewer lets the
 * page look at its own tab, and the page narrows that view to the box around the player. What is
 * drawn on top of that box stays out of the view. Frames are looked at and dropped; nothing is
 * recorded.
 */
export class YouTubeSource implements VideoSource {
  readonly kind = "youtube";
  /** The box around the player. Its styles are what the browser asks for to capture it alone. */
  readonly element: HTMLElement;
  #player: Player | null = null;
  #events: SourceEvents | null = null;
  #track: MediaStreamVideoTrack | null = null;
  #reader: ReadableStreamDefaultReader<VideoFrame> | null = null;
  #last: Picture | null = null;
  /** How much of the player is in the window, from 0 to 1. */
  #inView = 1;
  /** The page stopped the video because nobody could see it, and starts it again. */
  #isResting = false;
  /** Whether the video should start as soon as the player can do that. */
  #isWanted = false;
  #state = -1;
  #jumpedAt = -JUMPING;
  readonly #stopWatching: () => void;

  constructor(link: YouTubeLink) {
    this.element = document.createElement("div");
    Object.assign(this.element.style, { isolation: "isolate", transformStyle: "flat", background: "#000" });
    this.#place(link);

    // A half-hidden player gives a cut-off picture with every position wrong. And YouTube does not
    // allow its player to go on where nobody sees it.
    const eye = new IntersectionObserver(
      ([entry]) => {
        this.#inView = entry?.intersectionRatio ?? 0;
        this.#rest();
        this.#events?.onChange();
      },
      { threshold: [0, 0.5, 0.98, 1] },
    );
    eye.observe(this.element);
    const onHide = () => this.#rest();
    document.addEventListener("visibilitychange", onHide);
    this.#stopWatching = () => {
      eye.disconnect();
      document.removeEventListener("visibilitychange", onHide);
    };
  }

  /** Plays another video in the same box, so the viewer does not have to share the tab again. */
  show(link: YouTubeLink): void {
    this.#player?.destroy?.();
    this.#player = null;
    this.#state = -1;
    this.#jumpedAt = performance.now();
    this.#place(link);
    this.#connect();
    if (this.canSee) this.play();
  }

  get title(): string {
    return this.#player?.getVideoData?.().title || "YouTube video";
  }

  get canSee(): boolean {
    return this.#track !== null;
  }

  /** False when part of the player is scrolled away, so its picture cannot be used. */
  get fullyVisible(): boolean {
    return this.#inView > 0.98;
  }

  get duration(): number {
    return this.#player?.getDuration?.() ?? 0;
  }

  get time(): number {
    return this.#player?.getCurrentTime?.() ?? 0;
  }

  get playing(): boolean {
    return this.#state === PLAYING;
  }

  start(events: SourceEvents): void {
    this.#events = events;
    this.#connect();
  }

  /** Asks the viewer to share this tab. Must be called from a click. */
  async share(): Promise<void> {
    // The player gets its size when the page is drawn the next time.
    await new Promise(requestAnimationFrame);
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: limitsFor(this.element),
      audio: false,
      preferCurrentTab: true,
      selfBrowserSurface: "include",
    } as DisplayMediaStreamOptions);
    const track = stream.getVideoTracks()[0] as MediaStreamVideoTrack;
    try {
      await track.restrictTo(await RestrictionTarget.fromElement(this.element));
    } catch {
      track.stop();
      throw new Error("Only this tab works. Try again and choose “This tab”.");
    }
    // Another video was opened while the browser was asking.
    if (!this.#events) {
      track.stop();
      return;
    }
    this.#track = track;
    track.addEventListener("ended", () => this.#stopSharing());
    void this.#read(track);
    this.#events.onChange();
  }

  /** Starts looking again when no pictures come in although the video plays. */
  async wake(): Promise<void> {
    const track = this.#track;
    if (!track) return;
    // Not waited for: a view that is stuck may never say that it ended.
    void this.#reader?.cancel().catch(() => {});
    void this.#read(track);
    await track.restrictTo(await RestrictionTarget.fromElement(this.element)).catch(() => {});
  }

  play(): void {
    this.#isWanted = true;
    this.#isResting = false;
    this.#player?.playVideo?.();
  }

  pause(): void {
    this.#isWanted = false;
    this.#isResting = false;
    this.#player?.pauseVideo?.();
  }

  seek(time: number): void {
    this.#jumpedAt = performance.now();
    this.#player?.seekTo?.(time, true);
  }

  still(): Picture | null {
    return this.#last && { frame: this.#last.frame.clone(), time: this.#last.time };
  }

  dispose(): void {
    this.#events = null;
    this.#stopWatching();
    this.#track?.stop();
    this.#stopSharing();
    this.#player?.destroy?.();
    this.element.remove();
  }

  /** Puts a player for this video into the box. */
  #place({ id, start }: YouTubeLink): void {
    // Without its own full-screen button (fs), which would leave the boxes behind.
    const settings = new URLSearchParams({ enablejsapi: "1", playsinline: "1", fs: "0", origin: location.origin });
    if (start > 0) settings.set("start", String(start));
    const frame = document.createElement("iframe");
    frame.src = `https://www.youtube.com/embed/${id}?${settings}`;
    frame.title = "YouTube video player";
    frame.allow = "autoplay; encrypted-media";
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    this.element.replaceChildren(frame);
  }

  /** Takes control of the player in the box, as soon as YouTube's own code is there. */
  #connect(): void {
    const frame = this.element.querySelector("iframe")!;
    const isCurrent = () => this.#events !== null && this.element.contains(frame);
    loadLibrary()
      .then((youtube) => {
        if (!isCurrent()) return;
        this.#player = new youtube.Player(frame, {
          events: {
            onReady: () => {
              if (!isCurrent()) return;
              if (this.#isWanted) this.#player?.playVideo?.();
              this.#events?.onChange();
            },
            onStateChange: ({ data }) => {
              if (!isCurrent()) return;
              this.#state = data;
              this.#events?.onChange();
            },
            onError: ({ data }) => {
              if (isCurrent()) this.#events?.onProblem(PROBLEMS[data] ?? `YouTube reported problem ${data}.`);
            },
          },
        });
      })
      .catch((error: Error) => this.#events?.onProblem(error.message));
  }

  /** Pauses while nobody can see the player, and goes on as soon as someone can. */
  #rest(): void {
    const isUnseen = document.hidden || this.#inView < 0.5;
    if (isUnseen && this.playing) {
      this.pause();
      this.#isResting = true;
    } else if (!isUnseen && this.#isResting) {
      this.play();
    }
  }

  #stopSharing(): void {
    this.#track = null;
    this.#last?.frame.close();
    this.#last = null;
    this.#events?.onChange();
  }

  async #read(track: MediaStreamVideoTrack): Promise<void> {
    // One frame of room: when the page is busy, old frames are dropped and never pile up.
    const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable.getReader();
    this.#reader = reader;
    for (;;) {
      const { value: frame, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
      if (done || !frame) return;
      if (this.#track !== track || this.#reader !== reader) {
        frame.close();
        return;
      }
      const isSteady = this.playing && this.fullyVisible && performance.now() - this.#jumpedAt >= JUMPING;
      const time = Math.max(0, this.time - ON_THE_WAY);
      try {
        if (isSteady) this.#events?.onFrame(() => ({ frame: frame.clone(), time }), time);
      } catch (error) {
        // One picture that cannot be used must not be the last one that anyone looks at.
        console.warn("A picture was skipped.", error);
      }
      this.#last?.frame.close();
      this.#last = { frame, time };
    }
  }
}
