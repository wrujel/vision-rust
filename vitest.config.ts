import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    coverage: {
      provider: "v8",
      // The figure is about the code that these tests load. What needs a browser, such as the screen, the
      // models and WebGPU, is tested on the page itself: `bun run test:e2e` and `bun run test:real`.
      reporter: ["text", "json-summary"],
    },
  },
});
