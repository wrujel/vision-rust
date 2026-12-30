import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { download, isKept } from "../src/lib/engine/download";
import { amountOf, DETECTOR, megabytes } from "../src/lib/engine/models";

const file = { url: "https://example.test/model.onnx", bytes: 10 };
const whole = Uint8Array.from({ length: 10 }, (_, i) => i);

/** A response that delivers some bytes and then ends, or falls silent until it is given up. */
function answer(status: number, bytes: Uint8Array, signal: AbortSignal | null | undefined, ending: "ends" | "stalls") {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      if (bytes.length > 0) controller.enqueue(bytes);
      if (ending === "ends") controller.close();
      else signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
    },
  });
  return new Response(body, { status });
}

describe("fetching a model", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** Answers one request after the other, and notes from where each one asked. */
  function serve(...answers: ((init: RequestInit) => Response | Promise<Response>)[]) {
    const ranges: (string | null)[] = [];
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
      ranges.push(new Headers(init.headers).get("Range"));
      return answers[Math.min(ranges.length, answers.length) - 1]!(init);
    });
    return ranges;
  }

  it("reads the file and tells how much has arrived", async () => {
    serve(({ signal }) => answer(200, whole, signal, "ends"));
    const shares: number[] = [];
    expect(await download(file, (share) => shares.push(share))).toEqual(whole);
    expect(shares).toEqual([1]);
  });

  it("reads the file on an iPhone before iOS 27, where a body cannot be looped over", async () => {
    const iterator = Object.getOwnPropertyDescriptor(ReadableStream.prototype, Symbol.asyncIterator)!;
    Reflect.deleteProperty(ReadableStream.prototype, Symbol.asyncIterator);
    try {
      const ranges = serve(({ signal }) => answer(200, whole, signal, "ends"));
      expect(await download(file, () => {})).toEqual(whole);
      expect(ranges).toHaveLength(1);
    } finally {
      Object.defineProperty(ReadableStream.prototype, Symbol.asyncIterator, iterator);
    }
  });

  it("goes on where it stopped when the line goes dead", async () => {
    const ranges = serve(
      ({ signal }) => answer(200, whole.slice(0, 4), signal, "stalls"),
      ({ signal }) => answer(206, whole.slice(4), signal, "ends"),
    );
    const result = download(file, () => {});
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await result).toEqual(whole);
    expect(ranges).toEqual([null, "bytes=4-"]);
  });

  it("starts over when the server cannot go on in the middle", async () => {
    serve(
      ({ signal }) => answer(200, whole.slice(0, 4), signal, "stalls"),
      ({ signal }) => answer(200, whole, signal, "ends"),
    );
    const result = download(file, () => {});
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await result).toEqual(whole);
  });

  it("gives up after some time without anything new, and says so", async () => {
    const ranges = serve(({ signal }) => answer(200, new Uint8Array(), signal, "stalls"));
    const result = expect(download(file, () => {})).rejects.toThrow("Check your connection");
    await vi.advanceTimersByTimeAsync(60_000);
    await result;
    expect(ranges).toHaveLength(3);
  });

  /** The browser's storage for files, with what is in it already. */
  function shelve(kept: Uint8Array<ArrayBuffer> | null, put?: () => Promise<void>) {
    const files = new Map(kept ? [[file.url, kept]] : []);
    const shelf = {
      match: async (url: string) => (files.has(url) ? new Response(files.get(url)) : undefined),
      put:
        put ??
        (async (url: string, response: Response) => void files.set(url, new Uint8Array(await response.arrayBuffer()))),
      delete: async (url: string) => files.delete(url),
    };
    vi.stubGlobal("caches", { open: async () => shelf });
    return files;
  }

  it("takes a file that the browser has kept, without asking for it again", async () => {
    shelve(whole);
    const ranges = serve();
    const shares: number[] = [];
    expect(await isKept(file)).toBe(true);
    expect(await download(file, (share) => shares.push(share))).toEqual(whole);
    expect([ranges, shares]).toEqual([[], [1]]);
  });

  it("replaces a kept file that is not complete", async () => {
    const files = shelve(whole.slice(0, 3));
    serve(({ signal }) => answer(200, whole, signal, "ends"));
    expect(await download(file, () => {})).toEqual(whole);
    expect(files.get(file.url)).toEqual(whole);
  });

  it("does without storage when it is full or not there", async () => {
    serve(({ signal }) => answer(200, whole, signal, "ends"));
    shelve(null, () => Promise.reject(new Error("The disk is full.")));
    expect(await isKept(file)).toBe(false);
    expect(await download(file, () => {})).toEqual(whole);
    vi.stubGlobal("caches", undefined);
    expect(await isKept(file)).toBe(false);
  });

  it("refuses a file that is larger than announced, and lets go of the rest", async () => {
    let isLetGo = false;
    serve(({ signal }) => {
      signal!.addEventListener("abort", () => (isLetGo = true));
      return answer(200, new Uint8Array(12), signal, "stalls");
    });
    await expect(download(file, () => {})).rejects.toThrow("larger than expected");
    expect(isLetGo).toBe(true);
  });

  it("tells sizes in round megabytes", () => {
    expect(megabytes(DETECTOR.quick.bytes)).toBe(25);
    expect(amountOf(0.5, DETECTOR.quick.bytes)).toBe("13 of 25 MB");
    expect(amountOf(1, DETECTOR.light.bytes)).toBe("5 of 5 MB");
  });

  it("does not ask again for a file that is not there", async () => {
    const ranges = serve(() => new Response(null, { status: 404 }));
    await expect(download(file, () => {})).rejects.toThrow("(404)");
    expect(ranges).toHaveLength(1);
  });
});
