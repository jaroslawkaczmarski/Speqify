import {
  test as base,
  chromium,
  expect,
  type BrowserContext,
  type Page,
  type Worker,
} from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { VOICE_FINDER, packFile } from "../src/ai/speech-packs";

/** The `chrome` API inside the extension's service worker, as far as these helpers use it. */
declare const chrome: {
  storage: { local: { set(items: Record<string, unknown>): Promise<void> } };
  tabs: {
    query(filter: { url: string }): Promise<Array<{ id?: number }>>;
    update(tabId: number, props: { active: boolean }): Promise<unknown>;
  };
};

/** The built Chromium extension; `pnpm ext:build` makes it. */
export const EXTENSION_DIR = fileURLToPath(new URL("../.output/chrome-mv3/", import.meta.url));
/** The fixture server under a made-up host name: plain http on a host that isn't localhost
 *  makes the pages non-secure contexts, like an intranet or staging server. */
export const SITE = "http://fixture.speqify.test:8766";
/** The fixture pages' title, which the fake share picker selects. */
export const FIXTURE_TITLE = "Speqify fixture";

/** Capture defaults stored in settings; tests override what they need. */
export interface CaptureSettings {
  mode: "recording" | "screenshot";
  source: "area" | "element" | "tab" | "window";
  mic: boolean;
  cursor: boolean;
  repro: boolean;
  quality: "720" | "1080" | "1440";
  mask: boolean;
  maskSelectors: string;
}

export const baseCapture: CaptureSettings = {
  mode: "recording",
  source: "tab",
  mic: false,
  cursor: false,
  repro: true,
  quality: "720",
  mask: false,
  maskSelectors: "",
};

interface Fixtures {
  /** Extra Chromium flags for this test (e.g. a fake microphone file). */
  browserArgs: string[];
  context: BrowserContext;
  serviceWorker: Worker;
  extensionId: string;
}

export const test = base.extend<Fixtures>({
  browserArgs: [[], { option: true }],
  context: async ({ browserArgs }, use) => {
    const profile = mkdtempSync(join(tmpdir(), "speqify-e2e-"));
    const context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      headless: true,
      // Playwright turns the back/forward cache off; users have it on.
      ignoreDefaultArgs: ["--disable-back-forward-cache"],
      viewport: { width: 1000, height: 700 },
      args: [
        `--disable-extensions-except=${EXTENSION_DIR}`,
        `--load-extension=${EXTENSION_DIR}`,
        // Screen sharing without a picker: share the tab with the fixture's title.
        `--auto-select-tab-capture-source-by-title=${FIXTURE_TITLE}`,
        "--auto-accept-this-tab-capture",
        "--use-fake-ui-for-media-stream",
        // In the container, tab capture can't start a video source; Chromium's fake capture
        // device stands in. So recorded frames aren't the page: check pixels on screenshots.
        "--use-fake-device-for-media-stream",
        "--host-resolver-rules=MAP fixture.speqify.test 127.0.0.1",
        ...browserArgs,
      ],
    });
    await use(context);
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  },
  serviceWorker: async ({ context }, use) => {
    const [existing] = context.serviceWorkers();
    await use(existing ?? (await context.waitForEvent("serviceworker")));
  },
  extensionId: async ({ serviceWorker }, use) => {
    await use(new URL(serviceWorker.url()).host);
  },
});

export { expect };

/** Store Speqify's settings the way the extension persists them. `version` is the one that wrote
 *  them: 3 is today's. */
export async function saveSettings(
  serviceWorker: Worker,
  state: {
    capture: CaptureSettings;
    ai?: Record<string, unknown>;
    tracker?: unknown;
    onboarded?: boolean;
  },
  version = 3,
): Promise<void> {
  const blob = JSON.stringify({ state: { onboarded: true, tracker: null, ...state }, version });
  await serviceWorker.evaluate((s) => chrome.storage.local.set({ "speqify-settings-v2": s }), blob);
}

/** Settings with a speech model downloaded: needs `pretendSpeech`, or the real download. */
export const voiceReady = { voiceLang: "en", speechPacks: ["en-ru-uk"] };

