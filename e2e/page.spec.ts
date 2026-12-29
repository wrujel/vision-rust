import { expect, test, type Locator, type Page } from "@playwright/test";
import { countDrawn, holdUp, replaceDetector, tellStart, useDetector, useStandIns } from "./stand-ins";

test.beforeEach(async ({ page }) => {
  await useStandIns(page);
  await page.goto("/");
});

const timeline = "section[aria-label=Timeline]";
// The page breaks these lines in its source, so any white space may stand between the words.
const someCrossed = /[1-9]\d*\s+(left|right)/;
const noneCrossed = /^\s*0\s+left,\s+0\s+right\s*$/;

test("the sample plays, and passing cars are counted without a click", async ({ page }) => {
  const pattern = page.locator(`${timeline} .pattern`);
  await expect(pattern).toContainText("Vehicles crossing the line");
  await expect(pattern.locator(".count")).toHaveText(someCrossed, { timeout: 15_000 });
  await expect(page.locator(`${timeline} .kind`)).toHaveText(["cars", "dogs"]);
  await expect(page.getByLabel("What happened").getByRole("button").first()).toContainText("Car crossed, going");
  expect(await countDrawn(page, ".stage canvas")).toBeGreaterThan(500);
});

/** What the sample clip does: whether it stands still, where it is, and whether it shows its buttons. */
const clip = (page: Page) =>
  page.locator(".stage video").evaluate((video: HTMLVideoElement) => ({
    paused: video.paused,
    time: video.currentTime,
    buttons: video.controls,
  }));

test("the clip waits behind a curtain until the detector is ready", async ({ page }) => {
  await useDetector(page, { graphics: 5, processor: 5, waits: true });
  await page.reload();
  const curtain = page.locator(".curtain");
  await expect(curtain).toContainText("Fetching the detector, 0 of 25 MB");
  await tellStart(page, { type: "loading", share: 0.4, bytes: 25e6 });
  await expect(curtain).toContainText("10 of 25 MB");
  await expect(page.getByRole("progressbar", { name: "Download of the detector" })).toHaveJSProperty("value", 0.4);
  // Its first picture can be seen, but nothing starts it, not even a click.
  const isThere = () => page.locator(".stage video").evaluate((video: HTMLVideoElement) => video.readyState > 1);
  await expect.poll(isThere).toBe(true);
  await page.locator(".stage").click();
  await page.waitForTimeout(500);
  expect(await clip(page)).toEqual({ paused: true, time: 0, buttons: false });

  await tellStart(page, { type: "preparing" });
  await expect(curtain).toContainText("Getting the detector ready");
  expect(await clip(page)).toEqual({ paused: true, time: 0, buttons: false });

  await tellStart(page, { type: "ready" });
  await expect(curtain).toHaveCount(0);
  await expect(page.locator(".readout")).toContainText("pictures a second", { timeout: 15_000 });
  expect(await clip(page)).toMatchObject({ paused: false, buttons: true });
});

test("a YouTube video that is opened meanwhile waits too", async ({ page }) => {
  await useDetector(page, { graphics: 5, processor: 5, waits: true });
  await page.reload();
  const curtain = page.locator(".curtain");
  await expect(curtain).toContainText("0 of 25 MB");
  await page.getByRole("button", { name: "New York" }).click();
  await expect(page.locator(".stage iframe")).toHaveCount(1);
  await expect(curtain).toBeVisible();
  const position = page.getByLabel("Position in the video");
  await page.waitForTimeout(700);
  await expect(position).toHaveValue("0");

  await tellStart(page, { type: "ready" });
  await expect(curtain).toHaveCount(0);
  await expect(page.locator(".kind")).toHaveCount(2, { timeout: 15_000 });
  await expect(position).not.toHaveValue("0");
});

