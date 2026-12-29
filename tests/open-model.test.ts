import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelName } from "../src/lib/engine/open-model";
import { answerThrough, openPort, reasonOf, watchForLoss } from "../src/lib/engine/port";

class FakeWorker extends EventTarget {
  constructor(
    readonly file: URL,
    readonly options: WorkerOptions,
  ) {
    super();
  }
}

/** A frame that keeps what the page hands over to it. */
class FakeFrame extends EventTarget {
  hidden = false;
  src = "";
  isOnPage = false;
  contentDocument: object | null = {};
  origin = "";
  line: MessagePort | undefined;
  contentWindow = {
    postMessage: (_: unknown, origin: string, [line]: MessagePort[]) => Object.assign(this, { origin, line }),
  };
  remove() {
    this.isOnPage = false;
  }
}

describe("starting a model", () => {
  let frames: FakeFrame[];

  beforeEach(() => {
    frames = [];
    vi.stubGlobal("Worker", FakeWorker);
    vi.stubGlobal("location", { origin: "https://example.test" });
    vi.stubGlobal("document", {
      createElement: () => new FakeFrame(),
      body: { append: (frame: FakeFrame) => frames.push(Object.assign(frame, { isOnPage: true })) },
    });
    vi.stubGlobal(
      "ErrorEvent",
      class extends Event {
        readonly message: string;
        constructor(type: string, { message }: { message: string }) {
          super(type);
          this.message = message;
        }
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  /** The code looks at the browser only once, when it is loaded. */
  async function inBrowser(browser: "Chrome" | "Firefox") {
    vi.resetModules();
    vi.stubGlobal("navigator", browser === "Chrome" ? { userAgentData: {} } : {});
    return (await import("../src/lib/engine/open-model")).openModel;
  }

  it("uses a worker for every model in Firefox and Safari", async () => {
    const openModel = await inBrowser("Firefox");
    for (const name of ["detector", "words", "marker"] satisfies ModelName[]) {
      const { file, options } = openModel(name) as unknown as FakeWorker;
      expect(file.pathname).toMatch(new RegExp(`/${name}\\.worker\\.ts$`));
      expect(options).toEqual({ type: "module", name });
    }
    expect(frames).toEqual([]);
  });

  it("uses a worker in Chrome only when the graphics card stays out of it", async () => {
    const openModel = await inBrowser("Chrome");
    expect(openModel("detector", false)).toBeInstanceOf(FakeWorker);
    expect(frames).toEqual([]);
  });

  it("runs a model in a hidden frame in Chrome, and talks to it like to a worker", async () => {
    const model = (await inBrowser("Chrome"))("words");
    const [frame] = frames as [FakeFrame];
    expect(frame).toMatchObject({ hidden: true, src: "/model.html?words", isOnPage: true });
    frame.dispatchEvent(new Event("load"));
    expect(frame.origin).toBe("https://example.test");

    const line = frame.line!;
    const told = new Promise((resolve) => (line.onmessage = ({ data }) => resolve(data)));
    model.postMessage({ type: "start" }, []);
    expect(await told).toEqual({ type: "start" });

    const heard = new Promise((resolve) => {
      model.addEventListener("message", (event) => resolve((event as MessageEvent).data));
    });
    line.postMessage({ type: "ready" });
    expect(await heard).toEqual({ type: "ready" });

    model.terminate();
    expect(frame.isOnPage).toBe(false);
  });

  it("says so when the frame could not be loaded", async () => {
    const model = (await inBrowser("Chrome"))("marker");
    const problem = new Promise((resolve) => {
      model.addEventListener("error", (event) => resolve((event as ErrorEvent).message));
    });
    const [frame] = frames as [FakeFrame];
    frame.contentDocument = null;
    frame.dispatchEvent(new Event("load"));
    expect(await problem).toMatch(/could not be loaded/);
    expect(frame.line).toBeUndefined();
    model.terminate();
  });
});

describe("the model's side of the line", () => {
  it("handles one message after the other, and answers when one goes wrong", async () => {
    const { port1: page, port2: model } = new MessageChannel();
    answerThrough(model);
    const port = openPort<number, string>((error) => `failed: ${reasonOf(error)}`);
    port.listen(async (milliseconds) => {
      if (milliseconds < 0) throw new Error("no such time");
      await new Promise((resolve) => setTimeout(resolve, milliseconds));
      port.send(`waited ${milliseconds}`);
    });

    const heard: string[] = [];
    const all = new Promise<void>((resolve) => {
      page.onmessage = ({ data }) => {
        if (heard.push(data as string) === 3) resolve();
      };
    });
    for (const milliseconds of [20, -1, 0]) page.postMessage(milliseconds);
    await all;
    expect(heard).toEqual(["waited 20", "failed: no such time", "waited 0"]);
    page.close();
  });

  it("gives short reasons", () => {
    expect(reasonOf("no memory")).toBe("no memory");
    expect(reasonOf(new Error("x".repeat(300)))).toBe(`${"x".repeat(240)}…`);
  });

  it("tells when the graphics card is lost, but not when it was let go", async () => {
    const device = (reason: string, message: string) =>
      ({ lost: Promise.resolve({ reason, message }) }) as unknown as GPUDevice;
    const tell = vi.fn();
    watchForLoss(device("destroyed", "The page let it go."), tell);
    watchForLoss(device("unknown", "The driver was reset."), tell);
    watchForLoss(device("unknown", ""), tell);
    await vi.waitFor(() => expect(tell).toHaveBeenCalledTimes(2));
    expect(tell.mock.calls).toEqual([["The driver was reset."], ["The graphics card stopped answering."]]);
  });
});
