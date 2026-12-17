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

/** The `chrome` API in an extension page, as far as these tests use it. */
declare const chrome: {
  storage: {
    local: {
      get(key: string): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
    session: { set(items: Record<string, unknown>): Promise<void> };
  };
};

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

test("settings: GitHub sign-in and the repository list", async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  await saveSettings(serviceWorker, { capture: baseCapture });
  // GitHub answered by the test: the code is "entered" on the second poll.
  let polls = 0;
  await context.route("https://github.com/login/device/code", (r) =>
    r.fulfill({
      json: {
        device_code: "dc",
        user_code: "WDJB-MJHT",
        verification_uri: "https://github.com/login/device",
        expires_in: 900,
        interval: 1,
      },
    }),
  );
  await context.route("https://github.com/login/oauth/access_token", (r) =>
    r.fulfill({
      json:
        ++polls < 2
          ? { error: "authorization_pending" }
          : { access_token: "ghu_t", refresh_token: "ghr_t", expires_in: 28800 },
    }),
  );
  await context.route("https://github.com/login/device", (r) =>
    r.fulfill({ contentType: "text/html", body: "<title>GitHub</title>" }),
  );
  await context.route("https://api.github.com/**", (r) => {
    const url = r.request().url();
    if (url.endsWith("/user")) return r.fulfill({ json: { login: "octocat" } });
    if (url.includes("/user/installations?"))
      return r.fulfill({ json: { installations: [{ id: 1 }] } });
    if (url.includes("/user/installations/1/repositories"))
      return r.fulfill({
        json: {
          repositories: [
            { name: "web", full_name: "acme/web", owner: { login: "acme" }, private: true },
            { name: "docs", full_name: "acme/docs", owner: { login: "acme" }, private: false },
          ],
        },
      });
    return r.fulfill({ status: 404, json: {} });
  });
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html#integrations`);
  await options.getByRole("button", { name: /GitHub Issues/ }).click();
  await expect(
    options.getByRole("button", { name: "Sign in with GitHub", exact: true }),
  ).toBeVisible();
  await check(options, "github: sign in");
  await options.getByRole("button", { name: "Sign in with GitHub", exact: true }).click();
  await expect(options.getByText("WDJB-MJHT")).toBeVisible();
  await check(options, "github: the code to enter");
  await expect(options.getByText("Signed in as octocat")).toBeVisible({ timeout: 15_000 });
  await options.getByRole("radio", { name: /acme\/web/ }).check();
  await check(options, "github: the repository list");
  await options.getByRole("button", { name: /Save & connect/ }).click();
  await expect(options.getByText(/acme\/web · signed in as octocat/)).toBeVisible();
});

/** Voice & AI settings in today's shape. Both `voiceSource` and `draftWriter` must be present,
 *  or the store reads the blob as an older shape and resets the choices. */
const voiceAi = {
  voiceSource: "browser",
  draftWriter: "browser",
  localTier: "light",
  speechDownloaded: true,
  llmDownloaded: false,
  detectedLang: "auto",
  translateTo: "off",
  autoLabels: true,
};

test("settings: Voice & AI options and the agent setup", async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  await saveSettings(serviceWorker, {
    capture: baseCapture,
    ai: voiceAi,
    tracker: { kind: "gitlab", baseUrl: GITLAB, token: "test", projectId: "acme/web" },
  });
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html#voice`);
  const voice = options.getByRole("group", { name: "Where your voice becomes text" });
  const writer = options.getByRole("group", { name: "Who writes the issue?" });
  await expect(writer).toBeVisible();

  await voice.getByRole("button", { name: /^A speech server on this computer/ }).click();
  await expect(options.getByLabel("Server address")).toHaveValue("http://localhost:8000/v1");
  await check(options, "voice: a speech server on this computer");
  await voice.getByRole("button", { name: /^A cloud API/ }).click();
  await expect(options.getByLabel("Endpoint URL")).toHaveValue("https://api.openai.com/v1");
  await check(options, "voice: a cloud API");
  await voice.getByRole("button", { name: /^In your browser/ }).click();
  await expect(options.getByText("Whisper tiny installed")).toBeVisible();

  await expect(writer.getByRole("button", { name: /^In your browser/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await check(options, "writer: in your browser");
  await writer.getByRole("button", { name: /^A model server on this computer/ }).click();
  await expect(options.getByLabel("Server address")).toHaveValue("http://localhost:11434/v1");
  await check(options, "writer: a model server on this computer");
  await writer.getByRole("button", { name: /^A cloud AI API/ }).click();
  await expect(options.getByLabel("Endpoint URL")).toHaveValue("https://openrouter.ai/api/v1");
  await check(options, "writer: a cloud AI API");

  await writer.getByRole("button", { name: /^Your AI agent/ }).click();
  await expect(options.getByText("Not set up yet")).toBeVisible();
  await check(options, "agent: not set up yet");

  await options.getByRole("button", { name: "Make a new code" }).click();
  const newCode = options.getByRole("group", { name: "Make a new pairing code?" });
  await expect(newCode.getByRole("button", { name: "Make a new code" })).toBeFocused();
  await check(options, "agent: new code confirmation");
  await newCode.getByRole("button", { name: "Keep this code" }).click();
  await expect(options.getByRole("button", { name: "Make a new code" })).toBeFocused();

  // What the side panel does when its connector answers: mark the code paired, publish the link.
  await options.evaluate(async () => {
    const key = "speqify-settings-v2";
    const blob = JSON.parse((await chrome.storage.local.get(key))[key] as string);
    blob.state.ai.agent.paired = true;
    await chrome.storage.local.set({ [key]: JSON.stringify(blob) });
    await chrome.storage.session.set({
      "speqify-agent-link": {
        link: { kind: "connected", client: "claude-code 2.1.0", connector: "0.1.0" },
        waiting: 2,
        at: Date.now(),
      },
    });
  });
  await expect(options.getByText("Connected to Claude Code")).toBeVisible();
  await expect(options.getByText("2 captures are waiting for it.")).toBeVisible();
  await check(options, "agent: connected");

  await options.getByRole("switch", { name: "Create issues without asking me" }).click();
  const autoCreate = options.getByRole("group", { name: "Create issues without a review?" });
  await expect(autoCreate.getByRole("button", { name: "Turn on" })).toBeFocused();
  await check(options, "agent: create without review confirmation");
  await autoCreate.getByRole("button", { name: "Cancel" }).click();
  await expect(
    options.getByRole("switch", { name: "Create issues without asking me" }),
  ).toHaveAttribute("aria-checked", "false");

  await options.getByText("Advanced", { exact: true }).click();
  await expect(options.getByLabel("Connector port")).toBeVisible();
  await check(options, "agent: help with Advanced open");
});
