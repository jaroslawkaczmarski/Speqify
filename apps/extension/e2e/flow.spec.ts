import type { Page, Route, Worker } from "@playwright/test";
import {
  activateFixture,
  baseCapture,
  expect,
  openPageAndPanel,
  pretendSpeech,
  saveSettings,
  startRecording,
  stopRecording,
  test,
  voiceReady,
} from "./extension";

// What happens to a capture when things don't go straight from Start to "Issue created": it is
// cancelled, the panel closes, the tracker is slow, the model server is picky. The AI and the
// tracker are answered by the test.

/** The `chrome` API in the extension's own pages, as far as these tests use it. */
declare const chrome: {
  runtime: { sendMessage(msg: unknown): Promise<unknown> };
  storage: { local: { get(key: string): Promise<Record<string, unknown>> } };
};

const AI = "https://ai.speqify.test/v1";
const GITLAB = "https://gitlab.speqify.test";
const ISSUES = `${GITLAB}/api/v4/projects/*/issues`;

const endpoint = { preset: "custom", endpoint: AI, apiKey: "k", model: "m" };
const cloudAi = {
  ...voiceReady,
  draftWriter: "cloud",
  draftCloud: endpoint,
};
const tracker = { kind: "gitlab", baseUrl: GITLAB, token: "t", projectId: "acme/web" };

/** Requests the test answers when it wants to, in the order they came. */
function held<T = Route>() {
  const requests: T[] = [];
  const waiters: (() => void)[] = [];
  return {
    handler: (request: T) => {
      requests.push(request);
      waiters.splice(0).forEach((w) => w());
    },
    count: () => requests.length,
    nth: async (n: number): Promise<T> => {
      while (requests.length <= n) await new Promise<void>((r) => waiters.push(r));
      return requests[n]!;
    },
  };
}

const draftAnswer = (title: string, more: Record<string, unknown> = {}) => ({
  json: {
    choices: [
      {
        message: {
          content: JSON.stringify({
            type: "bug",
            title,
            description: `${title}.`,
            labels: [],
            priority: null,
            ...more,
          }),
        },
      },
    ],
  },
});
const created = {
  status: 201,
  json: { iid: 7, web_url: `${GITLAB}/acme/web/-/issues/7`, title: "Issue" },
};

/** Answer the tracker's reads and uploads, and nothing else. */
async function routeTracker(panel: Page) {
  await panel.route(`${GITLAB}/api/v4/projects/*/labels*`, (r) => r.fulfill({ json: [] }));
  await panel.route(`${GITLAB}/api/v4/projects/*/uploads`, (r) =>
    r.fulfill({ json: { markdown: "![file](/uploads/x/file)" } }),
  );
}

const title = (panel: Page) => panel.getByRole("textbox", { name: "Title" });
const home = (panel: Page) =>
  panel.getByRole("heading", { name: "What do you want to capture?" }).waitFor();
const drafts = (panel: Page) => panel.getByRole("button", { name: /^Drafts/ });

/** Take a screenshot of the fixture page; the microphone is on, so stop its voice note too. */
async function dictate(panel: Page, serviceWorker: Worker) {
  await activateFixture(serviceWorker);
  await panel.getByRole("button", { name: /Take screenshot/ }).click();
  await panel.getByRole("button", { name: /Stop & draft/ }).waitFor({ timeout: 15_000 });
  await panel.waitForTimeout(300);
  await panel.getByRole("button", { name: /Stop & draft/ }).click();
}

