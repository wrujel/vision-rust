import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { takeCulprit, Trial } from "../src/lib/engine/trial";
import { usePage } from "./page";

describe("a trial", () => {
  let page: ReturnType<typeof usePage>;

  beforeEach(() => {
    vi.useFakeTimers();
    page = usePage();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("that the page did not survive is told to the next one, once", () => {
    expect(takeCulprit()).toBeNull();
    void new Trial("graphics");
    expect([takeCulprit(), takeCulprit()]).toEqual(["graphics", null]);
  });

  it("leaves nothing behind when it failed, or when the viewer went away", () => {
    new Trial("graphics").end();
    expect(page.trial).toBeNull();
    void new Trial("graphics");
    page.leave();
    expect(page.trial).toBeNull();
  });

  it("counts only while someone looks, because a page in the background may be closed at any time", () => {
    page.show(false);
    const trial = new Trial("processor");
    expect(page.trial).toBeNull();
    page.show(true);
    expect(page.trial).toBe("processor");
    page.show(false);
    expect(page.trial).toBeNull();
    trial.end();
    page.show(true);
    expect(page.trial).toBeNull();
  });

  it("does not end the next one of the same name", () => {
    const first = new Trial("graphics");
    first.pass();
    first.end();
    void new Trial("graphics");
    vi.advanceTimersByTime(120_000);
    expect(page.trial).toBe("graphics");
  });

  it("does no harm where nothing can be kept", () => {
    const refuse = () => {
      throw new Error("not allowed");
    };
    vi.stubGlobal("sessionStorage", { getItem: refuse, setItem: refuse, removeItem: refuse });
    new Trial("graphics").end();
    expect(takeCulprit()).toBeNull();
  });
});
