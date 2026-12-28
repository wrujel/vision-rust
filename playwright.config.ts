import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.PORT ?? 4179);

/**
 * The normal tests replace the model and YouTube with stand-ins, so they need neither a graphics
 * card nor the network. Tests marked @real use the real models: `bun run test:real`.
 */
export default defineConfig({
  testDir: "e2e",
  // The windows are invisible, so none of them can hide another one and stop it from drawing.
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  timeout: 45_000,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
    viewport: { width: 1440, height: 900 },
    // Sharing the tab needs a real Chrome or Edge (BROWSER=msedge). The plain Chromium of CI works too.
    channel: process.env.CI ? "chromium" : (process.env.BROWSER ?? "chrome"),
    launchOptions: {
      args: [
        "--auto-accept-this-tab-capture",
        "--autoplay-policy=no-user-gesture-required",
        "--use-fake-device-for-media-stream",
      ],
    },
    permissions: ["camera"],
  },
  webServer: {
    command: `bun run build && bun run preview --port ${PORT} --strictPort`,
    port: PORT,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
