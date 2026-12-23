import type { Page, Route, Worker } from "@playwright/test";
import {
  activateFixture,
  baseCapture,
  expect,
  openPageAndPanel,
  saveSettings,
  startRecording,
  stopRecording,
  test,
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
  voiceSource: "cloud",
  voiceCloud: endpoint,
  draftWriter: "cloud",
  draftCloud: endpoint,
};
const tracker = { kind: "gitlab", baseUrl: GITLAB, token: "t", projectId: "acme/web" };

/** Requests the test answers when it wants to, in the order they came. */
function held() {
  const routes: Route[] = [];
  const waiters: (() => void)[] = [];
  return {
    handler: (route: Route) => {
      routes.push(route);
      waiters.splice(0).forEach((w) => w());
    },
    count: () => routes.length,
    nth: async (n: number): Promise<Route> => {
      while (routes.length <= n) await new Promise<void>((r) => waiters.push(r));
      return routes[n]!;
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
  const { panel } = await openPageAndPanel(context, serviceWorker, extensionId);
  const transcriptions = held();
  await panel.route(`${AI}/audio/transcriptions`, transcriptions.handler);
  await panel.route(`${AI}/chat/completions`, async (r) => {
    const first = r.request().postData()!.includes("the first note");
    await r.fulfill(draftAnswer(first ? "First capture" : "Second capture"));
  });

  await dictate(panel, serviceWorker);
  const first = await transcriptions.nth(0);
  await panel.getByRole("button", { name: "Cancel" }).click();
  await expect(panel.getByText("The capture is in Drafts.")).toBeVisible();

  await dictate(panel, serviceWorker);
  const second = await transcriptions.nth(1);
  // The first one's answer comes late, while the second is waiting for its own. Its request was
  // aborted, so there may be nobody left to answer.
  await first.fulfill({ json: { text: "the first note" } }).catch(() => {});
  await second.fulfill({ json: { text: "the second note" } });
  await expect(title(panel)).toHaveValue("Second capture");

  // The cancelled one drafts itself when it's opened again.
  await panel.getByRole("button", { name: "Discard" }).click();
  await home(panel);
  await expect(drafts(panel)).toHaveAccessibleName("Drafts (1)");
  await drafts(panel).click();
  await expect(panel.getByText("not drafted yet")).toBeVisible();
  await panel.getByRole("button", { name: /^Resume/ }).click();
  await (await transcriptions.nth(2)).fulfill({ json: { text: "the first note" } });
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
  const { panel } = await openPageAndPanel(context, serviceWorker, extensionId);
  await routeTracker(panel);
  await panel.route(`${AI}/audio/transcriptions`, (r) => r.fulfill({ json: { text: "A note." } }));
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
    ai: { ...cloudAi, voiceCloud: { ...endpoint, apiKey: "" }, draftWriter: "agent" },
  });
  const { panel } = await openPageAndPanel(context, serviceWorker, extensionId);
  await dictate(panel, serviceWorker);
  await panel.getByRole("heading", { name: "Added to the agent’s queue" }).waitFor();
  await panel.close();

  await saveSettings(serviceWorker, { capture, ai: cloudAi });
  const next = await context.newPage();
  await next.route(`${AI}/audio/transcriptions`, (r) => r.fulfill({ json: { text: "A note." } }));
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

test("settings from 0.7.0 move off the models that were shut down", async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  await saveSettings(serviceWorker, {
    capture: baseCapture,
    ai: {
      ...cloudAi,
      voiceCloud: { ...endpoint, endpoint: "https://api.openai.com/v1", model: "whisper-1" },
      draftCloud: {
        ...endpoint,
        endpoint: "https://openrouter.ai/api/v1",
        model: "anthropic/claude-3.5-haiku",
      },
      voiceLocalServer: { ...endpoint, endpoint: "http://localhost:8080/v1", model: "whisper-1" },
    },
    tracker: {
      kind: "jira",
      site: "acme",
      email: "a@b.c",
      token: "t",
      projectKey: "WEB",
      issueType: "Task",
    },
  });
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await home(panel);
  const stored = await panel.evaluate(
    async () =>
      (await chrome.storage.local.get("speqify-settings-v2"))["speqify-settings-v2"] as string,
  );
  const { state } = JSON.parse(stored) as {
    state: { ai: Record<string, { model: string }>; tracker: { issueType: string } };
  };
  expect(state.ai.voiceCloud!.model).toBe("gpt-transcribe");
  expect(state.ai.draftCloud!.model).toBe("~anthropic/claude-haiku-latest");
  expect(state.ai.voiceLocalServer!.model).toBe("whisper-1"); // the user's own server
  expect(state.tracker.issueType).toBe("");
});
