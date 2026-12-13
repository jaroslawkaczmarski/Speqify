import AxeBuilder from "@axe-core/playwright";
import type { Page, Route } from "@playwright/test";
import {
  activateFixture,
  baseCapture,
  expect,
  openPageAndPanel,
  saveSettings,
  startRecording,
  test,
} from "./extension";

// Accessibility of the panel and Settings: axe-core's WCAG 2.2 A/AA rules and its best
// practices, in each state a user goes through. The panel is checked at side-panel width.
// axe can't judge everything: keyboard order and what a screen reader announces still need a
// pass by hand before a release.

const PANEL = { width: 380, height: 760 };
const AI = "https://ai.speqify.test/v1";
const GITLAB = "https://gitlab.speqify.test";

/** axe's violations on the page, one line each: rule, what it means and where. */
async function violations(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
    .analyze();
  return violations.map(
    (v) => `${v.id}: ${v.help} — ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
  );
}

/** Check the page now; each state's findings are reported under its name. */
async function check(page: Page, state: string): Promise<void> {
  expect.soft(await violations(page), state).toEqual([]);
}

/** A request the test answers later, so the panel stays in the state that waits for it. */
function held(): { route: Promise<Route>; handler: (route: Route) => void } {
  let resolve!: (route: Route) => void;
  const route = new Promise<Route>((r) => (resolve = r));
  return { route, handler: (r) => resolve(r) };
}

test("first-run guide", async ({ context, serviceWorker, extensionId }) => {
  await saveSettings(serviceWorker, { capture: baseCapture, onboarded: false });
  const panel = await context.newPage();
  await panel.setViewportSize(PANEL);
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(panel.getByRole("button", { name: "Skip" })).toBeVisible();
  for (let step = 1; step <= 4; step++) {
    await check(panel, `first-run step ${step}`);
    if (step < 4) await panel.getByRole("button", { name: /Get started|Continue/ }).click();
  }
});

test("capture, review and send", async ({ context, serviceWorker, extensionId }) => {
  test.setTimeout(180_000);
  await saveSettings(serviceWorker, {
    capture: { ...baseCapture, mic: true },
    ai: {
      voiceMode: "remote",
      voiceRemote: { preset: "custom", endpoint: AI, apiKey: "test", model: "whisper-1" },
      draftMode: "remote",
      draftRemote: { preset: "custom", endpoint: AI, apiKey: "test", model: "test-model" },
      translateTo: "off",
      autoLabels: true,
    },
    tracker: { kind: "gitlab", baseUrl: GITLAB, token: "test", projectId: "acme/web" },
  });
  const { page, panel } = await openPageAndPanel(context, serviceWorker, extensionId);
  await panel.setViewportSize(PANEL);
  await page.bringToFront();

  const transcription = held();
  const issue = held();
  await panel.route(`${AI}/audio/transcriptions`, transcription.handler);
  await panel.route(`${AI}/chat/completions`, (route) =>
    route.fulfill({
      json: {
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: "Save does nothing on the profile page",
                description: "## What happens\nClicking Save does nothing.",
                type: "bug",
                labels: ["bug"],
              }),
            },
          },
        ],
      },
    }),
  );
  await panel.route(`${GITLAB}/api/v4/projects/*/labels*`, (route) =>
    route.fulfill({ json: [{ name: "bug" }, { name: "frontend" }] }),
  );
  await panel.route(`${GITLAB}/api/v4/projects/*/uploads`, (route) =>
    route.fulfill({ json: { markdown: "![screenshot](/uploads/x/shot.png)" } }),
  );
  await panel.route(`${GITLAB}/api/v4/projects/*/issues`, issue.handler);

  await check(panel, "capture options, recording");
  await panel
    .getByRole("button", { name: /Screenshot/ })
    .first()
    .click();
  await check(panel, "capture options, screenshot");
  // With the microphone on, a screenshot is followed by a voice note.
  await panel.getByRole("button", { name: /Take screenshot/ }).click();
  await panel.getByRole("button", { name: /Stop & draft/ }).waitFor({ timeout: 15_000 });
  await check(panel, "voice note");
  await panel.keyboard.press("Escape");
  await panel.getByRole("heading", { name: "What do you want to capture?" }).waitFor();
  await panel
    .getByRole("button", { name: /Recording/ })
    .first()
    .click();

  // Speqify records the active tab: make it the fixture again after working in the panel.
  await activateFixture(serviceWorker);
  await page.bringToFront();
  await startRecording(panel);
  await check(panel, "recording");
  await page.click("#go"); // a step, a failed request and an error for the captured context
  await panel.getByRole("button", { name: /Stop/ }).first().click();

  const transcribing = await transcription.route;
  await check(panel, "transcribing");
  await transcribing.fulfill({ json: { text: "The save button does nothing." } });

  await panel.getByRole("button", { name: /Create issue/ }).waitFor({ timeout: 30_000 });
  await check(panel, "review");
  await panel.getByRole("button", { name: /Screen recording/ }).click();
  await expect(panel.getByRole("dialog", { name: "Screen recording" })).toBeVisible();
  await check(panel, "review, recording preview");
  await panel.screenshot({ path: ".output/a11y-recording-preview.png" });
  await panel.keyboard.press("Escape");
  await expect(panel.getByRole("dialog")).toHaveCount(0);
  await panel.getByRole("button", { name: /Captured context/ }).click();
  await check(panel, "review, captured context open");

  await panel.getByRole("button", { name: /Create issue/ }).click();
  const sending = await issue.route;
  await check(panel, "sending");
  await sending.fulfill({
    status: 201,
    json: { iid: 7, web_url: `${GITLAB}/acme/web/-/issues/7`, title: "Save does nothing" },
  });
  await expect(panel.getByText("Issue created")).toBeVisible({ timeout: 15_000 });
  await check(panel, "issue created");
});

test("drafts", async ({ context, serviceWorker, extensionId }) => {
  await saveSettings(serviceWorker, { capture: baseCapture });
  const { page, panel } = await openPageAndPanel(context, serviceWorker, extensionId);
  await panel.setViewportSize(PANEL);
  await page.bringToFront();
  await startRecording(panel);
  await panel.getByRole("button", { name: /Stop/ }).first().click();
  await panel.getByRole("button", { name: /Save for later/ }).click();
  await expect(panel.getByRole("button", { name: /Resume/ }).first()).toBeVisible();
  await check(panel, "drafts");
});

test("settings", async ({ context, serviceWorker, extensionId }) => {
  await saveSettings(serviceWorker, { capture: baseCapture });
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  for (const section of [
    "Integrations",
    "Voice & AI",
    "Templates",
    "Shortcuts",
    "Privacy & data",
    "About",
  ]) {
    await options.getByText(section, { exact: true }).first().click();
    await check(options, `settings: ${section}`);
  }
});
