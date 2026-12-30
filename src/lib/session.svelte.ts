import coreFile from "./core/core.wasm?url";
import { Core } from "./core/core";
import {
  EMPTY_REPORT,
  Source,
  type Mark,
  type Pattern,
  type Report,
  type Rule,
  type Thing,
  type Thread,
} from "./core/types";
import {
  avoidsCard,
  chooseDetector,
  hasGraphicsCard,
  remember,
  startDetector,
  type Choice,
  type DetectorAnswer,
  type DetectorHelper,
  type Running,
} from "./engine/choose";
import type { Status } from "./engine/helper";
import { overlap } from "./engine/boxes";
import type { Box, Guess } from "./engine/protocol";
import { FIRST_WORD, VEHICLES, type OwnNames } from "./names";
import { bestGuesses } from "./guesses";
import { MarkSearch, WordSearch, type Found } from "./searches.svelte";
import { ElementSource } from "./sources/element";
import type { Take, VideoSource } from "./sources/source";
import { canShareTab, YouTubeSource } from "./sources/youtube";
import type { YouTubeLink } from "./sources/youtube-link";
import { Usage } from "./usage.svelte";

const SAMPLE = `${import.meta.env.BASE_URL}sample/crossing.webm`;
/** Seconds of path drawn behind each thing. */
const TRAIL = 1.6;
/** Milliseconds between two updates of the timeline and the lists. The picture updates every frame. */
const REPORT_RHYTHM = 200;
/**
 * A new or moved pattern looks back over everything that was watched. While a line is dragged, that
 * may take one part in so many of the time.
 */
const LOOK_BACK_SHARE = 5;
/** Milliseconds between two looks at how everything is doing. */
const PULSE = 1000;
/**
 * Without a picture or an answer for this many milliseconds, something is stuck and gets restarted. Some
 * phones need seconds for every picture. There an answer may take so many times as long as in the test.
 */
const STUCK = { picture: 4000, answer: 10_000, times: 10 };
/**
 * The detector is held up by another program when it takes so many times longer than usual, and at
 * least so many milliseconds a picture, for so many seconds.
 */
const HELD_UP = { times: 3, least: 100, seconds: 3 };
/** Nobody reads a question and answers it in fewer milliseconds. Then the browser itself said no. */
const NOBODY_ASKED = 250;
/**
 * A detector that fails more often than this in a row will not get better by trying again. A new row begins
 * once one has given answers for so many milliseconds. The time that a start takes does not count: on a
 * phone that alone can be a minute, and the page would start over forever.
 */
const RESTARTS = { most: 2, steady: 60_000 };

export type Trail = { time: number; x: number; y: number }[];

interface Sent {
  helper: DetectorHelper;
  ticket: number;
  /** The moment that the picture shows, and the one under which it was announced. */
  time: number;
  announced: number;
  aspect: number;
  visit: number;
  at: number;
}

/** Done as soon as somebody looks at the page. */
async function untilSeen(): Promise<void> {
  if (!document.hidden) return;
  await new Promise((seen) => document.addEventListener("visibilitychange", seen, { once: true }));
}

/** One visit: what plays, what was found, which patterns count. */
export class Session {
  source = $state.raw<VideoSource | null>(null);
  title = $state("");
  playing = $state(false);
  canSee = $state(false);
  /** False while part of a YouTube player is scrolled away. */
  fullyVisible = $state(true);
  duration = $state(0);
  aspect = $state(16 / 9);
  problem = $state<string | null>(null);
  /** The id of the YouTube video that is open. */
  videoId = $state<string | null>(null);
  /** Whether the browser is asking the viewer right now if the page may see its tab. */
  asking = $state(false);
  /** The browser refused to share its tab without asking the viewer. */
  isBlocked = $state(false);

  status = $state.raw<Status>({ state: "off" });
  detector = $state.raw<(Choice & { card: string }) | null>(null);
  /** Nothing plays before there is a detector that can look at it. */
  isStarting = $state(true);
  /** Whether the browser offers a graphics card, also when the detector does not run on it. */
  hasCard = $state(false);
  /** Whether the graphics card is left alone, because it could bring the whole page down. */
  avoidsCard = $state(false);
  /** Whether another program takes so much of the computer that the detector is much slower than usual. */
  isHeldUp = $state(false);
  readonly usage = new Usage();