/** Answer for the speech model, so a test decides what a note says and when. Without `transcribe`
 *  the model only looks downloaded. Call it before the extension's pages open. */
export async function pretendSpeech(
  context: BrowserContext,
  serviceWorker: Worker,
  transcribe: () => string | Promise<string> = () => "",
): Promise<void> {
  const files = [VOICE_FINDER.url, ...voiceReady.speechPacks.map((id) => packFile(id).url)];
  await serviceWorker.evaluate(async (urls) => {
    const cache = await caches.open("speqify-speech");
    for (const url of urls) await cache.put(url, new Response(""));
  }, files);
  await context.exposeFunction("speqifyTestTranscribe", transcribe);
  await context.addInitScript(() => {
    if (location.protocol !== "chrome-extension:") return;
    const page = globalThis as unknown as { speqifyTestTranscribe: () => Promise<string> };
    /** Speaks src/ai/speech-worker.ts's protocol. */
    class SpeechWorker {
      onmessage: ((e: { data: unknown }) => void) | null = null;
      postMessage({ id, method }: { id: number; method: string }) {
        const heard = async () =>
          method === "finish"
            ? { text: await page.speqifyTestTranscribe(), spoken: true }
            : undefined;
        void heard().then((heard) => this.onmessage?.({ data: { id, heard } }));
      }
      terminate() {}
    }
    const RealWorker = globalThis.Worker;
    globalThis.Worker = function (url: string | URL, options?: WorkerOptions) {
      return String(url).includes("speech-worker")
        ? new SpeechWorker()
        : new RealWorker(url, options);
    } as unknown as typeof Worker;
  });
}

/** Open the fixture page and the side panel (as a tab), with the fixture as the active tab. */
export async function openPageAndPanel(
  context: BrowserContext,
  serviceWorker: Worker,
  extensionId: string,
  path = "/index.html",
): Promise<{ page: Page; panel: Page }> {
  const page = await context.newPage();
  await page.goto(`${SITE}${path}`);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await activateFixture(serviceWorker);
  // Highlights only paint in a visible page, as in real use where the captured tab is on screen.
  await page.bringToFront();
  return { page, panel };
}

/** Make the fixture tab the active one, which is the tab Speqify captures. */
export async function activateFixture(serviceWorker: Worker): Promise<void> {
  await serviceWorker.evaluate(async (site) => {
    const [tab] = await chrome.tabs.query({ url: `${site}/*` });
    if (tab?.id != null) await chrome.tabs.update(tab.id, { active: true });
  }, SITE);
}

/** Start a recording from the panel and wait until it runs. */
export async function startRecording(panel: Page): Promise<void> {
  await panel.getByRole("button", { name: /Start recording/ }).click();
  await panel.getByRole("button", { name: /Stop/ }).first().waitFor({ timeout: 15_000 });
}

/** Stop the recording and wait for the Review screen. */
export async function stopRecording(panel: Page): Promise<void> {
  await panel.getByRole("button", { name: /Stop/ }).first().click();
  await panel.getByRole("button", { name: /Copy as prompt/ }).waitFor({ timeout: 60_000 });
}

/** The reproduction steps listed under "Captured context" on the Review screen. */
export async function capturedSteps(panel: Page): Promise<string[]> {
  await panel.getByRole("button", { name: /Captured context/ }).click();
  const items = await panel.locator("ol li").allTextContents();
  return items.map((s) => s.replace(/^\d+:\d\d/, "")); // drop the "0:03" timestamp
}

/** Count pixels of the mask's highlight colour (#a8a29e) in an image (data URL). */
export async function highlightPixels(panel: Page, dataUrl: string): Promise<number> {
  return panel.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let n = 0;
    for (let i = 0; i < data.length; i += 4) {
      const near = (v: number, t: number) => Math.abs(v - t) <= 10; // JPEG shifts colours a little
      if (near(data[i]!, 168) && near(data[i + 1]!, 162) && near(data[i + 2]!, 158)) n++;
    }
    return n;
  }, dataUrl);
}
