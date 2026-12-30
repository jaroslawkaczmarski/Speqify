// Screenshots of the built extension for the landing's hero tour (src/Tour.tsx).
//
// Runs headed Chromium on the host, not in the container: only a headed browser records the
// real page in a tab capture (the container records Chromium's fake video source). The page
// is acme.html (made-up data) served under a made-up host; the AI and Jira calls are answered
// by the script, so the transcript and the draft below are what the slides show.
//
//   pnpm ext:build                            # in the container: apps/extension/.output/chrome-mv3
//   PLAYWRIGHT_CORE=<dir of playwright-core> CHROMIUM=<chrome binary> node shoot.mjs
//   python3 stitch.py                         # → ../../public/screenshots/tour-*.webp
//
// It opens two windows for about half a minute (the page and the panel as a popup window,
// since a side panel can't be driven) and writes <step>-page.png / <step>-panel.png to out/.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { VOICE_FINDER, packFile } from "../../../extension/src/ai/speech-packs.ts";

const { chromium } = await import(pathToFileURL(join(process.env.PLAYWRIGHT_CORE ?? "", "index.mjs")).href);
const HERE = new URL(".", import.meta.url).pathname;
const EXT = join(HERE, "../../../extension/.output/chrome-mv3");
const OUT = join(HERE, "out");
const SITE = "http://admin.acme.example";
const AI = "https://api.openai.com/v1";
const JIRA = "https://acme.atlassian.net";
const SCALE = Number(process.env.SCALE ?? 2);
const PAGE = { width: 880, height: 800 };
const PANEL = { width: 400, height: 800 };
const SPEECH_PACK = "en-ru-uk";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TRANSCRIPT =
  "I'm on Maria Lopez's customer page. I change her phone number and click Save. The button spins, then I get an error, and after a reload the old number is still there.";
const DRAFT = {
  title: "Changed phone number isn't saved",
  description: [
    "## What happened",
    "On the customer page for Maria Lopez (1042), changing the phone number and clicking Save shows \"Something went wrong\". After a reload the old number is still there.",
    "",
    "## Steps to reproduce",
    "1. Open Customers → Maria Lopez (1042).",
    "2. Change the phone number to +1 415 555 0199.",
    "3. Click Save.",
    "",
    "## Expected",
    "The new number is saved and shown after a reload.",
    "",
    "## Actual",
    "`PUT /api/customers/1042` returns HTTP 500 and the page throws `TypeError: Cannot read properties of undefined (reading 'id')`.",
  ].join("\n"),
  type: "bug",
  labels: ["bug", "customers"],
};

mkdirSync(OUT, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), "speqify-tour-"));
const context = await chromium.launchPersistentContext(profile, {
  executablePath: process.env.CHROMIUM,
  headless: false,
  viewport: PAGE,
  deviceScaleFactor: SCALE,
  ignoreDefaultArgs: ["--disable-back-forward-cache"],
  args: [
    `--disable-extensions-except=${EXT}`,
    `--load-extension=${EXT}`,
    "--auto-select-tab-capture-source-by-title=Acme Admin",
    "--auto-accept-this-tab-capture",
  ],
});