test("the video does not start while nobody looks at the tab", async ({ page }) => {
  await useDetector(page, { graphics: 5, processor: 5, waits: true });
  await page.addInitScript(() => {
    Object.defineProperty(Document.prototype, "hidden", { get: () => !("isSeen" in document.documentElement.dataset) });
  });
  await page.reload();
  const curtain = page.locator(".curtain");
  await expect(curtain).toContainText("0 of 25 MB");
  await tellStart(page, { type: "ready" });
  await expect(curtain).toContainText("Getting the detector ready");
  await page.waitForTimeout(500);
  expect(await clip(page)).toMatchObject({ paused: true, time: 0 });

  await page.evaluate(() => {
    document.documentElement.dataset["isSeen"] = "";
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(curtain).toHaveCount(0);
  await expect(page.locator(".readout")).toContainText("pictures a second", { timeout: 15_000 });
});

test("a pattern added later counts what already went by", async ({ page }) => {
  await expect(page.locator(".pattern .count").first()).toHaveText(/[1-9]/, { timeout: 15_000 });
  await page.getByRole("button", { name: "Remove" }).first().click();
  await expect(page.locator(".pattern")).toHaveCount(0);
  await page.locator("video").evaluate((video: HTMLVideoElement) => video.pause());

  await page.getByRole("button", { name: "Add this pattern" }).click();
  // The video stands still, so every match comes from the part already watched.
  await expect(page.locator(".pattern .count")).toHaveText(/[1-9]/);
});

test("a pattern is put together in one row, which only breaks where there is no room", async ({ page }) => {
  const button = page.getByRole("button", { name: "Add this pattern" });
  const verb = page.getByRole("combobox", { name: "Does what" });
  const top = async (thing: Locator) => (await thing.boundingBox())!.y;
  await expect(button).toBeVisible();
  expect(await top(button)).toBeCloseTo(await top(verb), 0);
  // What happens to the pictures can be read without scrolling.
  await expect(page.getByText("dropped right away")).toBeInViewport({ ratio: 1 });

  await page.setViewportSize({ width: 1024, height: 700 });
  expect(await top(button)).toBeGreaterThan((await top(verb)) + 30);
  await expect(page.getByText("dropped right away")).toBeInViewport({ ratio: 1 });
});

test("the list of things is all in sight and marks what the video shows", async ({ page }) => {
  await expect(page.locator(".kind")).toHaveText(["cars", "dogs"], { timeout: 15_000 });
  const things = page.getByRole("combobox", { name: "Who or what" });
  await things.click();
  const option = (name: string) => page.getByRole("option", { name, exact: true });
  for (const name of ["anything", "a car", "a toothbrush"]) await expect(option(name)).toBeInViewport({ ratio: 1 });
  const lineOf = (name: string) => option(name).evaluate((node) => getComputedStyle(node, "::before").backgroundColor);
  const none = await lineOf("a bus");
  expect(await lineOf("a car")).not.toBe(none);
  expect(await lineOf("a dog")).not.toBe(await lineOf("a car"));

  await option("a dog").click();
  await expect(option("a dog")).toBeHidden();
  await expect(things).toHaveValue("18");
  // Mouse and keyboard share one row, and typing finds a name without its article.
  await things.press("Enter");
  await option("a bus").hover();
  await page.keyboard.press("ArrowDown");
  await expect(option("a motorcycle")).toBeFocused();
  await page.keyboard.type("bic");
  await expect(option("a bicycle")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(things).toHaveValue("2");
});

test("a pattern can be removed right where it was added", async ({ page }) => {
  const form = page.locator("form", { hasText: "Tell me when" });
  await page.getByRole("combobox", { name: "Does what" }).selectOption({ label: "stays" });
  await form.getByRole("button", { name: "Add this pattern" }).click();
  await expect(form.getByRole("listitem")).toHaveCount(2);
  await form.getByRole("button", { name: "Remove: Vehicles staying 10 seconds or longer" }).click();
  await expect(form.getByRole("listitem")).toContainText("Vehicles crossing the line");
  await form.getByRole("button", { name: /^Remove/ }).click();
  await expect(form.getByRole("listitem")).toHaveCount(0);
  await expect(page.locator(".pattern")).toHaveCount(0);
});

test("nothing cuts off the ring around what has the focus", async ({ page }) => {
  await expect(page.getByLabel("What happened").getByRole("button").first()).toBeVisible({ timeout: 15_000 });
  await page.locator("video").evaluate((video: HTMLVideoElement) => video.pause());
  const cut = await page.evaluate(() => {
    const names: string[] = [];
    for (const node of document.querySelectorAll<HTMLElement>("a[href], button:enabled, input:enabled, select")) {
      if (!node.checkVisibility()) continue;
      node.focus({ focusVisible: true } as FocusOptions);
      const style = getComputedStyle(node);
      if (document.activeElement !== node || style.opacity === "0") continue;
      const reach = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      const box = node.getBoundingClientRect();
      for (let around = node.parentElement; around; around = around.parentElement) {
        if (getComputedStyle(around).overflowX === "visible") continue;
        const edge = around.getBoundingClientRect();
        const isCut =
          box.left - reach < edge.left - 1 ||
          box.right + reach > edge.right + 1 ||
          box.top - reach < edge.top - 1 ||
          box.bottom + reach > edge.bottom + 1;
        if (isCut) names.push((node.ariaLabel ?? node.textContent!.trim()) || node.id);
      }
    }
    return names;
  });
  expect(cut).toEqual([]);
});

test("a line can be moved with the keyboard, and the count follows", async ({ page }) => {
  await expect(page.locator(".pattern .count")).toHaveText(/[1-9]/, { timeout: 15_000 });
  await page.locator("video").evaluate((video: HTMLVideoElement) => video.pause());
  await page.locator(timeline).getByRole("button", { name: /^Move/ }).click();
  for (const name of ["First end of the line", "Second end of the line"]) {
    const handle = page.getByRole("button", { name });
    await handle.focus();
    // All the way to the left edge, where nothing passes.
    for (let i = 0; i < 10; i++) await page.keyboard.press("Shift+ArrowLeft");
  }
  await expect(page.locator(".pattern .count")).toHaveText(noneCrossed);
});

test("choosing what to look for hides the rest", async ({ page }) => {
  await expect(page.locator(".kind")).toHaveCount(2, { timeout: 15_000 });
  await page.getByRole("button", { name: /Looking for/ }).click();
  await page.getByRole("checkbox", { name: "dogs", exact: true }).check();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.locator(".kind")).toHaveText(["dogs"]);
  await expect(page.getByRole("button", { name: /Looking for/ })).toContainText("dogs");
});

test("a wrong link explains itself", async ({ page }) => {
  await page.getByLabel("YouTube link").fill("https://vimeo.com/1");
  await page.getByRole("button", { name: "Watch" }).click();
  await expect(page.getByRole("alert")).toContainText("not a link to a YouTube video");
});

test("a failed start explains itself and can be tried again", async ({ page }) => {
  let isBroken = true;
  await replaceDetector(page, () =>
    isBroken ? `postMessage({ type: "failed", message: "Check your connection." })` : null,
  );
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("could not start. Check your connection.");
  // The clip can at least be watched.
  await expect(page.locator(".curtain")).toHaveCount(0);
  expect(await clip(page)).toMatchObject({ paused: true, buttons: true });
  isBroken = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".readout")).toContainText("pictures a second", { timeout: 15_000 });
});

