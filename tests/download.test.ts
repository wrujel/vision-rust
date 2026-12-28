import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { download } from "../src/lib/engine/download";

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

  it("does not ask again for a file that is not there", async () => {
    const ranges = serve(() => new Response(null, { status: 404 }));
    await expect(download(file, () => {})).rejects.toThrow("(404)");
    expect(ranges).toHaveLength(1);
  });
});