test("a cancelled capture keeps to itself, and waits in Drafts", async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  await saveSettings(serviceWorker, {
    capture: { ...baseCapture, mode: "screenshot", mic: true },
    ai: cloudAi,
  });
  const notes = held<(text: string) => void>();
  await pretendSpeech(context, serviceWorker, () => new Promise(notes.handler));
  const { panel } = await openPageAndPanel(context, serviceWorker, extensionId);
  await panel.route(`${AI}/chat/completions`, async (r) => {
    const first = r.request().postData()!.includes("the first note");
    await r.fulfill(draftAnswer(first ? "First capture" : "Second capture"));
  });

  await dictate(panel, serviceWorker);
  const first = await notes.nth(0);
  await panel.getByRole("button", { name: "Cancel" }).click();
  await expect(panel.getByText("The capture is in Drafts.")).toBeVisible();

  await dictate(panel, serviceWorker);
  const second = await notes.nth(1);
  // The first one's text comes late, while the second is waiting for its own.
  first("the first note");
  second("the second note");
  await expect(title(panel)).toHaveValue("Second capture");

  // The cancelled one drafts itself when it's opened again.
  await panel.getByRole("button", { name: "Discard" }).click();
  await home(panel);
  await expect(drafts(panel)).toHaveAccessibleName("Drafts (1)");
  await drafts(panel).click();
  await expect(panel.getByText("not drafted yet")).toBeVisible();
  await panel.getByRole("button", { name: /^Resume/ }).click();
  (await notes.nth(2))("the first note");
  await expect(title(panel)).toHaveValue("First capture");
});

test("closing the panel loses neither a recording nor an edit", async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  await saveSettings(serviceWorker, { capture: baseCapture });
  const { page, panel } = await openPageAndPanel(context, serviceWorker, extensionId);
  const reopen = async () => {
    const next = await context.newPage();
    await next.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    return next;
  };

  await startRecording(panel);
  await page.click("#go");
  await page.waitForTimeout(6500); // the page's steps are saved every five seconds
  await panel.close();

  const second = await reopen();
  await expect(second.getByText(/closed while it was recording/)).toBeVisible();
  await drafts(second).click();
  await second.getByRole("button", { name: /^Resume/ }).click();
  await second.getByRole("button", { name: /Screen recording/ }).click();
  const played = second.locator("dialog video");
  await expect
    .poll(() => played.evaluate((v: HTMLVideoElement) => v.videoWidth))
    .toBeGreaterThan(0);
  await second.keyboard.press("Escape");
  await second.getByRole("button", { name: /Captured context/ }).click();
  await expect(second.getByText('Click the "Go" button')).toBeVisible();

  await title(second).fill("Edited, then closed");
  await second.waitForTimeout(1200);
  await second.close();

  const third = await reopen();
  await drafts(third).click();
  await expect(third.getByText("Edited, then closed").first()).toBeVisible();
});

test("Cancel while sending", async ({ context, serviceWorker, extensionId }) => {
  await saveSettings(serviceWorker, { capture: baseCapture, tracker });
  const { panel } = await openPageAndPanel(context, serviceWorker, extensionId);
  await routeTracker(panel);
  const issues = held();
  await panel.route(ISSUES, issues.handler);
  await startRecording(panel);
  await panel.waitForTimeout(500); // stopped at once, there is no video yet to upload
  await stopRecording(panel);

  // Before the tracker is asked for the issue (the recording is still uploading): none is made.
  const uploads = held();
  await panel.route(`${GITLAB}/api/v4/projects/*/uploads`, uploads.handler);
  await panel.getByRole("button", { name: /Create issue/ }).click();
  await uploads.nth(0);
  await panel.getByRole("button", { name: "Cancel" }).click();
  await panel.getByRole("button", { name: /Create issue/ }).waitFor();
  expect(issues.count()).toBe(0);

  // Once it has been asked, Speqify waits for the answer and shows the issue there is.
  await panel.unroute(`${GITLAB}/api/v4/projects/*/uploads`, uploads.handler);
  await panel.getByRole("button", { name: /Create issue/ }).click();
  const asked = await issues.nth(0);
  await panel.getByRole("button", { name: "Cancel" }).click();
  await expect(panel.getByRole("heading", { name: "Stopping…" })).toBeVisible();
  await asked.fulfill(created);
  await expect(panel.getByRole("heading", { name: "Issue created" })).toBeVisible();
  expect(issues.count()).toBe(1);
  await panel.getByRole("button", { name: /Capture another/ }).click();
  await expect(drafts(panel)).toHaveAccessibleName("Drafts");
});