  report = $state.raw<Report>(EMPTY_REPORT);
  patterns = $state.raw<Pattern[]>([]);
  /** The pattern whose line or area is being moved. */
  selected = $state<number | null>(null);
  /** Kinds of things to show. Empty means everything. */
  wanted = $state.raw<ReadonlySet<number>>(new Set());
  /** The box being placed around something to follow. */
  marking = $state.raw<Box | null>(null);
  /**
   * The picture that a mark is placed on. It is drawn over the video, because a paused YouTube
   * player covers its own picture with buttons.
   */
  still = $state.raw<VideoFrame | null>(null);

  /** The video stands still until a marked thing is being followed. */
  waiting = $state(false);

  readonly words = new WordSearch(
    (found, time) => this.#onFound(Source.Words, found, time),
    (...effort) => this.usage.note("words", ...effort),
  );
  readonly marks = new MarkSearch(
    (found, time) => this.#onFound(Source.Marked, found, time),
    (...effort) => this.usage.note("marker", ...effort),
  );
  /** Names the viewer added. */
  readonly ownNames: OwnNames = $derived(new Map([...this.words.words, ...this.marks.marks]));

  readonly trails = new Map<number, Trail>();
  /** How many answers came in. Tells the picture that something moved, also while paused. */
  answers = 0;
  #core: Core | null = null;
  #running: Running | null = null;
  #sent: Sent | null = null;
  /** Grows with every new video, so late answers about the old one are recognised. */
  #visit = 0;
  /** Grows with every jump and cut too. Slower models look at one picture while the next is shown. */
  #moment = 0;
  /** Where the detector sees anything at all, for finding a lost mark again. */
  #guesses: Guess[] = [];
  /** The time of the newest picture, and how to get hold of it. */
  #newest: { take: Take; time: number } = { take: () => null, time: 0 };
  #nextPattern = 1;
  #seenRevision = -1;
  #refresh: ReturnType<typeof setTimeout> | null = null;
  #sending: ReturnType<typeof setTimeout> | null = null;
  /** Milliseconds that the last look back took. */
  #lookBack = 0;
  #pulse: ReturnType<typeof setInterval> | undefined;
  /** When the last picture came in, or when one could last not be expected. */
  #lastPicture = 0;
  #lastPulse = 0;
  /** Since when the page is awake. On a locked phone it sleeps, and nobody can answer. */
  #awakeSince = 0;
  /** How many times in a row the detector has failed. */
  #failures = 0;
  /** When this detector was put to work, and for how many milliseconds it has given answers since. */
  #startedAt = 0;
  #worked = 0;
  /** For how many seconds the detector has been much slower than usual. */
  #slowSeconds = 0;
  readonly #inks = new Map<number, number>();

  /** Shows the first picture of the sample clip. It plays as soon as the detector is ready. */
  async begin(): Promise<void> {
    this.#pulse = setInterval(() => this.#check(), PULSE);
    this.openSample();
    await this.prepare();
    void this.usage.watchMemory();
  }

  /** Loads the core and the detector while the video waits. After a failure it can be called again. */
  async prepare(): Promise<void> {
    this.isStarting = true;
    this.#failures = 0;
    this.source?.pause();
    this.status = { state: "loading", share: 0 };
    try {
      if (!this.#core) {
        this.#core = await Core.load(fetch(coreFile));
        this.#sendPatterns();
      }
      await this.#startDetector(false);
      // Whoever went to another tab meanwhile should not miss the beginning.
      await untilSeen();
      this.isStarting = false;
      this.#play();
    } catch (error) {
      this.status = { state: "failed", message: error instanceof Error ? error.message : String(error) };
      this.isStarting = false;
    }
  }

  openSample(): void {
    this.#open(ElementSource.sample(SAMPLE, "Yonge and Dundas crossing, Toronto"));
    this.addPattern({ labels: [...VEHICLES], kind: "crosses", from: [0.42, 0.55], to: [0.42, 0.82] });
    this.selected = null;
  }

