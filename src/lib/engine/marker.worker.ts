/**
 * Follows things the viewer drew a box around, with EdgeTAM from Google's MediaPipe.
 *
 * A tracker goes from frame to frame, so a scene cut or a long occlusion ends it. Then the
 * detector's boxes are compared with how the thing looked before, and following starts again on
 * the one that is clearly the same.
 */
import { FilesetResolver, MaskTracker, type RectF } from "@mediapipe/tasks-vision";
import { overlap } from "./boxes";
import { download } from "./download";
import { countGraphicsMemory } from "./graphics-memory";
import { LookReader, Memory, pickAlike, Streak } from "./looks";
import { LOOKS, MARKER } from "./models";
import { buildSession, loadOrt } from "./ort";
import { forgive, openPort, reasonOf } from "./port";
import type { Box, FromMarker, Guess, ToMarker } from "./protocol";

interface Mark {
  memory: Memory;
  /** What kind of thing it is, or 0. Only the same kind can be the thing again. */
  kind: number;
  isFollowed: boolean;
  /** When its look was last noted. */
  notedAt: number;
  matches: Streak;
}

type Found = Box & { id: number; score: number };

/** Milliseconds between two looks at a followed thing. */
const LOOK_EVERY = 500;
/** Looking for lost things takes longer than following, so it leaves pauses. */
const SEARCH_EVERY = 150;
/** Comparing more candidates than this would take longer than it is worth. */
const MOST_CANDIDATES = 8;
/** Smaller cut-outs, in pixels, hold too little to tell things apart. */
const LEAST_PIXELS = { w: 40, h: 32 };

const port = openPort<ToMarker, FromMarker>((error) => ({ type: "failed", message: reasonOf(error) }));
const mayFail = forgive(() => port.send({ type: "skipped" }));
const graphicsMemory = countGraphicsMemory();
const marks = new Map<number, Mark>();

let tracker: MaskTracker;
let reader: LookReader;
/** The tracker wants a clock that only goes forward, whatever the viewer does with the video. */
let clock = 0;
let searchedAt = 0;

port.listen(async (message) => {
  switch (message.type) {
    case "start":
      await start();
      return;
    case "mark":
      await withPicture(message.frame, (picture) => mark(message.id, picture, message.box));
      port.send({ type: "marked", id: message.id });
      return;
    case "drop":
      if (marks.get(message.id)?.isFollowed) tracker.removeObject(message.id);
      marks.delete(message.id);
      return;
    case "lost":
      for (const [id, entry] of marks) letGo(id, entry);
      return;
    case "frame": {
      const { frame, ticket, candidates } = message;
      await mayFail(async () => {
        const started = performance.now();
        const found = await withPicture(frame, (picture) => follow(picture, candidates));
        port.send({
          type: "answer",
          ticket,
          found,
          milliseconds: performance.now() - started,
          graphics: graphicsMemory(),
        });
      });
    }
  }
});

async function start(): Promise<void> {
  // Two downloads, one bar.
  const total = MARKER.bytes + LOOKS.model.bytes;
  const shares = [0, 0];
  const report = (index: number, bytes: number) => (share: number) => {
    shares[index] = (share * bytes) / total;
    port.send({ type: "loading", share: shares[0]! + shares[1]! });
  };
  const [trackerFile, looksFile, ort] = await Promise.all([
    download(MARKER, report(0, MARKER.bytes)),
    download(LOOKS.model, report(1, LOOKS.model.bytes)),
    loadOrt("graphics"),
  ]);
  port.send({ type: "preparing" });
  reader = new LookReader(ort, await buildSession(ort, looksFile, "graphics"));
  const folder = new URL(`${import.meta.env.BASE_URL}runtime`, self.location.origin).href;
  // A worker can only load the runtime as a module, a frame only as a plain script.
  const isWorker = "WorkerGlobalScope" in self;
  tracker = await MaskTracker.createFromOptions(await FilesetResolver.forMaskTracker(folder, isWorker), {
    baseOptions: { modelAssetBuffer: trackerFile, delegate: "GPU" },
    maskType: "NONE",
  });
  await warmUp();
  port.send({ type: "ready" });
}