test("the Stop shortcut works from the page", async ({ context, serviceWorker, extensionId }) => {
  await saveSettings(serviceWorker, { capture: baseCapture });
  const { panel } = await openPageAndPanel(context, serviceWorker, extensionId);
  await startRecording(panel);
  await panel.waitForTimeout(500);
  // Playwright can't press a browser-level shortcut: send what the background sends for it.
  await serviceWorker.evaluate(() => chrome.runtime.sendMessage({ type: "SPEQIFY_STOP" }));
  await panel.getByRole("button", { name: /Copy as prompt/ }).waitFor();
});

test("a model server without structured output or pictures, and one that says no", async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  await saveSettings(serviceWorker, {
    capture: { ...baseCapture, mode: "screenshot", mic: true },
    ai: { ...cloudAi, sendPictures: true },
    tracker,
  });
  await pretendSpeech(context, serviceWorker, () => "A note.");
  const { panel } = await openPageAndPanel(context, serviceWorker, extensionId);
  await routeTracker(panel);
  type Body = {
    temperature?: number;
    response_format?: { type: string };
    messages: { content: string | { type: string }[] }[];
  };
  const asked: Body[] = [];
  await panel.route(`${AI}/chat/completions`, async (r) => {
    const body = r.request().postDataJSON() as Body;
    asked.push(body);
    // The way llama.cpp answers pictures when its model can't see.
    if (Array.isArray(body.messages[1]!.content))
      return r.fulfill({
        status: 500,
        json: { error: { message: "image input is not supported" } },
      });
    if (body.response_format)
      return r.fulfill({ status: 400, json: { error: { message: "no response_format here" } } });
    await r.fulfill(draftAnswer("Drafted anyway", { priority: "high" }));
  });
  await dictate(panel, serviceWorker);
  await expect(title(panel)).toHaveValue("Drafted anyway");
  await expect(panel.getByRole("combobox", { name: "Priority" })).toHaveValue("high");
  expect(asked.map((b) => b.response_format?.type)).toEqual([
    "json_schema",
    "json_schema",
    undefined,
  ]);
  expect(asked[0]!.temperature).toBeUndefined();
  // The user lets this model see the page: the screenshot goes along.
  expect(asked[0]!.messages[1]!.content).toMatchObject([{ type: "text" }, { type: "image_url" }]);

  await panel.getByRole("button", { name: "Discard" }).click();
  await panel.route(`${AI}/chat/completions`, (r) =>
    r.fulfill({ status: 401, json: { error: { message: "This key has expired" } } }),
  );
  await dictate(panel, serviceWorker);
  await expect(
    panel.getByText(/The issue wasn't drafted \(401.*\): This key has expired/),
  ).toBeVisible();
  await expect(title(panel)).toHaveValue("A note.");
});

