/** Finds whatever the viewer types, with OWLv2. A few pictures a second on a good graphics card. */
import { Tokenizer } from "@huggingface/tokenizers";
import { download } from "./download";
import { countGraphicsMemory } from "./graphics-memory";
import { WORDS } from "./models";
import { buildSession, graphicsDevice, loadOrt, type Ort } from "./ort";
import { forgive, openPort, reasonOf, watchForLoss } from "./port";
import { GraphicsPreparer } from "./prepare-graphics";
import type { FromWords, ToWords } from "./protocol";
import { readWords, type WordBox } from "./read-words";

/** The model reads this many text pieces per search. */
const LENGTH = 16;

const port = openPort<ToWords, FromWords>((error) => ({ type: "failed", message: reasonOf(error) }));
const mayFail = forgive(() => port.send({ type: "skipped" }));
const graphicsMemory = countGraphicsMemory();

interface Texts {
  ids: Ort.Tensor;
  mask: Ort.Tensor;
  count: number;
}

let ort: typeof Ort;
let tokenizer: Tokenizer;
let search: ((frame: VideoFrame, texts: Texts) => Promise<WordBox[]>) | null = null;
let texts: Texts | null = null;

port.listen(async (message) => {
  switch (message.type) {
    case "start":
      await start();
      return;
    case "words":
      texts = message.words.length > 0 ? encode(message.words) : null;
      return;
    case "frame": {
      const { frame, ticket } = message;
      await mayFail(async () => {
        const started = performance.now();
        const found = search && texts ? await search(frame, texts).finally(() => frame.close()) : [];
        frame.close();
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

const readJson = async (url: string) => (await fetch(url, { signal: AbortSignal.timeout(30_000) })).json();

async function start(): Promise<void> {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter?.features.has("shader-f16")) throw new Error("Typed words need a newer graphics card.");
  const [runtime, model, words, settings] = await Promise.all([
    loadOrt("graphics"),
    download(WORDS.model, (share) => port.send({ type: "loading", share })),
    readJson(WORDS.tokenizer),
    readJson(WORDS.tokenizerConfig),
  ]);
  port.send({ type: "preparing" });
  ort = runtime;
  tokenizer = new Tokenizer(words, settings);
  const session = await buildSession(ort, model, "graphics");
  const device = await graphicsDevice(ort);
  watchForLoss(device, (message) => port.send({ type: "failed", message }));

  const picture = session.inputMetadata.find(({ name }) => name === "pixel_values");
  const half = picture?.isTensor === true && picture.type === "float16";
  const { size, mean, spread } = WORDS;
  const preparer = await GraphicsPreparer.create(device, { size, mean, spread, keepShape: true, half }, false);
  const pixels = ort.Tensor.fromGpuBuffer(preparer.tensor, {
    dataType: half ? "float16" : "float32",
    dims: [1, 3, size, size],
  });

  search = async (frame, { ids, mask, count }) => {
    const { displayWidth: width, displayHeight: height } = frame;
    preparer.prepare(frame);
    frame.close();
    // Only these two: the model also offers large tables that nobody reads.
    const output = await session.run({ input_ids: ids, attention_mask: mask, pixel_values: pixels }, [
      "logits",
      "pred_boxes",
    ]);
    const [scores, places] = [output["logits"]!, output["pred_boxes"]!];
    return readWords(toFloats(scores), toFloats(places), count, width / height);
  };

  // The first run compiles shaders. Better now than in the middle of the video.
  const blank = new OffscreenCanvas(64, 36);
  blank.getContext("2d")!.fillRect(0, 0, 64, 36);
  await search(new VideoFrame(blank, { timestamp: 0 }), encode(["a cat"]));
  port.send({ type: "ready" });
}

/** The model was trained on captions such as "a photo of a red helmet". */
function encode(words: string[]): Texts {
  const ids = new BigInt64Array(words.length * LENGTH);
  const mask = new BigInt64Array(words.length * LENGTH);
  words.forEach((word, row) => {
    const pieces = tokenizer.encode(`a photo of a ${word.toLowerCase()}`).ids.slice(0, LENGTH);
    // The last piece must stay the end mark, also when the text was cut.
    if (pieces.length === LENGTH) pieces[LENGTH - 1] = tokenizer.encode("").ids.at(-1)!;
    pieces.forEach((piece, i) => {
      ids[row * LENGTH + i] = BigInt(piece);
      mask[row * LENGTH + i] = 1n;
    });
  });
  const dims = [words.length, LENGTH];
  return { ids: new ort.Tensor("int64", ids, dims), mask: new ort.Tensor("int64", mask, dims), count: words.length };
}

function toFloats(tensor: Ort.Tensor): Float32Array {
  if (tensor.data instanceof Float32Array) return tensor.data;
  if (tensor.data instanceof Uint16Array) throw new Error("This browser is too old for typed words.");
  return Float32Array.from(tensor.data as unknown as ArrayLike<number>);
}