  openFile(file: File): void {
    this.#open(ElementSource.file(file));
  }

  async openCamera(): Promise<void> {
    try {
      this.#open(await ElementSource.camera());
    } catch {
      this.problem = "The camera could not be used. Check that the browser may use it and that no other app does.";
    }
  }

  /**
   * Opens a YouTube video. For the first one the browser asks whether the page may see its tab, so
   * this must be called from a click. Every other video plays in the same place without asking.
   */
  async openYouTube(link: YouTubeLink): Promise<void> {
    const { source } = this;
    if (source instanceof YouTubeSource) {
      this.#forget();
      source.show(link);
      this.#onChange();
      this.#play();
    } else {
      this.#open(new YouTubeSource(link));
    }
    this.videoId = link.id;
    if (canShareTab() && !this.canSee) await this.shareTab();
  }

  /** Lets the page see a YouTube player. Must be called from a click. */
  async shareTab(): Promise<void> {
    const { source } = this;
    if (!(source instanceof YouTubeSource) || this.asking) return;
    this.asking = true;
    const start = performance.now();
    try {
      await source.share();
      this.problem = null;
      this.isBlocked = false;
      this.#play();
    } catch (error) {
      // Closing the browser's question is an answer, not a problem. But someone has to be asked.
      const refused = error instanceof DOMException && error.name === "NotAllowedError";
      this.isBlocked = refused && performance.now() - start < NOBODY_ASKED;
      this.problem = refused ? null : error instanceof Error ? error.message : String(error);
    } finally {
      this.asking = false;
    }
  }

  /** The time of the picture on screen. For own videos exact to the frame. */
  get now(): number {
    if (!this.source) return 0;
    return this.source.kind === "youtube" ? this.source.time : this.#newest.time;
  }

  seek(time: number): void {
    this.source?.seek(Math.max(0, time));
  }

  /**
   * Everything to draw right now, only the wanted kinds. Where the detector and a typed word or a
   * mark mean the same thing, only the viewer's own name is shown.
   */
  look(): Thing[] {
    const things = this.#core?.peek(this.now).filter((thing) => this.isWanted(thing.label)) ?? [];
    const own = things.filter(({ label }) => label >= FIRST_WORD);
    if (own.length === 0) return things;
    return things.filter((thing) => thing.label >= FIRST_WORD || !own.some((one) => overlap(one, thing) > 0.6));
  }

  /** The paths of everything between two times, for the timeline. */
  threads(from: number, to: number): Thread[] {
    return this.#core?.threads(from, to) ?? [];
  }

  /** What happened between two times, for a timeline that is so many pixels wide. */
  happened(from: number, to: number, columns: number): Mark[] {
    return this.#core?.marks(from, to, columns) ?? [];
  }

  /** What the viewer typed or marked is wanted until they remove it, whatever else is chosen. */
  isWanted(label: number): boolean {
    if (label >= FIRST_WORD) return this.ownNames.has(label);
    return this.wanted.size === 0 || this.wanted.has(label);
  }

  /** The ink of a kind of thing: the same in the picture, the panel and the timeline. */
  inkOf(label: number): number {
    let ink = this.#inks.get(label);
    if (ink === undefined) {
      ink = this.#inks.size;
      this.#inks.set(label, ink);
    }
    return ink;
  }

  addPattern(pattern: { labels: number[] } & Rule): void {
    const id = this.#nextPattern++;
    this.patterns = [...this.patterns, { id, ...pattern }];
    this.selected = pattern.kind === "crosses" || ("area" in pattern && pattern.area.length > 0) ? id : null;
    this.#sendPatterns();
  }

  /** Called for every step while a line or a corner is dragged. The count follows as fast as it can. */
  changePattern(changed: Pattern): void {
    this.patterns = this.patterns.map((pattern) => (pattern.id === changed.id ? changed : pattern));
    this.#sending ??= setTimeout(() => this.#sendPatterns(), this.#lookBack * LOOK_BACK_SHARE);
  }

