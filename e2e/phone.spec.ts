import { expect, test, type Page } from "@playwright/test";
import { holdUp, notePaintings, useDetector, useStandIns } from "./stand-ins";

/** What is different on a phone: little memory, slow parts, and a screen that gets locked. */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.beforeEach(({ page }) => useStandIns(page));

const readout = (page: Page) => page.locator(".readout");

/** Lets minutes go by in a moment. The video and the messages need a little real time in between. */
async function pass(page: Page, seconds: number) {
  for (let left = seconds; left > 0; left -= 5) {
    await page.clock.runFor(5000);
    await page.waitForTimeout(40);
  }
}

/** As if the viewer had chosen the graphics card on an earlier visit. */
const chooseCard = (page: Page) =>
  page.addInitScript(() =>
    localStorage.setItem(
      "vision-rust:detector:2",
      JSON.stringify({
        backend: "graphics",
        exact: false,
        light: false,
        ...JSON.parse(localStorage.getItem("vision-rust:detector:2") ?? "{}"),
      }),
    ),
  );

test("a small model is fetched, and nothing else, however slow it is", async ({ page }) => {
  const count = await useDetector(page, { graphics: 5, processor: 700 });
  await page.goto("/");
  await expect(readout(page)).toContainText("with D-FINE nano on your processor", { timeout: 15_000 });
  await expect(page.getByRole("region", { name: "What is running" })).toContainText("It is a small one for phones");
  expect(count.starts).toBe(1);
});

for (const milliseconds of [150, 500, 1000]) {
  test(`boxes stay on the picture when an answer takes ${milliseconds} milliseconds`, async ({ page }) => {
    const paintings = await notePaintings(page);
    await page.goto("/");
    await expect(readout(page)).toContainText("pictures a second", { timeout: 15_000 });
    await holdUp(page, milliseconds);
    // The first answers at this pace.
    await page.waitForTimeout(1000 + 3 * milliseconds);
    await paintings.since();
    await page.waitForTimeout(4000);
    const shown = await paintings.since();
    expect(shown.length).toBeGreaterThan(40);
    // The dog sits still. The car is so quick that slower answers find it somewhere else every time.
    for (const name of milliseconds < 300 ? ["dog", "car"] : ["dog"]) {
      const without = shown.filter((names) => !names.some((one) => one.startsWith(name)));
      expect(without, `paintings without the ${name}, of ${shown.length}`).toHaveLength(0);
    }
  });
}

test.describe("when the browser closes the page for lack of memory", () => {
  // The page is not told about it. To the next one it looks as if it had been left without a word.
  test.beforeEach(({ page }) =>
    page.addInitScript(() => {
      addEventListener("pagehide", (event) => event.stopImmediatePropagation());
      document.addEventListener("visibilitychange", (event) => event.stopImmediatePropagation());
    }),
  );

  test("the version that did it is only started again when the viewer wants it", async ({ page }) => {
    const speeds = { graphics: 5, processor: 50 };
    await useDetector(page, speeds, { ...speeds, waits: true }, speeds);
    await page.goto("/");
    await expect(readout(page)).toContainText("on your processor", { timeout: 15_000 });
    await page.getByRole("button", { name: "Try the graphics card (25 MB)" }).click();
    await expect(readout(page)).toContainText("0 of 25 MB");
    await page.reload();
    await expect(readout(page)).toContainText("on your processor", { timeout: 15_000 });
    await expect(page.getByRole("region", { name: "What is running" })).toContainText("the browser closes the page");
    await page.getByRole("button", { name: "Try the graphics card anyway" }).click();
    await expect(readout(page)).toContainText("on your graphics card", { timeout: 15_000 });
  });

  test("it does not go round in circles when no version is left", async ({ page }) => {
    const count = await useDetector(page, { graphics: 5, processor: 50, waits: true });
    await page.goto("/");
    for (const starts of [1, 2, 3]) {
      await expect(page.locator(".curtain")).toContainText("0 of 25 MB");
      expect(count.starts).toBe(starts);
      await page.reload();
    }
    await expect(page.getByRole("alert")).toContainText("The browser closed this page the last time");
    await page.waitForTimeout(1000);
    expect(count.starts).toBe(3);

    await useDetector(page, { graphics: 5, processor: 50 });
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(readout(page)).toContainText("on your processor", { timeout: 15_000 });
  });
});

test.describe("with a detector that takes long to start", () => {
  test.beforeEach(({ page }) => page.clock.install());

  test("one that never answers is not started without end", async ({ page }) => {
    await chooseCard(page);
    const count = await useDetector(page, { graphics: 60, processor: 60, takes: 35_000, most: 0 });
    await page.goto("/");
    await pass(page, 300);
    await expect(page.getByRole("alert")).toContainText("could not start. The detector does not answer any more.");
    expect(count.starts).toBe(3);
  });

  test("the processor takes over from a graphics card that failed twice", async ({ page }) => {
    await chooseCard(page);
    const silent = { graphics: 60, processor: 60, takes: 35_000, most: 0 };
    const count = await useDetector(page, silent, silent, { graphics: 60, processor: 60 });
    await page.goto("/");
    await pass(page, 180);
    await expect(readout(page)).toContainText("on your processor");
    expect(count.starts).toBe(3);
  });

  test("a locked screen is not taken for a detector that is stuck", async ({ page }) => {
    const count = await useDetector(page, { graphics: 60, processor: 60 });
    await page.goto("/");
    await expect(readout(page)).toContainText("pictures a second", { timeout: 15_000 });
    // Slow enough that a picture is always being looked at when the screen goes dark.
    await holdUp(page, 1500);
    await pass(page, 5);
    for (let lock = 0; lock < 3; lock++) {
      await page.clock.fastForward(60_000);
      await pass(page, 5);
    }
    await expect(readout(page)).toContainText("on your processor");
    expect(count.starts).toBe(1);
  });

  test("one that is lost in the background is started again once somebody looks", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(Document.prototype, "hidden", { get: () => "isAway" in document.documentElement.dataset });
    });
    const look = (isAway: boolean) =>
      page.evaluate((away) => {
        if (away) document.documentElement.dataset["isAway"] = "";
        else delete document.documentElement.dataset["isAway"];
        document.dispatchEvent(new Event("visibilitychange"));
      }, isAway);
    const count = await useDetector(page, { graphics: 5, processor: 5, most: 3 }, { graphics: 5, processor: 5 });
    await page.goto("/");
    await expect(readout(page)).toContainText("Waiting for the next picture", { timeout: 15_000 });
    await look(true);
    await pass(page, 60);
    expect(count.starts).toBe(1);
    await look(false);
    await expect(readout(page)).toContainText("pictures a second", { timeout: 15_000 });
    expect(count.starts).toBe(2);
  });
});
