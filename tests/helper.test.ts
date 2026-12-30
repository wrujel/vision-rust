import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  avoidsCard,
  candidates,
  chooseDetector,
  hasGraphicsCard,
  QUICK,
  remember,
  startDetector,
  usualTime,
  type Choice,
  type Running,
} from "../src/lib/engine/choose";
import { NO_CONNECTION } from "../src/lib/engine/download";
import { Helper, type Status } from "../src/lib/engine/helper";
import { DETECTOR } from "../src/lib/engine/models";
import { Meter, RESTING } from "../src/lib/engine/meter";
import { forgive } from "../src/lib/engine/port";
import type { FromDetector, ToDetector } from "../src/lib/engine/protocol";
import { Sparing } from "../src/lib/engine/sparing";
import { usePage } from "./page";

class FakeWorker extends EventTarget {
  sent: unknown[] = [];
  isStopped = false;
  refuses = false;
  postMessage(message: unknown) {
    if (this.refuses) throw new Error("This picture cannot be handed over.");
    this.sent.push(message);
  }
  terminate() {
    this.isStopped = true;
  }
  say(data: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

function setUp() {
  const worker = new FakeWorker();
  const statuses: Status[] = [];
  const messages: unknown[] = [];
  const helper = new Helper<ToDetector, FromDetector>(worker as unknown as Worker, {
    onStatus: (status) => statuses.push(status),
    onMessage: (message) => messages.push(message),
  });
  const look = () =>
    helper.look((ticket) => ({ message: { type: "frame", frame: {} as VideoFrame, ticket }, handOver: [] }));
  return { worker, statuses, messages, helper, look };
}

describe("Helper", () => {
  it("takes one frame at a time", () => {
    const { worker, helper, look } = setUp();
    expect(helper.wantsFrame).toBe(false);
    worker.say({ type: "ready", backend: "graphics", card: "", milliseconds: 20 });
    expect(helper.wantsFrame).toBe(true);
    expect(look()).toBe(1);
    expect(helper.wantsFrame).toBe(false);
    worker.say({ type: "answer", ticket: 1 });
    expect(helper.wantsFrame).toBe(true);
    expect(look()).toBe(2);
  });

  it("reports progress and hides it from the answers", () => {
    const { worker, statuses, messages } = setUp();
    worker.say({ type: "loading", share: 0.5, bytes: 25e6 });
    worker.say({ type: "preparing" });
    expect(statuses).toEqual([{ state: "loading", share: 0.5, bytes: 25e6 }, { state: "preparing" }]);
    expect(messages).toEqual([]);
  });

  it("wants nothing more after a failure", () => {
    const { worker, helper, statuses } = setUp();
    worker.say({ type: "ready", backend: "graphics", card: "", milliseconds: 20 });
    worker.say({ type: "failed", message: "gone" });
    expect(helper.wantsFrame).toBe(false);
    expect(statuses.at(-1)).toEqual({ state: "failed", message: "gone" });
  });

  it("notices when the model crashes, with or without a reason", () => {
    const { worker, helper, statuses } = setUp();
    worker.say({ type: "ready", backend: "graphics", card: "", milliseconds: 20 });
    const crash = (message: string) => worker.dispatchEvent(Object.assign(new Event("error"), { message }));
    crash("out of memory");
    crash("");
    expect(helper.wantsFrame).toBe(false);
    expect(statuses.slice(-2)).toEqual([
      { state: "failed", message: "out of memory" },
      { state: "failed", message: "The model stopped unexpectedly." },
    ]);
  });

  it("ends the model when it is stopped", () => {
    const { worker, helper } = setUp();
    worker.say({ type: "ready", backend: "graphics", card: "", milliseconds: 20 });
    helper.stop();
    expect([worker.isStopped, helper.wantsFrame]).toEqual([true, false]);
  });
});

describe("a picture that goes wrong", () => {
  const ready = { type: "ready", backend: "graphics", card: "", milliseconds: 20 };

  it("does not keep the detector waiting when it could not be handed over", () => {
    const { worker, helper, look } = setUp();
    worker.say(ready);
    worker.refuses = true;
    expect(look).toThrow("cannot be handed over");
    expect(helper.wantsFrame).toBe(true);
    worker.refuses = false;
    look();
    expect(helper.wantsFrame).toBe(false);
  });

  it("is skipped, and the next one is welcome", () => {
    const { worker, helper, look, statuses, messages } = setUp();
    worker.say(ready);
    look();
    worker.say({ type: "skipped" });
    expect(helper.wantsFrame).toBe(true);
    expect([statuses.at(-1), messages.length]).toEqual([{ state: "ready" }, 1]);
  });

  it("only counts when one after the other fails", async () => {
    const skip = vi.fn();
    const mayFail = forgive(skip);
    const bad = () => Promise.reject(new Error("no picture"));
    const good = () => Promise.resolve();
    for (let i = 0; i < 20; i++) {
      await mayFail(bad);
      await mayFail(good);
    }
    expect(skip).toHaveBeenCalledTimes(20);
    for (let i = 0; i < 4; i++) await mayFail(bad);
    await expect(mayFail(bad)).rejects.toThrow("no picture");
  });

  it("shows when an answer is overdue", () => {
    vi.useFakeTimers();
    const { worker, helper, look, statuses } = setUp();
    worker.say(ready);
    expect(helper.waiting).toBe(0);
    look();
    vi.advanceTimersByTime(12_000);
    expect(helper.waiting).toBe(12_000);
    helper.giveUp("no answer");
    expect(statuses.at(-1)).toEqual({ state: "failed", message: "no answer" });
    vi.useRealTimers();
  });
});

describe("sparing the graphics card", () => {
  let looks = 0;
  let show: (colour: number, at: number) => Promise<number | null>;
  beforeEach(() => {
    looks = 0;
    const sparing = new Sparing<number>();
    show = (colour, at) =>
      sparing.answer(
        new Float32Array([colour, 0.5]),
        async () => ++looks,
        () => at,
      );
  });

  it("looks at about thirty of sixty pictures a second, but at every one of a video with thirty", async () => {
    for (let i = 0; i < 300; i++) await show(i, 1000 + (i * 1000) / 60);
    expect(looks / 5).toBeGreaterThan(29);
    expect(looks / 5).toBeLessThan(33);
    looks = 0;
    // They come unevenly, as on a real screen.
    for (let i = 0; i < 150; i++) await show(1000 + i, 9000 + (i * 1000) / 30 + (i % 3) * 6);
    expect(looks).toBe(150);
  });

  it("looks at every new picture, leaves out quick repeats and answers again when nothing moves", async () => {
    expect(await show(0.1, 1000)).toBe(1);
    expect(await show(0.1, 1020)).toBeNull();
    expect(await show(0.2, 1040)).toBe(2);
    expect(await show(0.2, 1100)).toBeNull();
    expect(await show(0.2, 1145)).toBe(2);
    expect(await show(0.2, 1200)).toBeNull();
    // Something that was there before the last picture is new again.
    expect(await show(0.1, 1210)).toBe(3);
    expect(looks).toBe(3);
  });

  it("goes by the browser's clock", async () => {
    const sparing = new Sparing<string>();
    const still = new Float32Array([0.3]);
    expect(await sparing.answer(still, async () => "a car")).toBe("a car");
    expect(await sparing.answer(still, async () => "never asked")).toBeNull();
  });
});

describe("Meter", () => {
  it("tells the pace of the last two seconds", () => {
    const meter = new Meter();
    expect(meter.pace(0)).toEqual(RESTING);
    // Twenty-five pictures a second, each looked at for 30 of its 40 milliseconds.
    for (let at = 40; at <= 5000; at += 40) meter.note(35, 30, at);
    const { rate, delay, busy } = meter.pace(5000);
    expect(rate).toBeCloseTo(25, 0);
    expect(delay).toBeCloseTo(35);
    expect(busy).toBeCloseTo(0.75, 1);
  });

  it("is right from the first answers on, and notices when nothing comes any more", () => {
    const meter = new Meter();
    for (let at = 1000; at <= 1400; at += 40) meter.note(40, 30, at);
    expect(meter.pace(1400).rate).toBeCloseTo(25, 0);
    expect(meter.pace(2900).rate).toBeLessThan(10);
    expect(meter.pace(3500)).toEqual(RESTING);
  });
});

describe("choosing a detector", () => {
  const stopped: string[] = [];
  const name = ({ backend, exact, light }: Choice) => `${backend}${exact ? " exact" : ""}${light ? " light" : ""}`;

  /** `speeds` gives the time per frame, or a reason why it does not start. */
  const start = (speeds: Record<string, number | string>, card: string) =>
    vi.fn(async (choice: Choice): Promise<Running> => {
      const speed = speeds[name(choice)];
      if (typeof speed !== "number") throw new Error(speed ?? "not expected");
      const helper = { stop: () => stopped.push(name(choice)) } as unknown as Running["helper"];
      const running = { ...choice, card: choice.backend === "graphics" ? card : "", milliseconds: speed };
      return { ...running, helper, usual: usualTime(running) };
    });
  const choose = (speeds: Record<string, number | string>, card = "a card") => {
    const starter = start(speeds, card);
    const result = chooseDetector(
      false,
      true,
      () => {},
      () => {},
      starter,
    );
    return { starter, result };
  };

  const started = ({ starter }: ReturnType<typeof choose>) => starter.mock.calls.map(([choice]) => name(choice));

  let page: ReturnType<typeof usePage>;
  beforeEach(() => {
    stopped.length = 0;
    page = usePage();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("stops at the first one that is quick enough", async () => {
    const { starter, result } = choose({ graphics: 24, processor: 10 });
    expect(name(await result)).toBe("graphics");
    expect(starter).toHaveBeenCalledTimes(1);
  });

  it("compares when the graphics card is slow, and remembers the winner", async () => {
    const first = await choose({ graphics: 400, processor: 150 }).result;
    expect(name(first)).toBe("processor");
    expect(stopped).toEqual(["graphics"]);
    const again = choose({ graphics: 400, processor: 90 });
    await again.result;
    expect(again.starter.mock.calls.map(([choice]) => name(choice))).toEqual(["processor"]);
  });

  it("keeps the first one when the next is even slower", async () => {
    expect(name(await choose({ graphics: 150, processor: 400 }).result)).toBe("graphics");
    expect(stopped).toEqual(["processor"]);
  });

  it("stays with a graphics card that was quick before, because it is only busy", async () => {
    await choose({ graphics: 24, processor: 150 }).result;
    const { starter, result } = choose({ graphics: 700, processor: 150 });
    expect(await result).toMatchObject({ backend: "graphics", milliseconds: 700, usual: 24 });
    expect(starter).toHaveBeenCalledTimes(1);
  });

  it("does not expect of another card what the first one could do", async () => {
    await choose({ graphics: 24, processor: 150 }).result;
    const { result } = choose({ graphics: 700, processor: 150 }, "another card");
    expect(await result).toMatchObject({ backend: "processor", usual: 150 });
  });

  it("works where nothing can be remembered", async () => {
    const refuse = () => {
      throw new Error("not allowed");
    };
    vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse });
    expect(await choose({ graphics: 24 }).result).toMatchObject({ backend: "graphics", usual: 24 });
  });

  it("goes on when a model gives wrong answers on the graphics card", async () => {
    expect(name(await choose({ graphics: "wrong answers", processor: 150 }).result)).toBe("processor");
  });

  it("says why when nothing works", async () => {
    await expect(choose({ graphics: "no", processor: "no memory" }).result).rejects.toThrow("no memory");
  });

  it("does not fetch another one over a dead line, and learns nothing from that", async () => {
    const attempt = choose({ graphics: NO_CONNECTION, processor: 150 });
    await expect(attempt.result).rejects.toThrow(NO_CONNECTION);
    expect(started(attempt)).toEqual(["graphics"]);
    expect(name(await choose({ graphics: 24, processor: 150 }).result)).toBe("graphics");
  });

  it("works without a connection when the browser has kept another one, but only for this visit", async () => {
    vi.stubGlobal("caches", {
      open: async () => ({ match: async (url: string) => (url === DETECTOR.processor.url ? {} : undefined) }),
    });
    expect(name(await choose({ graphics: NO_CONNECTION, processor: 150 }).result)).toBe("processor");
    const online = choose({ graphics: 24, processor: 150 });
    await online.result;
    expect(started(online)).toEqual(["graphics"]);
  });

  describe("on a phone", () => {
    beforeEach(() => vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)" })));

    it("takes the small model, however slow it is, and never holds two", async () => {
      for (let visit = 0; visit < 2; visit++) {
        const attempt = choose({ "processor light": 900, graphics: 60, processor: 3000 });
        expect(name(await attempt.result)).toBe("processor light");
        expect(started(attempt)).toEqual(["processor light"]);
      }
    });

    it("has the others for the case that the small model does not run", async () => {
      const attempt = choose({ "processor light": "wrong answers", graphics: "no", processor: 3000 });
      expect(name(await attempt.result)).toBe("processor");
      expect(started(attempt)).toEqual(["processor light", "graphics", "processor"]);
    });

    it("begins with the graphics card once the viewer has chosen it", async () => {
      remember(QUICK);
      const attempt = choose({ "processor light": 150, graphics: 60 });
      expect(name(await attempt.result)).toBe("graphics");
      expect(started(attempt)).toEqual(["graphics"]);
    });

    it("does not take a note from before there was a small model for the viewer's choice", async () => {
      localStorage.setItem("vision-rust:detector:2", JSON.stringify({ backend: "graphics", exact: false }));
      expect(name(await choose({ "processor light": 150, graphics: 60 }).result)).toBe("processor light");
    });

    it("comes back to the small model when the viewer asks and nothing else works", async () => {
      page.noteTrial("processor, light");
      await expect(choose({ graphics: "no", processor: "no" }).result).rejects.toThrow("no");
      expect(name(await choose({ "processor light": 150 }).result)).toBe("processor light");
    });
  });

  describe("in Safari", () => {
    const useSafari = (maxTouchPoints: number) => {
      vi.stubGlobal("navigator", { vendor: "Apple Computer, Inc.", maxTouchPoints });
      vi.stubGlobal("matchMedia", () => ({ matches: maxTouchPoints > 0 }));
    };

    it("leaves the graphics card of an iPhone alone until the viewer has tried it", async () => {
      useSafari(5);
      const visit = choose({ "processor light": "wrong answers", graphics: 60, processor: 700 });
      expect(name(await visit.result)).toBe("processor");
      expect([started(visit), avoidsCard()]).toEqual([["processor light", "processor"], true]);
      remember(QUICK);
      expect(name(await choose({ "processor light": 120, graphics: 60 }).result)).toBe("graphics");
      expect(avoidsCard()).toBe(false);
    });

    it("goes on with the older model when an iPhone closed the page over the small one", async () => {
      useSafari(5);
      page.noteTrial("processor, light");
      const attempt = choose({ "processor light": 120, graphics: 60, processor: 700 });
      expect(name(await attempt.result)).toBe("processor");
      expect(started(attempt)).toEqual(["processor"]);
    });

    it("uses the graphics card of a Mac", async () => {
      useSafari(0);
      expect(name(await choose({ graphics: 24, processor: 150 }).result)).toBe("graphics");
    });
  });

  describe("after the browser closed the page", () => {
    it("does not start the same one again, today or on a later visit", async () => {
      page.noteTrial("graphics");
      for (let visit = 0; visit < 2; visit++) {
        const attempt = choose({ graphics: 24, processor: 150 });
        expect(name(await attempt.result)).toBe("processor");
        expect(started(attempt)).toEqual(["processor"]);
        expect(avoidsCard()).toBe(true);
      }
    });

    it("starts nothing by itself when that was the last way, only when it is asked again", async () => {
      page.noteTrial("graphics");
      await choose({ processor: 150 }).result;
      page.noteTrial("processor");
      const reload = choose({ processor: 150 });
      await expect(reload.result).rejects.toThrow("closed this page");
      expect(started(reload)).toEqual([]);
      expect(name(await choose({ processor: 150 }).result)).toBe("processor");
    });

    it("comes back to the processor when the viewer asks and nothing else works", async () => {
      page.noteTrial("processor");
      await expect(choose({ graphics: "no", processor: 150 }).result).rejects.toThrow("no");
      expect(name(await choose({ graphics: "no", processor: 150 }).result)).toBe("processor");
    });
  });

  it("tries the exact model first when asked, then the quick one", () => {
    expect(candidates(true, true, {}).map(name)).toEqual(["graphics exact", "graphics", "processor"]);
    expect(candidates(false, true, {}).map(name)).toEqual(["processor"]);
  });

  it("does not count an imitated graphics card", async () => {
    const gpu = (isFallbackAdapter: boolean) =>
      ({ requestAdapter: async () => ({ info: { isFallbackAdapter } }) }) as unknown as GPU;
    expect(await hasGraphicsCard(gpu(false))).toBe(true);
    expect(await hasGraphicsCard(gpu(true))).toBe(false);
    expect(await hasGraphicsCard({ requestAdapter: async () => null } as unknown as GPU)).toBe(false);
    const refuse = async () => {
      throw new Error("The driver is broken.");
    };
    expect(await hasGraphicsCard({ requestAdapter: refuse } as unknown as GPU)).toBe(false);
  });
});

describe("starting a detector", () => {
  const choice: Choice = { backend: "processor", exact: false, light: true };
  let worker: FakeWorker;

  let page: ReturnType<typeof usePage>;

  beforeEach(() => {
    worker = new FakeWorker();
    page = usePage();
    // A constructor that returns an object hands out that one.
    vi.stubGlobal("Worker", function () {
      return worker;
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("waits until it has passed the test photo, and then hands on its answers", async () => {
    const statuses: Status[] = [];
    const onAnswer = vi.fn();
    const started = startDetector(choice, (status) => statuses.push(status), onAnswer);
    expect(worker.sent).toEqual([{ type: "start", ...choice }]);
    worker.say({ type: "preparing" });
    worker.say({ type: "ready", backend: "processor", card: "", milliseconds: 144 });
    const running = await started;
    expect(running).toMatchObject({ ...choice, card: "", milliseconds: 144, usual: 144 });
    expect(statuses).toEqual([{ state: "preparing" }, { state: "ready" }]);

    const answer = { type: "answer", ticket: 1 };
    worker.say(answer);
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith(answer, running.helper);
  });

  it("ends one that fails, and says why", async () => {
    const started = startDetector(
      choice,
      () => {},
      () => {},
    );
    worker.say({ type: "failed", message: "It found nothing in the test photo." });
    await expect(started).rejects.toThrow("found nothing");
    expect(worker.isStopped).toBe(true);
    expect(page.trial).toBeNull();
  });

  it("is noted until it has worked for a minute, in case the page does not survive it", async () => {
    vi.useFakeTimers();
    const started = startDetector(
      choice,
      () => {},
      () => {},
    );
    expect(page.trial).toBe("processor, light");
    worker.say({ type: "ready", backend: "processor", card: "", milliseconds: 144 });
    await started;
    await vi.advanceTimersByTimeAsync(50_000);
    expect(page.trial).toBe("processor, light");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(page.trial).toBeNull();
    vi.useRealTimers();
  });
});