test("in Chrome the graphics card is used by a frame, elsewhere by a worker", async ({ page }) => {
  const readout = page.locator(".readout");
  await expect(readout).toContainText("on your graphics card", { timeout: 15_000 });
  await expect(page.locator("iframe[src*=model]")).toBeHidden();
  await expect(page.locator("iframe[src*=model]")).toHaveCount(1);
  expect(page.workers()).toHaveLength(0);

  // Only Chrome and its relatives have this.
  await page.addInitScript("delete Navigator.prototype.userAgentData");
  await page.reload();
  await expect(readout).toContainText("on your graphics card", { timeout: 15_000 });
  await expect(page.locator("iframe[src*=model]")).toHaveCount(0);
  expect(page.workers()).toHaveLength(1);
});

test("a graphics card that is busy is kept, and the page says why it is slow", async ({ page }) => {
  const readout = page.locator(".readout");
  await expect(readout).toContainText("on your graphics card", { timeout: 15_000 });
  await useDetector(page, { graphics: 700, processor: 50 });
  await page.reload();
  await expect(readout).toContainText("on your graphics card", { timeout: 15_000 });
  await expect(readout).not.toContainText("slower than usual");
  await holdUp(page, 300);
  await expect(readout).toContainText("slower than usual. Another program is probably using your graphics card.", {
    timeout: 15_000,
  });
  await holdUp(page, 0);
  await expect(readout).not.toContainText("slower than usual");
});

