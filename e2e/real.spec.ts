import { expect, test, type Page } from "@playwright/test";

/**
 * The real models on this computer. Downloads up to 350 MB the first time in each run and wants a
 * graphics card, so it only runs with `bun run test:real`.
 */
test.describe("@real", () => {
  test.setTimeout(240_000);

  /** Plays the sample once from the beginning to the end. */
  async function watchSample(page: Page) {
    const video = page.locator("video");
    await expect(page.locator(".readout")).toContainText(/ready|pictures a second/, { timeout: 120_000 });
    await video.evaluate((node: HTMLVideoElement) => {
      node.loop = false;
      node.currentTime = 0;
      return node.play();
    });
    await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.ended), { timeout: 60_000 }).toBe(true);
  }

  /** What stands on the line of the sample after it was watched once. */
  async function countVehicles(page: Page) {
    await page.goto("/");
    await watchSample(page);
    const text = (await page.locator(".pattern .count").textContent())!.replace(/\s+/g, " ").trim();
    console.log(`counted: ${text}; speed: ${(await page.locator(".readout").textContent())!.trim()}`);
    const [, right] = /(\d+) right/.exec(text)!;
    const [, left] = /(\d+) left/.exec(text)!;
    return { right: Number(right), left: Number(left) };
  }

  /**
   * Counted by hand, frame by frame: 15 vehicles cross the line of the sample, 11 to the right and
   * 4 to the left. Four of them pass behind a nearer car, and one of those cannot be seen at all
   * while it crosses. A computer that skips frames may miss one more.
   */
  test("counts the vehicles in the sample like a person does", async ({ page }) => {
    const { right, left } = await countVehicles(page);
    expect(right).toBeGreaterThanOrEqual(9);
    expect(right).toBeLessThanOrEqual(11);
    expect(left).toBe(4);
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    /** The small model runs on the processor and looks a few times a second, so it may be off by one more. */
    test("counts them almost as well", async ({ page }) => {
      const { right, left } = await countVehicles(page);
      await expect(page.locator(".readout")).toContainText("with D-FINE nano on your processor");
      expect(right).toBeGreaterThanOrEqual(8);
      expect(right).toBeLessThanOrEqual(11);
      expect(left).toBeGreaterThanOrEqual(3);
      expect(left).toBeLessThanOrEqual(5);
    });
  });

  test("finds typed words, and patterns work with them", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".readout")).toContainText(/pictures a second/, { timeout: 120_000 });
    await page.getByLabel("What to find").fill("yellow traffic light");
    await page.getByRole("button", { name: "Find" }).click();

    await page.getByRole("combobox", { name: "Who or what" }).selectOption({ label: "yellow traffic light" });
    await page.getByRole("combobox", { name: "Does what" }).selectOption({ label: "stays" });
    await page.getByRole("spinbutton").fill("2");
    await page.getByRole("button", { name: "Add this pattern" }).click();
    const pattern = page.locator(".pattern", { hasText: "yellow traffic light" });
    // Three large ones hang over the street, and smaller ones further back.
    await expect(pattern.locator(".count")).toHaveText(/([3-9]|\d\d)\s+times/, { timeout: 150_000 });
  });

  test("follows a marked car, loses it and knows it again", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".readout")).toContainText(/pictures a second/, { timeout: 120_000 });
    const video = page.locator("video");
    const jump = (time: number) => video.evaluate((node: HTMLVideoElement, to) => void (node.currentTime = to), time);
    await video.evaluate((node: HTMLVideoElement) => node.pause());
    await jump(6.5);
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: "Mark it" }).click();
    // Around the green car: from the default corners to its own.
    const drag = async (name: string, x: number, y: number) => {
      const stage = (await page.locator(".stage").boundingBox())!;
      const handle = (await page.getByRole("button", { name }).boundingBox())!;
      await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
      await page.mouse.down();
      await page.mouse.move(stage.x + x * stage.width, stage.y + y * stage.height, { steps: 6 });
      await page.mouse.up();
    };
    await drag("Upper left corner", 0.031, 0.53);
    await drag("Lower right corner", 0.35, 0.725);
    await page.getByRole("button", { name: "Follow this" }).click();

    // The video waits until the model is there, or the car would be gone.
    await expect(page.getByText("The video goes on as soon as")).toBeVisible();
    const isPaused = () => video.evaluate((node: HTMLVideoElement) => node.paused);
    await expect.poll(isPaused, { timeout: 120_000 }).toBe(false);
    const gone = page.getByText("not in sight");
    await expect(gone).toBeHidden();
    // Long enough to see it from a few sides.
    await page.waitForTimeout(4000);

    // Other cars pass here. None of them may be taken for it.
    await jump(16);
    await expect(gone).toBeVisible();
    await page.waitForTimeout(4000);
    await expect(gone).toBeVisible();

    await jump(7.2);
    await expect(gone).toBeHidden({ timeout: 5000 });
  });
});