test("another project, similar issues and a marked-up screenshot", async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  await saveSettings(serviceWorker, { capture: { ...baseCapture, mode: "screenshot" }, tracker });
  const { panel } = await openPageAndPanel(context, serviceWorker, extensionId);
  await routeTracker(panel);
  await panel.route(`${GITLAB}/api/v4/projects?*`, (r) =>
    r.fulfill({
      json: [{ path_with_namespace: "acme/web" }, { path_with_namespace: "acme/shop" }],
    }),
  );
  await panel.route(`${GITLAB}/api/v4/projects/*/issues?*`, (r) =>
    r.fulfill({
      json: [
        { iid: 3, title: "Checkout button does nothing", web_url: `${GITLAB}/i/3` },
        { iid: 4, title: "Change the logo", web_url: `${GITLAB}/i/4` },
      ],
    }),
  );
  await panel.getByRole("button", { name: /Take screenshot/ }).click();
  await title(panel).fill("Checkout button is dead");

  await panel.getByRole("button", { name: "Change", exact: true }).click();
  await panel.getByRole("radio", { name: /acme\/shop/ }).check();
  await panel.getByRole("button", { name: "Use this project" }).click();
  await expect(panel.getByText("acme/shop")).toBeVisible();

  await panel.getByRole("button", { name: "Look for similar issues" }).click();
  await expect(panel.getByRole("link", { name: "#3" })).toBeVisible();
  await expect(panel.getByRole("link", { name: "#4" })).toHaveCount(0);

  const shot = panel.getByRole("button", { name: "Open the screenshot" }).locator("img");
  const before = await shot.getAttribute("src");
  await panel.getByRole("button", { name: "Open the screenshot" }).click();
  await panel.getByRole("button", { name: "Mark up" }).click();
  await panel.getByRole("button", { name: "Blur" }).click();
  const canvas = panel.getByRole("img", { name: /Drag on it/ });
  const box = (await canvas.boundingBox())!;
  await panel.mouse.move(box.x + 5, box.y + 5);
  await panel.mouse.down();
  await panel.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.3, { steps: 4 });
  await panel.mouse.up();
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await panel.getByRole("button", { name: "Close" }).click();
  expect(await shot.getAttribute("src")).not.toBe(before);

  let sent = "";
  await panel.route(ISSUES, (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    sent = decodeURIComponent(r.request().url());
    return r.fulfill(created);
  });
  await panel.getByRole("button", { name: /Create issue/ }).click();
  await expect(panel.getByRole("heading", { name: "Issue created" })).toBeVisible();
  expect(sent).toContain("acme/shop");
});

test("a capture queued for the agent and written here instead is drafted once", async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  const capture = { ...baseCapture, mode: "screenshot" as const, mic: true };
  // The agent writes, and there is nothing to transcribe with yet.
  await saveSettings(serviceWorker, {
    capture,
    ai: { ...cloudAi, speechPacks: [], draftWriter: "agent" },
  });
  const { panel } = await openPageAndPanel(context, serviceWorker, extensionId);
  await dictate(panel, serviceWorker);
  await panel.getByRole("heading", { name: "Added to the agent’s queue" }).waitFor();
  await panel.close();

  await saveSettings(serviceWorker, { capture, ai: cloudAi });
  await pretendSpeech(context, serviceWorker, () => "A note.");
  const next = await context.newPage();
  let drafted = 0;
  await next.route(`${AI}/chat/completions`, (r) => r.fulfill(draftAnswer(`Draft ${++drafted}`)));
  await next.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  const open = async () => {
    await drafts(next).click();
    await next.getByRole("button", { name: /^Resume/ }).click();
  };
  await open();
  await expect(title(next)).toHaveValue("Draft 1");
  await title(next).fill("My own title");
  await next.keyboard.press("Escape");
  await home(next);
  await open();
  await expect(title(next)).toHaveValue("My own title");
  expect(drafted).toBe(1);
});

