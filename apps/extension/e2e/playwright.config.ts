import { defineConfig } from "@playwright/test";

// Browser tests for the built extension (.output/chrome-mv3). Run them in the container before
// a release: `podman compose run --rm e2e`. They are not part of `pnpm test` or the pre-push hook.
export default defineConfig({
  testDir: ".",
  outputDir: "../.output/e2e-results",
  timeout: 90_000,
  // Each test launches its own browser with the extension; parallel runs fight over capture.
  workers: 1,
  reporter: [["list"]],
  webServer: {
    command: "node fixtures/server.mjs",
    url: "http://127.0.0.1:8766/index.html",
    reuseExistingServer: !process.env.CI,
  },
});