  removePattern(id: number): void {
    this.patterns = this.patterns.filter((pattern) => pattern.id !== id);
    if (this.selected === id) this.selected = null;
    this.#sendPatterns();
  }

  /** Holds the video still and offers a box to place around something. */
  startMarking(): void {
    const picture = this.source?.still();
    if (!picture) return;
    this.source?.pause();
    this.#hold(picture.frame);
    this.selected = null;
    this.marking = { x: 0.35, y: 0.3, w: 0.3, h: 0.4 };
  }

  cancelMarking(): void {
    this.marking = null;
    this.#hold(null);
  }

  /**
   * Follows what the box holds now. The first mark has to fetch its model. The video waits for it,
   * or the thing would be gone before anyone looks.
   */
  async finishMarking(): Promise<void> {
    const box = this.marking;
    const frame = this.still?.clone();
    const visit = this.#visit;
    this.marking = null;
    if (box && frame) {
      const nearest = this.#guesses.toSorted((a, b) => overlap(box, b) - overlap(box, a))[0];
      const kind = nearest && overlap(box, nearest) >= 0.5 ? nearest.kind : 0;
      this.waiting = true;
      await this.marks.add(frame, { ...box, kind });
    }
    if (visit !== this.#visit) return;
    this.waiting = false;
    this.#hold(null);
    this.#play();
  }

  /** Swaps the quick detector for the exact one or back. */
  async useExact(exact: boolean): Promise<void> {
    if (this.#running?.backend === "graphics") await this.#swap({ backend: "graphics", exact });
  }

  /** Moves from the processor to the graphics card, if that is quicker by now. */
  async tryCard(): Promise<void> {
    if (this.#running?.backend === "processor") await this.#swap({ backend: "graphics", exact: false });
  }

  /** Puts another detector in the place of this one, which works on until the new one is ready. */
  async #swap(choice: Choice): Promise<void> {
    const before = this.#running;
    if (!before || (before.backend === choice.backend && before.exact === choice.exact)) return;
    this.problem = null;
    let isInUse = false;
    try {
      const next = await startDetector(
        choice,
        // Until it is in use, a failure must not touch the detector that works.
        (status) => (isInUse ? this.#onStatus(status) : (this.status = status)),
        (answer, from) => this.#onAnswer(answer, from),
      );
      if (before.backend !== next.backend && next.milliseconds >= before.milliseconds) {
        next.helper.stop();
        throw new Error("Your graphics card is still slower than your processor. Is another program using it?");
      }
      isInUse = true;
      remember(next);
      this.#use(next);
      before.helper.stop();
    } catch (error) {
      this.problem = error instanceof Error ? error.message : String(error);
      this.status = { state: "ready" };
    }
  }

  /**
   * Forgets everything found in this video and watches it from the beginning. Watching a part
   * twice never counts twice, so this is the way to count again.
   */
  startOver(): void {
    this.#core?.reset();
    this.trails.clear();
    this.#visit += 1;
    this.#nextMoment();
    this.#updateReport();
    if (Number.isFinite(this.duration)) this.seek(0);
    this.#play();
  }

  dispose(): void {
    clearInterval(this.#pulse);
    this.usage.stop();
    this.source?.dispose();
    this.#hold(null);
    this.words.stop();
    this.marks.stop();
    this.#running?.helper.stop();
    if (this.#refresh) clearTimeout(this.#refresh);
    if (this.#sending) clearTimeout(this.#sending);
    this.#core?.free();
    // The picture may ask once more before it is gone.
    this.#core = null;
  }

  async #startDetector(exact: boolean): Promise<void> {
    this.hasCard = await hasGraphicsCard();
    const running = await chooseDetector(
      exact,
      // After two failures in a row the graphics card is left out. The processor may still do it.
      this.hasCard && this.#failures < 2,
      (status) => this.#onStatus(status),
      (answer, from) => this.#onAnswer(answer, from),
    );
    this.avoidsCard = avoidsCard();
    this.#use(running);
  }

  #use(running: Running): void {
    this.#running = running;
    this.#startedAt = performance.now();
    this.#worked = 0;
    this.detector = { backend: running.backend, exact: running.exact, card: running.card };
    this.status = { state: "ready" };
  }

  #onStatus(status: Status): void {
    // Before the first detector runs, `chooseDetector` tries the next one by itself.
    if (status.state !== "failed" || !this.#running) {
      if (status.state !== "failed") this.status = status;
      return;
    }
    const { exact, helper } = this.#running;
    this.#running = null;
    helper.stop();
    this.#failures = this.#worked > RESTARTS.steady ? 1 : this.#failures + 1;
    if (this.#failures > RESTARTS.most) {
      this.status = status;
      return;
    }
    this.status = { state: "preparing" };
    // A phone closes pages in the background first of all when they take much memory.
    untilSeen()
      .then(() => this.#startDetector(exact))
      .catch((error: Error) => (this.status = { state: "failed", message: error.message }));
  }

  #open(source: VideoSource): void {
    this.source?.dispose();
    this.source = source;
    this.videoId = null;
    this.#forget();
    source.start({
      onFrame: (take, time) => this.#onFrame(take, time),
      onChange: () => this.#onChange(),
      onProblem: (message) => (this.problem = message),
    });
    this.#onChange();
    this.#play();
  }

  /** Starts the video, unless it waits for the detector or for the viewer's permission. */
  #play(): void {
    if (!this.isStarting && this.canSee) this.source?.play();
  }

  /** Forgets everything about the last video, to begin with another one. */
  #forget(): void {
    this.#visit += 1;
    this.#nextMoment();
    this.words.clear();
    this.marks.clear();
    this.marking = null;
    this.#hold(null);
    this.waiting = false;
    this.#guesses = [];
    this.#newest = { take: () => null, time: 0 };
    this.#inks.clear();
    this.trails.clear();
    this.patterns = [];
    this.selected = null;
    this.problem = null;
    this.#core?.reset();
    this.#sendPatterns();
  }

  /** Keeps the picture that a mark is placed on, or lets go of it. */
  #hold(picture: VideoFrame | null): void {
    this.still?.close();
    this.still = picture;
  }