test("connecting a tracker: the project comes from a list", async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  await saveSettings(serviceWorker, { capture: baseCapture });
  const options = await context.newPage();
  await options.route(`${GITLAB}/api/v4/projects?*`, (r) =>
    r.request().headers()["private-token"] === "good"
      ? r.fulfill({
          json: [{ path_with_namespace: "acme/web" }, { path_with_namespace: "acme/shop" }],
        })
      : r.fulfill({ status: 401, json: { message: "401 Unauthorized" } }),
  );
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  const button = (name: string | RegExp) => options.getByRole("button", { name });
  await button(/GitLab Issues/).click();
  await options.getByLabel("Base URL").fill(GITLAB);
  await expect(button("Choose the project")).toBeDisabled();
  await options.getByLabel("Access token").fill("bad");
  await button("Choose the project").click();
  await expect(options.getByText(/401 Unauthorized/)).toBeVisible();
  await options.getByLabel("Access token").fill("good");
  await button("Choose the project").click();
  await options.getByRole("radio", { name: /acme\/shop/ }).check();
  await button(/^(Save|Connect)/)
    .last()
    .click();
  await expect(options.getByText("Connected")).toBeVisible();
  await expect(options.getByText("acme/shop")).toBeVisible();

  // Opened again, it still knows the project, and one the list doesn't have can be typed.
  await button("Configure").click();
  await expect(options.getByText("acme/shop").last()).toBeVisible();
  await button("Change the project").click();
  await options
    .getByRole("searchbox")
    .or(options.getByRole("textbox", { name: /Find/ }))
    .fill("other/group/app");
  await options.getByRole("radio", { name: /other\/group\/app/ }).check();
  await button(/^(Save|Connect)/)
    .last()
    .click();
  await expect(options.getByText("other/group/app")).toBeVisible();
});

test("a recording drawn on a canvas (click rings) keeps its frames", async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  await saveSettings(serviceWorker, { capture: { ...baseCapture, cursor: true } });
  const { panel } = await openPageAndPanel(context, serviceWorker, extensionId);
  await panel.bringToFront(); // as in real use: the side panel is on screen
  await activateFixture(serviceWorker);
  await startRecording(panel);
  await panel.bringToFront();
  await panel.waitForTimeout(3000);
  await stopRecording(panel);
  await panel.getByRole("button", { name: /Screen recording/ }).click();
  // Play it through and count the frames shown.
  const frames = await panel.locator("dialog video").evaluate(async (v: HTMLVideoElement) => {
    let n = 0;
    const count = () => {
      n++;
      v.requestVideoFrameCallback(count);
    };
    v.requestVideoFrameCallback(count);
    v.muted = true;
    v.currentTime = 0;
    await v.play();
    await new Promise((r) => (v.onended = r));
    return n;
  });
  expect(frames).toBeGreaterThan(30);
});

test("a note in another language than the chosen one", async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  const capture = { ...baseCapture, mode: "screenshot" as const, mic: true };
  await saveSettings(serviceWorker, { capture, ai: cloudAi });
  // The speech model gives no text for a language it wasn't asked for.
  let text = "";
  await pretendSpeech(context, serviceWorker, () => text);
  const { panel } = await openPageAndPanel(context, serviceWorker, extensionId);
  await panel.route(`${AI}/chat/completions`, (r) => r.fulfill(draftAnswer("Drafted later")));
  await dictate(panel, serviceWorker);
  await expect(panel.getByText(/expected English and couldn’t make out any/)).toBeVisible();
  await expect(title(panel)).toBeVisible();
  // The note is kept: with the right language chosen, it's heard again.
  await panel.keyboard.press("Escape");
  await drafts(panel).click();
  text = "A note.";
  await panel.getByRole("button", { name: /^Resume/ }).click();
  await expect(title(panel)).toHaveValue("Drafted later");
});

test("a note for the agent in another language, written by hand instead", async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  const capture = { ...baseCapture, mode: "screenshot" as const, mic: true };
  await saveSettings(serviceWorker, { capture, ai: { ...cloudAi, draftWriter: "agent" } });
  const notes = held<(text: string) => void>();
  await pretendSpeech(context, serviceWorker, () => new Promise(notes.handler));
  const { panel } = await openPageAndPanel(context, serviceWorker, extensionId);
  await dictate(panel, serviceWorker);
  const heard = await notes.nth(0);
  await panel.getByRole("button", { name: /Write it myself/ }).click();
  heard("");
  await expect(panel.getByText(/expected English and couldn’t make out any/)).toBeVisible();
  await expect(title(panel)).toBeVisible();
  // Left as it is, the note is heard again the next time.
  await panel.keyboard.press("Escape");
  await panel.getByRole("button", { name: /^Agent queue/ }).click({ timeout: 5000 });
  await panel.getByRole("button", { name: /^Resume/ }).click({ timeout: 5000 });
  (await notes.nth(1))("A note.");
  await expect(panel.getByText(/Waiting for the agent/).first()).toBeVisible();
});