/** The first run of each model builds its programs for the graphics card. That takes seconds. */
async function warmUp(): Promise<void> {
  const blank = new OffscreenCanvas(64, 64);
  blank.getContext("2d")!.fillRect(0, 0, 32, 32);
  const picture = await createImageBitmap(blank);
  const box = { x: 0, y: 0, w: 0.5, h: 0.5 };
  await reader.read(picture, [box]);
  const nobody = 1;
  tracker.addObject(nobody, { box: toEdges(box) });
  // The second picture runs the part that remembers the first.
  for (let i = 0; i < 2; i++) await tracker.trackForVideo(picture, tick());
  tracker.removeObject(nobody);
  picture.close();
}

async function withPicture<T>(frame: VideoFrame, use: (picture: ImageBitmap) => Promise<T>): Promise<T> {
  const picture = await createImageBitmap(frame).finally(() => frame.close());
  return use(picture).finally(() => picture.close());
}

async function mark(id: number, picture: ImageBitmap, box: Guess): Promise<void> {
  const [look] = await reader.read(picture, [box]);
  const now = performance.now();
  marks.set(id, {
    memory: new Memory(look!),
    kind: box.kind,
    isFollowed: true,
    notedAt: now,
    matches: new Streak(),
  });
  tracker.addObject(id, { box: toEdges(box) });
  await tracker.trackForVideo(picture, tick());
}

async function follow(picture: ImageBitmap, candidates: Guess[]): Promise<Found[]> {
  const found: Found[] = [];
  if ([...marks.values()].some((entry) => entry.isFollowed)) {
    const { objects } = await tracker.trackForVideo(picture, tick());
    for (const { id, score, boundingBox } of objects) {
      const entry = marks.get(id);
      if (!entry) continue;
      const box = toBox(boundingBox);
      // The tracker says "lost" with a score below zero.
      if (score < 0 || box.w <= 0 || box.h <= 0 || !(await isStillItself(entry, picture, box))) {
        letGo(id, entry);
        continue;
      }
      found.push({ ...box, id, score: 1 / (1 + Math.exp(-score)) });
    }
  }
  await findLost(picture, candidates, found);
  return found;
}

/** Compares a followed thing with its earlier looks, now and then. */
async function isStillItself(entry: Mark, picture: ImageBitmap, box: Box): Promise<boolean> {
  if (performance.now() - entry.notedAt < LOOK_EVERY || !isLargeEnough(picture, box)) return true;
  entry.notedAt = performance.now();
  const [look] = await reader.read(picture, [box]);
  return entry.memory.notice(look!);
}

async function findLost(picture: ImageBitmap, candidates: Guess[], found: Found[]): Promise<void> {
  const now = performance.now();
  const lost = [...marks].filter(([, entry]) => !entry.isFollowed);
  if (lost.length === 0 || now - searchedAt < SEARCH_EVERY) return;
  searchedAt = now;
  const boxes = candidates
    .filter(
      (box) =>
        isLargeEnough(picture, box) &&
        // What is followed already is not the lost one.
        !found.some((other) => overlap(other, box) > 0.6) &&
        lost.some(([, entry]) => isSameKind(entry, box)),
    )
    .slice(0, MOST_CANDIDATES);
  const looks = await reader.read(picture, boxes);
  for (const [id, entry] of lost) {
    const own = boxes.map((box, index) => ({ box, look: looks[index]! })).filter(({ box }) => isSameKind(entry, box));
    const pick = pickAlike(
      entry.memory.looks,
      own.map(({ look }) => look),
      entry.kind,
    );
    const match = pick && own[pick.index]!;
    if (!entry.matches.add(match?.box ?? null, now, pick?.isSure) || !match) continue;
    Object.assign(entry, { isFollowed: true, notedAt: now, matches: new Streak() });
    tracker.addObject(id, { box: toEdges(match.box) });
    found.push({ x: match.box.x, y: match.box.y, w: match.box.w, h: match.box.h, id, score: 1 });
  }
}

const isSameKind = ({ kind }: Mark, box: Guess) => kind === 0 || box.kind === 0 || kind === box.kind;

const isLargeEnough = (picture: ImageBitmap, { w, h }: Box) =>
  w * picture.width >= LEAST_PIXELS.w && h * picture.height >= LEAST_PIXELS.h;

function letGo(id: number, entry: Mark): void {
  if (!entry.isFollowed) return;
  entry.isFollowed = false;
  tracker.removeObject(id);
}

const tick = () => (clock += 33);
const toEdges = ({ x, y, w, h }: Box): RectF => ({ left: x, top: y, right: x + w, bottom: y + h });
const toBox = ({ left, top, right, bottom }: RectF): Box => ({ x: left, y: top, w: right - left, h: bottom - top });