  #onChange(): void {
    const { source } = this;
    if (!source) return;
    this.title = source.title;
    this.playing = source.playing;
    this.canSee = source.canSee;
    this.duration = source.duration;
    this.fullyVisible = source instanceof YouTubeSource ? source.fullyVisible : true;
    if (source instanceof ElementSource && source.element.videoWidth > 0) {
      this.aspect = source.element.videoWidth / source.element.videoHeight;
    }
  }

  #onFrame(take: Take, time: number): void {
    this.#newest = { take, time };
    this.#lastPicture = performance.now();
    this.#detect();
    this.words.offer(take, this.#moment);
    this.marks.offer(take, this.#moment, this.#guesses);
  }

  /** Hands the newest picture to the detector, when that has time for it. */
  #detect(): void {
    const helper = this.#running?.helper;
    if (!helper?.wantsFrame || !this.#core) return;
    const { take, time: announced } = this.#newest;
    const picture = take();
    if (!picture) return;
    const { frame, time } = picture;
    const aspect = frame.displayWidth / frame.displayHeight;
    if (Math.abs(aspect - this.aspect) > 0.01) this.aspect = aspect;
    const ticket = helper.look((number) => ({ message: { type: "frame", frame, ticket: number }, handOver: [frame] }));
    this.#sent = { helper, ticket, time, announced, aspect, visit: this.#visit, at: performance.now() };
  }

  #onAnswer(answer: DetectorAnswer, from: DetectorHelper): void {
    const [core, sent] = [this.#core, this.#sent];
    if (!core || !sent || sent.helper !== from || sent.ticket !== answer.ticket || sent.visit !== this.#visit) return;
    const now = performance.now();
    this.#worked = now - this.#startedAt;
    this.usage.note("detector", now - sent.at, answer.milliseconds, answer.graphics);
    this.usage.time(() => this.#take(answer, sent, core));
    this.#catchUp(sent.announced);
  }

  /** Hands an answer to the core and shows what follows from it. */
  #take(answer: DetectorAnswer, sent: Sent, core: Core): void {
    const { jumped, cut } = core.arrive(answer.grid, sent.time, sent.aspect);
    if (jumped || cut) {
      this.trails.clear();
      this.#nextMoment();
      this.marks.lose();
    }
    this.#guesses = bestGuesses(answer.scores, answer.boxes, answer.names);
    core.seeDetr(answer.scores, answer.boxes, answer.names, sent.time);
    this.#extendTrails(core.show(sent.time), sent.time);
    this.answers += 1;
    if (core.revision !== this.#seenRevision) {
      this.#refresh ??= setTimeout(() => this.usage.time(() => this.#updateReport()), REPORT_RHYTHM);
    }
  }

  /** Looks once a second how everything is doing, and starts again what got stuck. */
  #check(): void {
    if (this.words.status.state === "off") this.usage.drop("words");
    if (this.marks.status.state === "off") this.usage.drop("marker");
    this.usage.refresh();
    this.#compareWithUsual();

    const now = performance.now();
    // Asleep, the page gets no pulse either, so the next one comes late.
    if (now - this.#lastPulse > 2 * PULSE) this.#awakeSince = now;
    this.#lastPulse = now;
    if (this.#running) {
      const { helper, milliseconds } = this.#running;
      const waited = Math.min(helper.waiting, now - this.#awakeSince);
      if (waited > Math.max(STUCK.answer, STUCK.times * milliseconds)) {
        helper.giveUp("The detector does not answer any more.");
      }
    }
    const { source } = this;
    if (!(source instanceof YouTubeSource) || !source.playing || !source.canSee || !source.fullyVisible) {
      this.#lastPicture = now;
    } else if (now - this.#lastPicture > STUCK.picture) {
      this.#lastPicture = now;
      void source.wake();
    }
  }

  /** The page's own searches slow the detector too, so while one of them works nobody else is blamed. */
  #compareWithUsual(): void {
    const { detector, words, marker } = this.usage.uses;
    const isStarting = [this.status, this.words.status, this.marks.status].some(
      ({ state }) => state === "loading" || state === "preparing",
    );
    const isAlone = !isStarting && words.pace.rate === 0 && marker.pace.rate === 0;
    const most = Math.max(HELD_UP.least, HELD_UP.times * (this.#running?.usual ?? Infinity));
    this.#slowSeconds = isAlone && detector.pace.delay > most ? this.#slowSeconds + 1 : 0;
    this.isHeldUp = this.#slowSeconds >= HELD_UP.seconds;
  }

  /**
   * Looks at the newest picture when it came while the detector was busy. In a paused video no other
   * one follows. In a playing one, waiting for the next would lose up to half of them.
   */
  #catchUp(seen: number): void {
    if (this.#newest.time === seen) return;
    try {
      this.#detect();
    } catch {
      // It is gone already, such as right after a jump. The next one is on its way.
    }
  }

  /** Boxes from the slower searches. They join the screen with the detector's next answer. */
  #onFound(source: Source, found: Found, time: number): void {
    this.#core?.see(source, found, time);
  }

  #nextMoment(): void {
    this.#moment += 1;
    this.words.moment = this.#moment;
    this.marks.moment = this.#moment;
  }

  #extendTrails(things: Thing[], time: number): void {
    for (const { id, x, y, w, h } of things) {
      const trail = this.trails.get(id) ?? [];
      trail.push({ time, x: x + w / 2, y: y + h });
      while (trail.length > 0 && trail[0]!.time < time - TRAIL) trail.shift();
      this.trails.set(id, trail);
    }
    for (const [id, trail] of this.trails) {
      if (trail.at(-1)!.time < time - TRAIL) this.trails.delete(id);
    }
  }

  #sendPatterns(): void {
    if (this.#sending) clearTimeout(this.#sending);
    this.#sending = null;
    if (!this.#core) return;
    const start = performance.now();
    this.#core.setPatterns(this.patterns);
    this.#updateReport();
    this.#lookBack = performance.now() - start;
  }

  #updateReport(): void {
    if (this.#refresh) clearTimeout(this.#refresh);
    this.#refresh = null;
    if (!this.#core) return;
    this.#seenRevision = this.#core.revision;
    this.report = this.#core.report();
  }
}