/** Settings as they are stored after Speqify has read them. */
async function storedSettings(panel: Page) {
  const stored = await panel.evaluate(
    async () =>
      (await chrome.storage.local.get("speqify-settings-v2"))["speqify-settings-v2"] as string,
  );
  return JSON.parse(stored) as {
    version: number;
    state: { ai: Record<string, unknown>; tracker: { issueType: string } };
  };
}

test("settings from 0.9.0: voice moves to this computer, drafting stays", async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  const old = {
    voiceSource: "cloud",
    voiceLocalServer: { ...endpoint, apiKey: "voice-server-key", model: "whisper-1" },
    voiceCloud: { ...endpoint, apiKey: "voice-key", model: "gpt-transcribe" },
    draftWriter: "cloud",
    draftCloud: { ...endpoint, apiKey: "draft-key" },
    localTier: "large",
    speechDownloaded: true,
    llmDownloaded: true,
    detectedLang: "pl",
    translateTo: "de",
    autoLabels: false,
  };
  await saveSettings(serviceWorker, { capture: baseCapture, ai: old }, 2);
  const models = ["whisper-tiny", "Qwen3-1.7B-ONNX"].map((m) => `https://huggingface.co/x/${m}/y`);
  await serviceWorker.evaluate(async (urls) => {
    const cache = await caches.open("transformers-cache");
    for (const url of urls) await cache.put(url, new Response(""));
  }, models);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(panel.getByText(/no longer through a server or an API.*Polish/)).toBeVisible();
  const { version, state } = await storedSettings(panel);
  expect(version).toBe(3);
  expect(state.ai).toMatchObject({
    voiceLang: "pl",
    speechPacks: [],
    voiceBefore: "remote",
    draftWriter: "cloud",
    draftCloud: { apiKey: "draft-key" },
    localTier: "medium", // the same drafting model as "large", so it needs no download
    llmDownloaded: true,
    translateTo: "de",
    autoLabels: false,
  });
  expect(JSON.stringify(state)).not.toMatch(/voice-key|voice-server-key|voiceCloud|whisper-1/);
  // Whisper's files are gone, the drafting model's aren't.
  const kept = () =>
    serviceWorker.evaluate(async () =>
      (await (await caches.open("transformers-cache")).keys()).map((r) => r.url),
    );
  await expect.poll(kept).toEqual(models.slice(1));

  // Whisper on this computer: a new model to download.
  await panel.close();
  const local = { ...old, voiceSource: "browser", detectedLang: "auto" };
  await saveSettings(serviceWorker, { capture: baseCapture, ai: local }, 2);
  const next = await context.newPage();
  await next.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(next.getByText(/a new speech model.*English/)).toBeVisible();
});

test("settings from 0.7.0 move off the models that were shut down", async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  await saveSettings(
    serviceWorker,
    {
      capture: baseCapture,
      ai: {
        voiceSource: "browser",
        draftWriter: "cloud",
        draftCloud: {
          ...endpoint,
          endpoint: "https://openrouter.ai/api/v1",
          model: "anthropic/claude-3.5-haiku",
        },
      },
      tracker: {
        kind: "jira",
        site: "acme",
        email: "a@b.c",
        token: "t",
        projectKey: "WEB",
        issueType: "Task",
      },
    },
    1,
  );
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await home(panel);
  const { state } = await storedSettings(panel);
  expect(state.ai.draftCloud).toMatchObject({ model: "~anthropic/claude-haiku-latest" });
  expect(state.tracker.issueType).toBe("");
});