test("the graphics card can be tried again after the processor was quicker", async ({ page }) => {
  await useDetector(page, { graphics: 700, processor: 50, card: "another card" });
  await page.reload();
  const readout = page.locator(".readout");
  await expect(readout).toContainText("on your processor", { timeout: 15_000 });
  const again = page.getByRole("button", { name: "Try the graphics card again" });
  await again.click();
  await expect(page.getByRole("alert")).toContainText("still slower than your processor");
  await expect(readout).toContainText("on your processor");

  await useDetector(page, { graphics: 20, processor: 50, card: "another card" });
  await again.click();
  await expect(readout).toContainText("on your graphics card");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a file of the viewer is looked at like the sample", async ({ page }) => {
  await page.locator("input[type=file]").setInputFiles("public/sample/crossing.webm");
  await expect(page).toHaveTitle("crossing.webm, Vision Rust");
  await expect(page.locator(".pattern")).toHaveCount(0);
  await expect(page.locator(`${timeline} .kind`)).toHaveText(["cars", "dogs"], { timeout: 15_000 });
});

test("a file that is no video explains itself", async ({ page }) => {
  await page.locator("input[type=file]").setInputFiles({
    name: "notes.mp4",
    mimeType: "video/mp4",
    buffer: Buffer.from("no video"),
  });
  await expect(page.getByRole("alert")).toContainText("cannot play that video");
});

test("the camera is looked at, and the timeline grows with it", async ({ page }) => {
  await page.getByRole("button", { name: "Use the camera" }).click();
  await expect(page).toHaveTitle("Your camera, Vision Rust");
  await expect(page.locator(`${timeline} .kind`)).toHaveText(["cars", "dogs"], { timeout: 15_000 });
  await expect(page.getByLabel("Position in the video")).toBeDisabled();
});

/** Opens a YouTube video by its link. The browser of the tests shares its tab without asking. */
async function watch(page: Page, link: string) {
  await page.getByLabel("YouTube link").fill(link);
  await page.getByRole("button", { name: "Watch" }).click();
}

test("a YouTube video gets its boxes on the picture with one click", async ({ page }) => {
  await watch(page, "https://youtu.be/aqz-KE-bpKQ?t=5");
  await expect(page.locator(".stage iframe")).toHaveAttribute("src", /aqz-KE-bpKQ.*start=5/);
  await expect(page.locator(`${timeline} .kind`)).toHaveText(["cars", "dogs"], { timeout: 15_000 });
  await expect.poll(() => countDrawn(page, ".stage canvas")).toBeGreaterThan(500);
  // The player below stays usable.
  await expect(page.locator(".stage canvas")).toHaveCSS("pointer-events", "none");
});

/** Says no to the first question about sharing the tab, after so many milliseconds. */
const refuseOnce = (page: Page, after: number) =>
  page.addInitScript((wait) => {
    const ask = MediaDevices.prototype.getDisplayMedia;
    let isFirst = true;
    MediaDevices.prototype.getDisplayMedia = function (wish) {
      if (!isFirst) return ask.call(this, wish);
      isFirst = false;
      const refusal = new DOMException("Permission denied", "NotAllowedError");
      return new Promise((_, refuse) => setTimeout(() => refuse(refusal), wait));
    };
  }, after);

test("a browser that refuses without asking is not mistaken for the viewer", async ({ page }) => {
  await refuseOnce(page, 0);
  await page.reload();
  await watch(page, "https://youtu.be/aqz-KE-bpKQ");
  await expect(page.getByText("This browser refuses to share its tab")).toBeVisible();
  await expect(page.locator(".stage").getByRole("button", { name: "Open a file" })).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(`${timeline} .kind`)).toHaveText(["cars", "dogs"], { timeout: 15_000 });
});

