/** Finds 80 kinds of everyday things in single frames with RF-DETR nano. */
import { findMistake, PHOTO } from "./check";
import { download } from "./download";
import { countGraphicsMemory } from "./graphics-memory";
import { DETECTOR, DETECTOR_SIZE } from "./models";
import { buildSession, graphicsDevice, loadOrt, type Ort } from "./ort";
import { forgive, openPort, reasonOf, watchForLoss } from "./port";
import { GraphicsPreparer } from "./prepare-graphics";
import { ProcessorPreparer } from "./prepare-processor";
import type { Backend, FromDetector, ToDetector } from "./protocol";
import { Sparing } from "./sparing";

interface Answer {
  scores: Float32Array<ArrayBuffer>;
  boxes: Float32Array<ArrayBuffer>;
  names: number;
}

/** What has to be done for one frame: first shrink it, which also gives its colours, and then look. */
interface Looker {
  /** Closes the frame as soon as it is no longer needed. */
  prepare(frame: VideoFrame): Promise<Float32Array<ArrayBuffer>>;
  look(): Promise<Answer>;
}

const port = openPort<ToDetector, FromDetector>((error) => ({ type: "failed", message: reasonOf(error) }));
const mayFail = forgive(() => port.send({ type: "skipped" }));
const graphicsMemory = countGraphicsMemory();
const SHAPE = [1, 3, DETECTOR_SIZE, DETECTOR_SIZE];

let looker: Looker | null = null;
const sparing = new Sparing<Answer>();

port.listen(async (message) => {
  if (message.type === "start") {
    await start(message.backend, message.exact);
    return;
  }
  const { frame, ticket } = message;
  if (!looker) {
    frame.close();
    return;
  }
  const { prepare, look } = looker;
  await mayFail(async () => {
    const started = performance.now();
    const grid = await prepare(frame).finally(() => frame.close());
    const answer = await sparing.answer(grid, look);
    if (!answer) {
      port.send({ type: "skipped" });
      return;
    }
    // Copies, because the same answer may be given again.
    const [scores, boxes] = [answer.scores.slice(), answer.boxes.slice()];
    const effort = { ticket, milliseconds: performance.now() - started, graphics: graphicsMemory() };
    port.send({ type: "answer", scores, boxes, names: answer.names, grid, ...effort }, [
      scores.buffer,
      boxes.buffer,
      grid.buffer,
    ]);
  });
});

async function start(backend: Backend, exact: boolean): Promise<void> {
  const file = backend === "processor" ? DETECTOR.processor : exact ? DETECTOR.exact : DETECTOR.quick;
  const [ort, photo, model] = await Promise.all([
    loadOrt(backend),
    loadPhoto(),
    download(file, (share) => port.send({ type: "loading", share, bytes: file.bytes })),
  ]);
  port.send({ type: "preparing" });
  const session = await buildSession(ort, model, backend);
  const { card, ...ready } =
    backend === "graphics" ? await onGraphicsCard(ort, session) : { ...onProcessor(ort, session), card: "" };

  // The first runs compile shaders and warm caches, so only the later ones tell the speed.
  const times: number[] = [];
  for (let run = 0; run < 6; run++) {
    const started = performance.now();
    await ready.prepare(new VideoFrame(photo, { timestamp: 0 }));
    const answer = await ready.look();
    if (run === 0) {
      const mistake = findMistake(answer.scores, answer.boxes, answer.names);
      if (mistake) throw new Error(`The model gives wrong answers on this computer: ${mistake}.`);
    }
    times.push(performance.now() - started);
  }
  photo.close();
  looker = ready;
  port.send({ type: "ready", backend, card, milliseconds: times.slice(3).toSorted((a, b) => a - b)[1]! });
}

async function loadPhoto(): Promise<ImageBitmap> {
  const response = await fetch(new URL(`${import.meta.env.BASE_URL}${PHOTO}`, self.location.origin));
  if (!response.ok) throw new Error("The test photo is missing.");
  return createImageBitmap(await response.blob());
}

async function onGraphicsCard(ort: typeof Ort, session: Ort.InferenceSession): Promise<Looker & { card: string }> {
  const device = await graphicsDevice(ort);
  watchForLoss(device, (message) => port.send({ type: "failed", message }));
  const preparer = await GraphicsPreparer.create(device, { size: DETECTOR_SIZE }, true);
  const input = ort.Tensor.fromGpuBuffer(preparer.tensor, { dataType: "float32", dims: SHAPE });
  const { vendor, architecture } = device.adapterInfo;
  return {
    card: [vendor, architecture].filter(Boolean).join(" "),
    prepare: async (frame) => {
      preparer.prepare(frame);
      frame.close();
      return preparer.readGrid();
    },
    look: async () => read(await session.run({ [session.inputNames[0]!]: input })),
  };
}

function onProcessor(ort: typeof Ort, session: Ort.InferenceSession): Looker {
  const preparer = new ProcessorPreparer(DETECTOR_SIZE);
  return {
    prepare: async (frame) => {
      preparer.prepare(frame);
      frame.close();
      return preparer.readGrid();
    },
    look: async () => {
      const input = new ort.Tensor("float32", preparer.planes, SHAPE);
      return read(await session.run({ [session.inputNames[0]!]: input }));
    },
  };
}

function read(output: Ort.InferenceSession.OnnxValueMapType): Answer {
  const { logits, pred_boxes: places } = output;
  if (!logits || !places) throw new Error("The model answers in an unknown form.");
  // Copies, because the runtime reuses its own memory for the next frame.
  return {
    scores: new Float32Array(logits.data as Float32Array),
    boxes: new Float32Array(places.data as Float32Array),
    names: logits.dims[2]!,
  };
}