try {
  // The demo page, served from memory under a made-up host name.
  const html = readFileSync(join(HERE, "acme.html"));
  await context.route(`${SITE}/**`, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith("/api/"))
      return route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"internal"}' });
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
  });

  // The speech model: it "hears" the transcript when the script says so.
  let transcribed;
  let startTranscribing;
  const transcribing = new Promise((r) => (startTranscribing = r));
  await context.exposeFunction("tourTranscribe", () => {
    startTranscribing();
    return new Promise((r) => (transcribed = r));
  });
  await context.addInitScript(() => {
    if (!location.href.includes("sidepanel.html")) return;
    const RealWorker = globalThis.Worker;
    globalThis.Worker = function (url, options) {
      if (!String(url).includes("speech-worker")) return new RealWorker(url, options);
      const worker = {
        terminate() {},
        async postMessage({ id, method }) {
          const heard = method === "finish" ? { text: await globalThis.tourTranscribe(), spoken: true } : undefined;
          worker.onmessage({ data: { id, heard } });
        },
      };
      return worker;
    };
  });

  // Panel shims: it lives in a popup window here, not a side panel, so "the last focused
  // window" must mean the normal browser window; and the mic is a synthetic voice-like tone.
  await context.addInitScript(() => {
    if (!location.href.includes("sidepanel.html")) return;
    const pq = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (d) =>
      d && d.name === "microphone"
        ? Promise.resolve({ state: "granted", name: "microphone", onchange: null, addEventListener() {}, removeEventListener() {} })
        : pq(d);
    const { tabs } = globalThis.chrome;
    const q = tabs.query.bind(tabs);
    tabs.query = (info, ...rest) => {
      if (info && info.lastFocusedWindow) {
        const { lastFocusedWindow: _focused, ...restInfo } = info;
        return q({ ...restInfo, windowType: "normal" }, ...rest);
      }
      return q(info, ...rest);
    };
    const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => {
      if (!c || !c.audio || c.video) return gum(c);
      const ac = new AudioContext();
      const osc = ac.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.value = 140;
      const gain = ac.createGain();
      gain.gain.value = 0;
      const dest = ac.createMediaStreamDestination();
      osc.connect(gain).connect(dest);
      osc.start();
      setInterval(() => {
        const t = ac.currentTime;
        gain.gain.setTargetAtTime(Math.random() < 0.25 ? 0.02 : 0.2 + Math.random() * 0.6, t, 0.05);
        osc.frequency.setTargetAtTime(110 + Math.random() * 90, t, 0.05);
      }, 120);
      return dest.stream;
    };
  });

  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const extId = new URL(sw.url()).host;
  await sw.evaluate(async (blob) => globalThis.chrome.storage.local.set({ "speqify-settings-v2": blob }), JSON.stringify({
    state: {
      onboarded: true,
      capture: { mode: "recording", source: "tab", mic: true, cursor: true, repro: true, quality: "1080", mask: true, maskSelectors: "" },
      ai: {
        voiceLang: "en",
        speechPacks: [SPEECH_PACK],
        draftWriter: "cloud",
        draftCloud: { preset: "openai", endpoint: AI, apiKey: "sk-demo", model: "gpt-5-mini" },
        translateTo: "off",
        autoLabels: true,
      },
      tracker: { kind: "jira", site: "acme", email: "qa@acme.example", token: "demo", projectKey: "WEB", issueType: "Bug" },
    },
    version: 3,
  }));
  // The panel believes a speech model is downloaded when its files are in the cache.
  await sw.evaluate(async (urls) => {
    const cache = await caches.open("speqify-speech");
    for (const url of urls) await cache.put(url, new Response(""));
  }, [VOICE_FINDER.url, packFile(SPEECH_PACK).url]);

  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto(`${SITE}/customers/1042`);

  // The panel in its own popup window, sized like a side panel.
  const panelP = context.waitForEvent("page", (p) => p.url().includes("sidepanel.html"));
  await sw.evaluate(async (id) => {
    await globalThis.chrome.windows.create({ url: `chrome-extension://${id}/sidepanel.html`, type: "popup", width: 400, height: 860, left: 900, top: 0 });
  }, extId);
  const panel = await panelP;
  await panel.setViewportSize(PANEL);

  await panel.route(`${AI}/chat/completions`, (route) =>
    route.fulfill({
      json: {
        choices: [{ message: { content: JSON.stringify(DRAFT) } }],
      },
    }),
  );
  await panel.route(`${JIRA}/rest/api/3/label*`, (r) =>
    r.fulfill({ json: { values: ["bug", "customers", "frontend", "backend", "regression"], isLast: true } }),
  );
  const issue = {};
  issue.route = new Promise((r) => (issue.resolve = r));
  await panel.route(`${JIRA}/rest/api/3/issue`, (r) => issue.resolve(r));
  await panel.route(`${JIRA}/rest/api/3/issue/*/attachments`, (r) => r.fulfill({ json: [] }));

  const shoot = async (name) => {
    await page.screenshot({ path: join(OUT, `${name}-page.png`) });
    await panel.screenshot({ path: join(OUT, `${name}-panel.png`) });
    console.log("shot", name);
  };

  await page.bringToFront();
  await panel.getByRole("heading", { name: "What do you want to capture?" }).waitFor({ timeout: 20_000 });
  await sleep(600);
  await shoot("1-capture");

  await panel.getByRole("button", { name: /Start recording/ }).click();
  await panel.getByRole("button", { name: /Stop/ }).first().waitFor({ timeout: 20_000 });
  await page.bringToFront();
  await sleep(1500);
  await page.click("#phone");
  await page.keyboard.press("Control+A");
  await page.keyboard.type("+1 415 555 0199", { delay: 60 });
  await sleep(500);
  await page.click("#save");
  await sleep(3500);
  await shoot("2-recording");

  await panel.getByRole("button", { name: /Stop/ }).first().click();
  await transcribing;
  await sleep(800);
  await shoot("3-transcribing");
  transcribed(TRANSCRIPT);

  await panel.getByRole("button", { name: /Create issue/ }).waitFor({ timeout: 30_000 });
  await sleep(1200);
  await shoot("4-review");

  await panel.getByRole("button", { name: /Captured context/ }).click();
  await sleep(400);
  await panel.getByRole("button", { name: /Captured context/ }).scrollIntoViewIfNeeded();
  await panel.evaluate(() => {
    const el = [...document.querySelectorAll("button")].find((b) => /Captured context/.test(b.textContent ?? ""));
    el?.scrollIntoView({ block: "start" });
    let p = el?.parentElement;
    while (p && p.scrollHeight <= p.clientHeight) p = p.parentElement;
    p?.scrollBy(0, -10);
  });
  await sleep(500);
  await shoot("5-context");

  await panel.getByRole("button", { name: /Create issue/ }).click();
  const sending = await issue.route;
  await sending.fulfill({ status: 201, json: { id: "10428", key: "WEB-128", self: `${JIRA}/rest/api/3/issue/10428` } });
  await panel.getByText("Issue created").waitFor({ timeout: 20_000 });
  await sleep(800);
  await shoot("6-done");
} finally {
  await context.close();
  rmSync(profile, { recursive: true, force: true });
}
