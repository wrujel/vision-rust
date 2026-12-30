import type { Page, Route } from "@playwright/test";

/** What the stand-in says about its speed when it starts, in milliseconds a picture. */
interface Speeds {
  graphics: number;
  processor: number;
  card?: string;
  /** After so many pictures it falls silent. */
  most?: number;
  /** Loads for as long as `tellStart` says. */
  waits?: boolean;
  /** So many milliseconds pass until the one on the graphics card is ready. */
  takes?: number;
}

/**
 * Takes the place of the detector. In every picture it "sees" one car that drives from left to
 * right and back in 4 seconds, and a dog that sits still.
 */
const detector = ({ graphics, processor, card = "stand-in", most = 1e9, waits = false, takes = 0 }: Speeds) => `
  const NAMES = 91, GUESSES = 4;
  const started = performance.now();
  let delay = 0, pictures = 0;
  new BroadcastChannel("delay").onmessage = ({ data }) => (delay = data);
  onmessage = ({ data }) => {
    if (data.type === "start") {
      const [card, milliseconds] = data.backend === "graphics" ? ["${card}", ${graphics}] : ["", ${processor}];
      const ready = { type: "ready", backend: data.backend, card, milliseconds };
      postMessage({ type: "loading", share: ${waits ? 0 : 1}, bytes: 25e6 });
      if (${waits}) new BroadcastChannel("start").onmessage = ({ data: news }) => postMessage(news.type === "ready" ? ready : news);
      else if (${takes} && data.backend === "graphics") setTimeout(() => postMessage(ready), ${takes});
      else postMessage(ready);
      return;
    }
    data.frame.close();
    if (++pictures > ${most}) return;
    const time = (performance.now() - started) / 1000;
    const scores = new Float32Array(NAMES * GUESSES).fill(-6);
    const boxes = new Float32Array(GUESSES * 4).fill(0.5);
    const swing = Math.abs(((time / 2) % 2) - 1);
    scores[3] = 3;
    boxes.set([0.15 + 0.7 * swing, 0.6, 0.12, 0.12], 0);
    scores[NAMES + 18] = 3;
    boxes.set([0.8, 0.85, 0.08, 0.1], 4);
    const grid = new Float32Array(16 * 12 * 3).fill(0.4);
    const answer = () => postMessage(
      { type: "answer", ticket: data.ticket, scores, boxes, names: NAMES, grid, milliseconds: 5 + delay, graphics: 9e7 },
      [scores.buffer, boxes.buffer, grid.buffer],
    );
    if (delay > 0) setTimeout(answer, delay);
    else answer();
  };`;

/** YouTube's player interface, reduced to what the page uses. Playing is only a clock. */
const playerLibrary = (duration: number) => `
  window.YT = { loaded: 1, Player: class {
    constructor(frame, { events }) {
      this.frame = frame; this.events = events; this.at = 0; this.since = null;
      setTimeout(() => events.onReady(), 50);
    }
    tell(data) { this.events.onStateChange({ data }); }
    playVideo() { if (this.since === null) { this.since = performance.now(); this.tell(1); } }
    pauseVideo() { if (this.since !== null) { this.at = this.getCurrentTime(); this.since = null; this.tell(2); } }
    seekTo(time) { this.at = time; if (this.since !== null) this.since = performance.now(); }
    getCurrentTime() { return this.at + (this.since === null ? 0 : (performance.now() - this.since) / 1000); }
    getDuration() { return ${duration}; }
    getPlayerState() { return this.since === null ? 2 : 1; }
    getVideoData() { return { title: "Stand-in video" }; }
    destroy() { this.frame.remove(); }
  } };
  window.onYouTubeIframeAPIReady?.();`;

const PLAYER_PAGE = `<!doctype html><body style="margin:0;background:#246">
  <div style="position:absolute;width:80px;height:80px;background:#fc3;animation:go 2s linear infinite alternate"></div>
  <style>@keyframes go { to { transform: translate(300px, 120px) } }</style>`;