test("who does not share the tab is told why, and can still do it", async ({ page }) => {
  await refuseOnce(page, 600);
  await page.reload();
  await watch(page, "https://youtu.be/aqz-KE-bpKQ");
  await expect(page.getByText("Let this page see the video")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Share this tab" }).click();
  await expect(page.locator(`${timeline} .kind`)).toHaveText(["cars", "dogs"], { timeout: 15_000 });
});

test("the examples play one after another on the same share", async ({ page }) => {
  await page.addInitScript(() => {
    const ask = MediaDevices.prototype.getDisplayMedia;
    MediaDevices.prototype.getDisplayMedia = function (wish) {
      document.documentElement.dataset["asked"] = String(Number(document.documentElement.dataset["asked"] ?? 0) + 1);
      return ask.call(this, wish);
    };
  });
  await page.reload();
  const examples = page.getByRole("group", { name: "Examples" });
  for (const [place, id] of [
    ["New York", "dJm43N7E_pA"],
    ["Los Angeles", "3ecyAHQDsIU"],
    ["Edinburgh", "HKGfXgApoIw"],
    ["Wengen", "8mSG40o-iJ0"],
  ] as const) {
    await examples.getByRole("button", { name: place }).click();
    await expect(page.locator(".stage iframe")).toHaveAttribute("src", new RegExp(id));
    await expect(examples.getByRole("button", { name: place })).toHaveAttribute("aria-pressed", "true");
    // Every video starts from nothing and is looked at again.
    await expect(page.locator(".kind")).toHaveCount(2, { timeout: 15_000 });
    await expect(page.locator(".readout")).toContainText("pictures a second");
  }
  await expect(page.locator("html")).toHaveAttribute("data-asked", "1");

  await examples.getByRole("button", { name: "Toronto" }).click();
  await expect(page.locator(".stage video")).toBeVisible();
  await expect(page.locator(".pattern")).toHaveCount(1);
});

test("a picture that cannot be read does not stop the others", async ({ page }) => {
  await page.addInitScript(() => {
    const clone = VideoFrame.prototype.clone;
    let count = 0;
    VideoFrame.prototype.clone = function () {
      count += 1;
      if (count % 10 === 0) throw new DOMException("This picture is gone.", "InvalidStateError");
      return clone.call(this);
    };
  });
  await page.reload();
  await watch(page, "https://youtu.be/aqz-KE-bpKQ");
  await expect(page.locator(".kind")).toHaveCount(2, { timeout: 15_000 });
  const hand = () => page.locator(`${timeline} .hand`).evaluate((node) => node.getBoundingClientRect().x);
  const before = await hand();
  await page.waitForTimeout(2500);
  expect(await hand()).toBeGreaterThan(before);
  await expect(page.locator(".readout")).toContainText("pictures a second");
});

/** Whether pictures are still being analysed: the hand on the timeline alone would not tell. */
const countAnswers = (page: Page) =>
  page.evaluate(async () => {
    const drawn = () => (document.querySelector(".stage canvas") as HTMLCanvasElement).toDataURL().length;
    const seen = new Set<number>();
    for (let i = 0; i < 12; i++) {
      seen.add(drawn());
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return seen.size;
  });

test("a video goes on where it was when the graphics card starts over", async ({ page, browser }) => {
  await expect(page.locator(".pattern .count")).toHaveText(/[1-9]/, { timeout: 15_000 });
  const time = () => page.locator("video").evaluate((node: HTMLVideoElement) => node.currentTime);
  const before = await time();
  const session = await browser.newBrowserCDPSession();
  await session.send("Browser.crashGpuProcess").catch(() => {});
  await page.waitForTimeout(4000);
  await expect(page.getByRole("alert")).toHaveCount(0);
  const after = await time();
  expect(after).toBeGreaterThan(before);
  await expect.poll(time).toBeGreaterThan(after);
  await expect(page.locator(".readout")).toContainText("pictures a second", { timeout: 10_000 });
});

test("a detector that stops answering is started again", async ({ page }) => {
  // The first one falls silent after a second. The next one works.
  await useDetector(page, { graphics: 5, processor: 5, most: 25 }, { graphics: 5, processor: 5 });
  await page.reload();
  await expect(page.locator(".kind")).toHaveCount(2, { timeout: 15_000 });
  await expect(page.locator(".readout")).toContainText("pictures a second");
  await expect(page.locator(".readout")).toContainText("Waiting for the next picture", { timeout: 10_000 });
  await expect(page.locator(".readout")).toContainText("pictures a second", { timeout: 20_000 });
  expect(await countAnswers(page)).toBeGreaterThan(5);
});

test("a view of the player that runs dry is opened again", async ({ page }) => {
  await page.addInitScript(() => {
    // The first view delivers forty pictures and then nothing, without saying that it ended.
    const read = ReadableStreamDefaultReader.prototype.read;
    const views: ReadableStreamDefaultReader[] = [];
    let pictures = 0;
    ReadableStreamDefaultReader.prototype.read = function (this: ReadableStreamDefaultReader) {
      if (!views.includes(this)) views.push(this);
      if (this !== views[0] || ++pictures <= 40) return read.call(this);
      return new Promise(() => {});
    } as typeof read;
  });
  await page.reload();
  await watch(page, "https://youtu.be/aqz-KE-bpKQ");
  await expect(page.locator(".kind")).toHaveCount(2, { timeout: 15_000 });
  await expect(page.locator(".readout")).toContainText("pictures a second");
  await expect(page.locator(".readout")).toContainText("Waiting for the next picture", { timeout: 10_000 });
  await expect(page.locator(".readout")).toContainText("pictures a second", { timeout: 15_000 });
  expect(await countAnswers(page)).toBeGreaterThan(5);
});

for (const [width, height] of [
  [1280, 720],
  [1706, 870],
  [3413, 870],
] as const) {
  test(`the whole player stays in view in a window of ${width} by ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await watch(page, "https://youtu.be/aqz-KE-bpKQ");
    await page.getByRole("button", { name: "Add this pattern" }).click();
    await expect(page.locator(".kind")).toHaveCount(2, { timeout: 15_000 });
    const extra = await page.evaluate(() => [
      document.documentElement.scrollHeight - innerHeight,
      document.documentElement.scrollWidth - innerWidth,
    ]);
    expect(extra).toEqual([0, 0]);
    await page.locator(".desk > .time").evaluate((node) => node.scrollTo(0, 1000));
    await expect(page.locator(".stage")).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".readout")).toContainText("pictures a second");
  });
}

test("the large picture fills the window, and the detector looks on", async ({ page }) => {
  await page.setViewportSize({ width: 1706, height: 870 });
  await watch(page, "https://youtu.be/aqz-KE-bpKQ");
  await expect(page.locator(".kind")).toHaveCount(2, { timeout: 15_000 });
  const stage = page.locator(".stage");
  const before = (await stage.boundingBox())!;
  await page.getByRole("button", { name: "Large picture" }).click();
  await expect(page.getByLabel("YouTube link")).toBeHidden();
  const large = (await stage.boundingBox())!;
  expect(large.height).toBeGreaterThan(800);
  expect(large.width / large.height).toBeCloseTo(before.width / before.height, 1);
  await expect(stage).toBeInViewport({ ratio: 1 });
  await page.waitForTimeout(2500);
  await expect(page.locator(".readout")).toContainText("pictures a second");
  expect(await countDrawn(page, ".stage canvas")).toBeGreaterThan(500);

  await page.keyboard.press("Escape");
  await expect(page.getByLabel("YouTube link")).toBeVisible();
  expect((await stage.boundingBox())!.width).toBeCloseTo(before.width, 0);
});

test("a long video turns pages on the timeline, with a strip for the whole", async ({ page }) => {
  await useStandIns(page, 7200);
  await page.reload();
  await expect(page.locator(".strip")).toHaveCount(0);
  await watch(page, "https://youtu.be/aqz-KE-bpKQ");
  await expect(page.locator(".strip")).toBeVisible();
  const times = page.locator(`${timeline} .times span`);
  await expect(times.first()).toHaveText("0:00");
  await expect(page.locator(".kind")).toHaveCount(2, { timeout: 15_000 });
  // The slider always stands for the whole video.
  await page.getByLabel("Position in the video").fill("3600");
  await expect(times.first()).toHaveText(/^59:/);
  await expect(page.locator(".kind")).toHaveCount(2);
});

test("the page tells what runs and what it uses", async ({ page }) => {
  const table = page.getByRole("region", { name: "What is running" });
  await expect(table).toContainText(/RF-DETR nano, quick\s+finds 80 kinds of things, \d+ a\s+second/, {
    timeout: 15_000,
  });
  await expect(table.getByRole("row", { name: /RF-DETR/ })).toContainText("90 MB");
  await expect(table.getByRole("row", { name: /This page/ })).toContainText("%");
  await expect(page.locator(".readout")).toContainText("with RF-DETR nano on your");
  await expect(page.locator(".readout")).toContainText("90 MB on the graphics card");
});

test("looking stops while part of the YouTube player is scrolled away", async ({ page }) => {
  // Too small for everything at once, so the page scrolls.
  await page.setViewportSize({ width: 880, height: 640 });
  await watch(page, "https://youtu.be/aqz-KE-bpKQ");
  await expect(page.locator(".readout")).toContainText("pictures a second", { timeout: 15_000 });
  await page.evaluate(() => window.scrollTo(0, 200));
  await expect(page.locator(".readout")).toContainText("scroll until the whole player is in view");
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator(".readout")).toContainText("pictures a second");
});

test("a click on the timeline goes to that moment", async ({ page }) => {
  await expect(page.locator(`${timeline} .kind`)).toHaveCount(2, { timeout: 15_000 });
  const video = page.locator("video");
  await video.evaluate((node: HTMLVideoElement) => node.pause());
  const chart = page.locator(`${timeline} canvas`);
  const { width } = (await chart.boundingBox())!;
  await chart.click({ position: { x: width / 2, y: 60 } });
  const [time, half] = await video.evaluate((node: HTMLVideoElement) => [node.currentTime, node.duration / 2] as const);
  expect(Math.abs(time - half)).toBeLessThan(0.1);
  // The line that marks the present moment follows as soon as the new picture is there.
  const offset = async () => {
    const [hand, area] = [await page.locator(`${timeline} .hand`).boundingBox(), await chart.boundingBox()];
    return Math.abs(hand!.x - area!.x - width / 2);
  };
  await expect.poll(offset).toBeLessThan(4);
});

test("a jump in a paused video shows what was found there", async ({ page }) => {
  await expect(page.locator(".pattern .count")).toHaveText(/[1-9]/, { timeout: 15_000 });
  await page.getByRole("button", { name: "Remove" }).first().click();
  const video = page.locator("video");
  await video.evaluate((node: HTMLVideoElement) => node.pause());
  const jump = (time: number) => video.evaluate((node: HTMLVideoElement, to) => void (node.currentTime = to), time);
  // Nothing is known about this part yet, and one look is not enough to believe anything.
  await jump(30);
  await expect.poll(() => countDrawn(page, ".stage canvas")).toBe(0);
  await jump(0.8);
  await expect.poll(() => countDrawn(page, ".stage canvas")).toBeGreaterThan(500);
});

test("a browser that cannot share its tab says so and offers a file", async ({ page }) => {
  await page.addInitScript(() => void Reflect.deleteProperty(window, "RestrictionTarget"));
  await page.reload();
  await expect(page.getByRole("button", { name: "New York" })).toHaveCount(0);
  await watch(page, "https://youtu.be/aqz-KE-bpKQ");
  await expect(page.locator(".stage iframe")).toBeVisible();
  await expect(page.getByRole("button", { name: "Share this tab" })).toHaveCount(0);
  await expect(page.locator(".stage")).toContainText("works in Chrome and Edge on a computer");
  await expect(page.locator(".stage").getByRole("button", { name: "Open a file" })).toBeVisible();
});

test("counting again starts from nothing", async ({ page }) => {
  await expect(page.locator(".pattern .count")).toHaveText(/[1-9]/, { timeout: 15_000 });
  await page.getByRole("button", { name: "count this video again" }).click();
  await expect(page.locator(".pattern .count")).toHaveText(noneCrossed);
});

test("nothing sticks out on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.locator(".kind")).toHaveCount(2, { timeout: 15_000 });
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(extra).toBeLessThanOrEqual(0);
});