/** The code is written for a worker. A frame gets its line from the page, so it needs a little around it. */
const inFrame = (code: string) => `<!doctype html><script>
  addEventListener("message", ({ ports: [line] }) => {
    const postMessage = (message, handOver) => line.postMessage(message, handOver);
    let onmessage;
    ${code}
    line.onmessage = (event) => onmessage?.(event);
  });
</script>`;

/** Puts code in the place of the detector, wherever it runs. Asked at every start; null leaves things as they are. */
export async function replaceDetector(page: Page, pick: () => string | null): Promise<void> {
  const answer = (contentType: string, wrap: (code: string) => string) => (route: Route) => {
    const code = pick();
    // Page and frame must be isolated alike, or the browser keeps them apart.
    const headers = { "Document-Isolation-Policy": "isolate-and-credentialless" };
    return code === null ? route.fallback() : route.fulfill({ contentType, headers, body: wrap(code) });
  };
  await page.route(
    /detector\.worker.*\.js/,
    answer("text/javascript", (code) => code),
  );
  await page.route(/model\.html\?detector/, answer("text/html", inFrame));
}

/** Every detector that starts from now on is as quick as this. The answer counts how many did. */
export async function useDetector(page: Page, speeds: Speeds, ...later: Speeds[]): Promise<{ starts: number }> {
  const all = [speeds, ...later];
  const count = { starts: 0 };
  await replaceDetector(page, () => detector(all[Math.min(count.starts++, all.length - 1)]!));
  return count;
}

/** Tells a detector that `waits` how its start goes on. It ends with `ready`. */
export function tellStart(
  page: Page,
  news: { type: "loading"; share: number; bytes: number } | { type: "preparing" } | { type: "ready" },
): Promise<void> {
  return page.evaluate((message) => new BroadcastChannel("start").postMessage(message), news);
}

/** Holds the detector up for so many milliseconds a picture, as another program would on the same graphics card. */
export function holdUp(page: Page, milliseconds: number): Promise<void> {
  return page.evaluate((delay) => new BroadcastChannel("delay").postMessage(delay), milliseconds);
}

/** `duration` is the length of every YouTube video in seconds. */
export async function useStandIns(page: Page, duration = 60): Promise<void> {
  await useDetector(page, { graphics: 5, processor: 5 });
  await page.route("https://www.youtube.com/iframe_api", (route) =>
    route.fulfill({ contentType: "text/javascript", body: playerLibrary(duration) }),
  );
  await page.route("https://www.youtube.com/embed/**", (route) =>
    route.fulfill({ contentType: "text/html", body: PLAYER_PAGE }),
  );
}

/** Notes the names on every painting over the video. Call it before the page is opened. */
export async function notePaintings(page: Page): Promise<{ since: () => Promise<string[][]> }> {
  await page.addInitScript(() => {
    const paintings: string[][] = [];
    const { clearRect, fillText } = CanvasRenderingContext2D.prototype;
    const isOnVideo = ({ canvas }: CanvasRenderingContext2D) => canvas.closest(".stage") !== null;
    CanvasRenderingContext2D.prototype.clearRect = function (...area) {
      if (isOnVideo(this)) paintings.push([]);
      return clearRect.apply(this, area);
    };
    CanvasRenderingContext2D.prototype.fillText = function (...text) {
      if (isOnVideo(this)) paintings.at(-1)?.push(text[0]);
      return fillText.apply(this, text);
    };
    Object.assign(window, { paintings });
  });
  // Hands out everything since the last time.
  return { since: () => page.evaluate(() => (window as unknown as { paintings: string[][] }).paintings.splice(0)) };
}

/** How many of a canvas's pixels were drawn on. */
export function countDrawn(page: Page, selector: string): Promise<number> {
  return page.locator(selector).evaluate((node) => {
    const canvas = node as HTMLCanvasElement;
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
    let drawn = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) drawn++;
    return drawn;
  });
}
