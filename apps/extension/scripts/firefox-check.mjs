// Checks the Firefox build in a real Firefox over WebDriver BiDi. Run it by hand before a
// release, on the host (the container has no Firefox), after building in the container:
//
//   podman compose run --rm shell bash -lc "corepack pnpm ext:build:firefox"
//   node apps/extension/scripts/firefox-check.mjs [--phases shot,settings,local] [--headed] [--quick]
//
// Phases:
//   shot      screenshot + voice note with a stand-in speech model, AI endpoint and GitLab: the
//             personal-data blur on the page, the screenshot upload, the created issue.
//   settings  Downloading the Polish speech model (~40 MB from Hugging Face) in Settings →
//             Voice & AI works and asks Firefox for persistent storage.
//   local     a Polish voice note with that model and the drafting model in the browser (downloads
//             ~0.6 GB more). Times the first run (which also downloads and loads the drafting
//             model) and a second one, and checks that the panel never asks for persistent
//             storage. With --quick the 8-bit drafting model writes (Settings' "Quicker drafts").
//
// No dependencies: Node 22.18+ and Firefox 140+ on PATH. The voice clip is the Polish
// Multilingual LibriSpeech utterance e2e/voice.spec.ts uses, fetched at run time. Screenshots,
// uploads and report.json go to apps/extension/.output/firefox-check/.
//
// Things this harness works around (Firefox 161, 2026-12):
// - Snap Firefox can't read /tmp or hidden folders, so the profile and a copy of the build
//   live in a temporary folder in your home directory, removed afterwards.
// - BiDi doesn't list the sidebar's page, so the panel opens as a tab, moved to its own window,
//   and its "last focused window's active tab" query is pointed at the page under test.
// - Firefox's fake microphone is a tone; the local phase feeds the panel the speech clip.
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { VOICE_FINDER, packFile } from "../src/ai/speech-packs.ts";

const { values: opts } = parseArgs({
  options: {
    phases: { type: "string", default: "shot,settings,local" },
    headed: { type: "boolean", default: false },
    quick: { type: "boolean", default: false },
    "limit-min": { type: "string", default: "25" },
    keep: { type: "boolean", default: false },
  },
});
const PHASES = opts.phases.split(",").map((p) => p.trim());
const LIMIT_MS = Number(opts["limit-min"]) * 60_000;
const EXT_DIR = fileURLToPath(new URL("../.output/firefox-mv3/", import.meta.url));
const OUT = fileURLToPath(new URL("../.output/firefox-check/", import.meta.url));
const GECKO_ID = "speqify@8cells.dev";
const UUID = "3b1f5d9e-7c2a-4e8b-9f10-5a6c7d8e9f01";
const SIDEPANEL = `moz-extension://${UUID}/sidepanel.html`;
const CLIP_ROWS =
  "https://datasets-server.huggingface.co/rows?dataset=facebook/multilingual_librispeech&config=polish&split=test&offset=0&length=1";

const SPEECH_PACK = "pl-cs-sk";
const SPEECH_FILES = [VOICE_FINDER.url, packFile(SPEECH_PACK).url];
/** What the stand-in speech model hears. */
const NOTE = "When I click Save on the customer form nothing happens.";

/** Whether text reads as Polish: its letters or its most common short words. */
function polish(text) {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  const common = ["i", "w", "na", "nie", "się", "jest", "z", "do", "po", "że", "oraz", "jak"];
  return /[ąćęłńóśźż]/i.test(text) || words.filter((w) => common.includes(w)).length >= 3;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (...a) => console.error(new Date().toISOString().slice(11, 19), ...a);
const checks = {};
const check = (name, pass, detail) => {
  checks[name] = { pass: Boolean(pass), ...(detail === undefined ? {} : { detail }) };
  log(pass ? "PASS" : "FAIL", name, detail === undefined ? "" : JSON.stringify(detail));
};

// ---------------------------------------------------------------------------------------------
// Stand-ins: the page under test, an OpenAI-compatible endpoint and a self-hosted GitLab.

const FIXTURE = `<!doctype html><html><head><meta charset="utf-8"><title>Speqify fixture</title></head>
<body style="font:16px sans-serif;padding:24px">
<h1>Customer form</h1>
<label>Full name <input id="name" value="Maria Lopez"></label><br><br>
<label>Email <input id="email" type="email" value="maria@example.com"></label><br><br>
<label>Notes <input id="plain" value="plain text"></label><br><br>
<label for="f9">Phone number</label> <input id="f9" value="600 700 800"><br><br>
<label>Microphone <select id="mic"><option>Built-in microphone</option></select></label><br><br>
<button id="save">Save</button> <a id="next" href="/page2.html">Next page</a>
<script>
console.error("fixture: save handler missing");
fetch("/api/missing").catch(() => {});
document.getElementById("save").addEventListener("click", () => {
  console.error("fixture: Save clicked, nothing happened");
  fetch("/api/save", { method: "POST", body: "{}" }).catch(() => {});
});
</script></body></html>`;
// Fields the blur must hide, and fields it must leave alone.
const BLURRED = ["name", "email", "f9"];
const VISIBLE = ["plain", "mic"];
const GITLAB_LABELS = ["bug", "frontend", "needs-triage"];
const TICKET = {
  title: "Save button on the customer form does nothing",
  description: "Clicking Save on the customer form shows no confirmation and stores nothing.",
  type: "bug",
  labels: ["Bug", "forms"],
};

const requests = [];
let clip = null;
async function fetchClip() {
  if (clip) return clip;
  const rows = await (await fetch(CLIP_ROWS)).json();
  clip = Buffer.from(await (await fetch(rows.rows[0].row.audio[0].src)).arrayBuffer());
  return clip;
}

function startStub() {
  const server = createServer(async (req, res) => {
    const reply = (code, body, type = "application/json") => {
      const data = Buffer.isBuffer(body)
        ? body
        : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
      res.writeHead(code, {
        "content-type": type,
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "*",
        "content-length": data.length,
      });
      res.end(data);
    };
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const path = req.url ?? "/";
    if (req.method === "OPTIONS") return reply(204, "");
    if (req.method === "GET") {
      if (path.startsWith("/fixture.html")) return reply(200, FIXTURE, "text/html; charset=utf-8");
      if (path.startsWith("/page2.html"))
        return reply(200, "<!doctype html><title>Page 2</title><h1>Second page</h1>", "text/html");
      if (path.startsWith("/clip")) return reply(200, await fetchClip(), "audio/ogg");
      if (/\/api\/v4\/projects\/[^/]+\/labels/.test(path)) {
        requests.push({ method: "GET", path });
        return reply(
          200,
          GITLAB_LABELS.map((name, i) => ({ id: i + 1, name })),
        );
      }
      return reply(404, { message: "404 Not Found" });
    }
    const rec = { method: req.method, path, bytes: body.length };
    requests.push(rec);
    if (path.endsWith("/chat/completions")) {
      const msgs = JSON.parse(body.toString() || "{}").messages ?? [];
      rec.system = String(msgs.find((m) => m.role === "system")?.content ?? "");
      return reply(200, {
        choices: [{ message: { role: "assistant", content: JSON.stringify(TICKET) } }],
      });
    }
    if (path.endsWith("/uploads")) {
      const boundary = body.subarray(0, body.indexOf("\r\n"));
      const head = body.subarray(0, body.indexOf("\r\n\r\n")).toString();
      const name = /filename="([^"]+)"/.exec(head)?.[1] ?? "upload.bin";
      const start = body.indexOf("\r\n\r\n") + 4;
      const end = body.indexOf(Buffer.concat([Buffer.from("\r\n"), boundary]), start);
      rec.file = name;
      writeFileSync(join(OUT, `upload-${name}`), body.subarray(start, end));
      return reply(201, {
        markdown: `![${name}](/uploads/abc/${name})`,
        url: `/uploads/abc/${name}`,
      });
    }
    if (path.includes("/api/v4/")) {
      rec.json = JSON.parse(body.toString() || "{}");
      return reply(201, { id: 4242, iid: 42, web_url: "http://127.0.0.1/qa/ff/-/issues/42" });
    }
    return reply(404, { message: "404 Not Found" });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

// ---------------------------------------------------------------------------------------------
// Firefox over WebDriver BiDi.

function launchFirefox(profile) {
  writeFileSync(
    join(profile, "user.js"),
    [
      ["extensions.webextensions.uuids", JSON.stringify({ [GECKO_ID]: UUID })],
      ["browser.shell.checkDefaultBrowser", false],
      ["datareporting.policy.dataSubmissionEnabled", false],
      ["toolkit.telemetry.reportingpolicy.firstRun", false],
      ["media.navigator.streams.fake", true],
      ["media.navigator.permission.disabled", true],
      ["media.autoplay.default", 0],
      ["media.autoplay.blocking_policy", 0],
      ["dom.min_background_timeout_value", 4],
      ["dom.timeout.enable_budget_timer_throttling", false],
    ]
      .map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`)
      .join("\n"),
  );
  const args = [
    "--no-remote",
    "--remote-allow-system-access",
    "--profile",
    profile,
    "--remote-debugging-port=0",
  ];
  if (!opts.headed) args.unshift("--headless");
  const ff = spawn("firefox", args, {
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" },
  });
  const url = new Promise((resolve, reject) => {
    ff.stderr.on("data", (d) => {
      const m = /WebDriver BiDi listening on (ws:\/\/\S+)/.exec(String(d));
      if (m) resolve(m[1]);
    });
    ff.on("exit", (code) => reject(new Error(`Firefox exited (${code}) before BiDi started`)));
    setTimeout(() => reject(new Error("Firefox didn't start WebDriver BiDi in 60 s")), 60_000);
  });
  return { ff, url };
}

async function connect(wsUrl) {
  const ws = new WebSocket(`${wsUrl}/session`);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.type === "error") p.reject(new Error(`${m.error}: ${m.message}`));
    else p.resolve(m.result);
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const i = ++id;
      pending.set(i, { resolve, reject });
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  const evaluate = async (context, expression) => {
    const res = await send("script.evaluate", {
      expression,
      target: { context },
      awaitPromise: true,
    });
    if (res.type === "exception") throw new Error(`script failed: ${res.exceptionDetails?.text}`);
    return res.result?.value;
  };
  return { ws, send, evaluate };
}

// ---------------------------------------------------------------------------------------------

async function main() {
  mkdirSync(OUT, { recursive: true });
  const work = mkdtempSync(join(homedir(), "speqify-firefox-check-"));
  const report = { phases: PHASES, checks };
  const stub = await startStub();
  const STUB = `http://127.0.0.1:${stub.address().port}`;
  let ff;
  let bidi;
  try {
    const ext = join(work, "extension");
    cpSync(EXT_DIR, ext, { recursive: true });
    const profile = join(work, "profile");
    mkdirSync(profile);
    const launched = launchFirefox(profile);
    ff = launched.ff;
    bidi = await connect(await launched.url);
    const { send, evaluate } = bidi;
    await send("session.new", { capabilities: {} });
    report.firefox = (await send("session.status")).message;
    await send("webExtension.install", { extensionData: { type: "path", path: ext } });

    const page = (await send("browsingContext.getTree", {})).contexts[0].context;
    await send("browsingContext.navigate", {
      context: page,
      url: `${STUB}/fixture.html`,
      wait: "complete",
    });
    const chromeCtx = (await send("browsingContext.getTree", { "moz:scope": "chrome" })).contexts[0]
      .context;
    const inChrome = (expr) => evaluate(chromeCtx, expr);
    const systemTab = (url, selected) =>
      inChrome(
        `(() => { const t = gBrowser.addTab(${JSON.stringify(url)}, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(), inBackground: ${!selected} }); ${selected ? "gBrowser.selectedTab = t;" : ""} return 1; })()`,
      );
    const findContext = async (part) =>
      (await send("browsingContext.getTree", {})).contexts.find((c) => c.url.includes(part))
        ?.context;
    // Doorhanger prompts open in any window, by id (e.g. "persistent-storage").
    const prompts = () =>
      inChrome(
        `(() => { const ids = []; for (const w of Services.wm.getEnumerator("navigator:browser")) ids.push(...(w.PopupNotifications._currentNotifications || []).map((n) => n.id)); return ids.join(","); })()`,
      );

    // The panel: a tab in its own window, so the page stays its window's active tab.
    await systemTab(SIDEPANEL, false);
    await sleep(3000);
    await inChrome(
      `gBrowser.replaceTabWithWindow(gBrowser.tabs.find((t) => t.linkedBrowser.currentURI.spec.includes("sidepanel.html"))); 1`,
    );
    await sleep(4000);
    const panel = await findContext("sidepanel.html");
    if (!panel) throw new Error("the panel page isn't reachable");
    const P = (expr) => evaluate(panel, expr);
    const shot = async (context, name) => {
      const { data } = await send("browsingContext.captureScreenshot", { context });
      writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, "base64"));
    };
    const buttonExpr = (label) =>
      `[...document.querySelectorAll("button")].find((b) => b.innerText.includes(${JSON.stringify(label)}) && !b.disabled)`;
    const click = (label, ctx = panel) =>
      evaluate(
        ctx,
        `(() => { const b = ${buttonExpr(label)}; if (!b) return false; b.click(); return true; })()`,
      );
    // A trusted click, for APIs that need user activation.
    const realClick = async (label, ctx) => {
      const at = await evaluate(
        ctx,
        `(() => { const b = ${buttonExpr(label)}; if (!b) return null; b.scrollIntoView({ block: "center" }); const r = b.getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)].join(","); })()`,
      );
      if (!at) return false;
      const [x, y] = at.split(",").map(Number);
      await send("input.performActions", {
        context: ctx,
        actions: [
          {
            type: "pointer",
            id: "mouse",
            parameters: { pointerType: "mouse" },
            actions: [
              { type: "pointerMove", x, y },
              { type: "pointerDown", button: 0 },
              { type: "pointerUp", button: 0 },
            ],
          },
        ],
      });
      return true;
    };
    const waitFor = async (expr, ms, ctx = panel) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        if (await evaluate(ctx, expr)) return (Date.now() - t0) / 1000;
        await sleep(500);
      }
      return null;
    };
    const hasButton = (label) => `!!${buttonExpr(label)}`;
    const inReview = "!!document.querySelector('textarea')";
    const saveSettings = async (state) => {
      await P(
        `browser.storage.local.set({ "speqify-settings-v2": ${JSON.stringify(JSON.stringify({ state, version: 3 }))} }).then(() => 1)`,
      );
    };
    const reloadPanel = async () => {
      await P("location.reload(); 1");
      await sleep(3000);
      await P(
        `(() => { const q = browser.tabs.query.bind(browser.tabs); browser.tabs.query = (info) => info && info.lastFocusedWindow ? q({ active: true, url: "http://127.0.0.1/*" }) : q(info); return 1; })()`,
      );
    };
    const tracker = {
      kind: "gitlab",
      baseUrl: STUB,
      token: "stub-token-not-real",
      projectId: "qa/ff",
    };
    const capture = {
      mode: "screenshot",
      source: "tab",
      mic: true,
      cursor: false,
      repro: true,
      quality: "1080",
      mask: true,
      maskSelectors: "",
    };
    const aiBase = {
      voiceLang: "pl",
      speechPacks: [],
      localTier: "light",
      translateTo: "off",
      autoLabels: true,
    };

    if (PHASES.includes("shot")) {
      const s = (report.shot = {});
      await saveSettings({
        onboarded: true,
        tracker,
        capture,
        ai: {
          ...aiBase,
          speechPacks: [SPEECH_PACK],
          draftWriter: "cloud",
          draftCloud: {
            preset: "custom",
            endpoint: `${STUB}/v1`,
            apiKey: "",
            model: "stub-model",
          },
          llmDownloaded: false,
        },
      });
      // Settings keep only the speech models that are in the cache.
      await P(
        `caches.open("speqify-speech").then((c) => Promise.all(${JSON.stringify(SPEECH_FILES)}.map((f) => c.put(f, new Response(""))))).then(() => 1)`,
      );
      await reloadPanel();
      await P(`(() => {
        const W = window.Worker;
        window.Worker = function (url, options) {
          if (!String(url).includes("speech-worker")) return new W(url, options);
          const worker = {
            terminate() {},
            postMessage({ id, method }) {
              const heard = method === "finish" ? { text: ${JSON.stringify(NOTE)}, spoken: true } : undefined;
              setTimeout(() => worker.onmessage({ data: { id, heard } }));
            },
          };
          return worker;
        };
        return 1; })()`);
      // The page is masked only while the screenshot is taken: note every filter each field gets.
      await evaluate(
        page,
        `(() => { window.__filters = {}; const ids = ${JSON.stringify([...BLURRED, ...VISIBLE])}; setInterval(() => { for (const id of ids) { const f = getComputedStyle(document.getElementById(id)).filter; (window.__filters[id] ??= []).includes(f) || window.__filters[id].push(f); } }, 10); return 1; })()`,
      );
      await click("One still frame");
      await sleep(500);
      await click("Take screenshot");
      s.voiceNoteAfter = await waitFor(hasButton("Stop & draft"), 15_000);
      s.filters = await evaluate(page, "JSON.stringify(window.__filters)").then(JSON.parse);
      check(
        "shot: personal fields blurred (type, label text), others visible",
        BLURRED.every((id) => s.filters[id].some((f) => f.includes("blur"))) &&
          VISIBLE.every((id) => s.filters[id].every((f) => f === "none")),
        s.filters,
      );
      await sleep(3000);
      await click("Stop & draft");
      s.reviewAfter = await waitFor(inReview, 30_000);
      await shot(panel, "shot-review");
      await click("Create issue");
      const t0 = Date.now();
      while (Date.now() - t0 < 15_000 && !requests.some((r) => r.json?.title)) await sleep(500);
      await shot(panel, "shot-submitted");
      const issue = requests.find((r) => r.json?.title)?.json;
      const upload = requests.find((r) => r.file);
      check("shot: review reached", s.reviewAfter !== null, s.reviewAfter);
      check("shot: issue created", Boolean(issue), issue?.title);
      check(
        "shot: screenshot uploaded and linked",
        Boolean(upload && issue?.description?.includes(upload.file)),
        upload?.file,
      );
      // The stand-in AI answers "Bug" and "forms"; the project only has "bug".
      const system = requests.find((r) => r.system)?.system ?? "";
      check(
        "shot: the draft keeps only labels the project has",
        issue?.labels === "bug",
        issue?.labels,
      );
      check(
        "shot: the prompt offers the project's labels",
        GITLAB_LABELS.every((l) => system.includes(JSON.stringify(l))),
        system.split("\n").find((l) => l.includes('"labels"')),
      );
      await P(`caches.delete("speqify-speech").then(() => 1)`);
    }

    // Settings, with Download pressed the way a person does it.
    const downloadSpeech = async () => {
      await systemTab(`moz-extension://${UUID}/options.html#voice`, true);
      await sleep(3000);
      const options = await findContext("options.html");
      const clicked = options ? await realClick("Download Polish speech model", options) : false;
      let seen = "";
      const t0 = Date.now();
      while (Date.now() - t0 < 10_000 && !seen.includes("persistent-storage")) {
        seen = await prompts();
        await sleep(250);
      }
      const installed = "document.body.innerText.includes('Polish speech model installed')";
      const readyAfter = clicked ? await waitFor(installed, 3 * 60_000, options) : null;
      if (options) await shot(options, "settings");
      await inChrome("gBrowser.removeTab(gBrowser.selectedTab); 1");
      return { clicked, prompts: seen, readyAfter };
    };

    if (PHASES.includes("settings")) {
      await saveSettings({
        onboarded: true,
        tracker,
        capture,
        ai: { ...aiBase, draftWriter: "browser", llmDownloaded: true },
      });
      const S = (report.settings = await downloadSpeech());
      check("settings: the speech model downloads", S.readyAfter !== null, S);
      check(
        "settings: Download asks Firefox for persistent storage",
        S.prompts.includes("persistent-storage"),
        S.prompts,
      );
    }

    if (PHASES.includes("local")) {
      const L = (report.local = {});
      await fetchClip();
      await saveSettings({
        onboarded: true,
        tracker,
        capture: { ...capture, mask: false },
        ai: {
          ...aiBase,
          speechPacks: [SPEECH_PACK],
          draftWriter: "browser",
          llmDownloaded: true,
          quickWriter: opts.quick,
          quickDownloaded: true,
        },
      });
      if (!PHASES.includes("settings")) L.speech = await downloadSpeech();
      await reloadPanel();
      L.gpu = await P("navigator.gpu ? 'navigator.gpu' : 'no navigator.gpu'");
      L.crossOriginIsolated = await P("String(self.crossOriginIsolated)");
      L.cores = await P("navigator.hardwareConcurrency");
      // The microphone plays the speech clip; persistent-storage requests are counted.
      await P(`(() => {
        window.__persist = 0;
        const md = navigator.mediaDevices;
        md.getUserMedia = async () => {
          const ctx = new AudioContext();
          await ctx.resume();
          const buf = await ctx.decodeAudioData(await (await fetch(${JSON.stringify(`${STUB}/clip`)})).arrayBuffer());
          const src = ctx.createBufferSource();
          src.buffer = buf;
          const dest = ctx.createMediaStreamDestination();
          src.connect(dest);
          src.start();
          return dest.stream;
        };
        const st = navigator.storage;
        const persist = st.persist.bind(st);
        st.persist = () => { window.__persist++; return persist(); };
        // What the drafting model was asked and what it answered, from the model worker.
        window.__generate = [];
        const W = window.Worker;
        window.Worker = class extends W {
          constructor(url, o) {
            super(url, o);
            const asks = new Map();
            const post = this.postMessage.bind(this);
            this.postMessage = (msg, t) => {
              if (msg && msg.method === "generate") asks.set(msg.id, (msg.payload.system + msg.payload.user).length);
              return post(msg, t);
            };
            this.addEventListener("message", (e) => {
              const d = e.data || {};
              if (asks.has(d.id) && (d.type === "result" || d.type === "error")) window.__generate.push({ promptChars: asks.get(d.id), answer: String(d.result ?? d.error).slice(0, 2000) });
            });
          }
        };
        return 1; })()`);
      const promptsSeen = new Set();
      const run = async (name) => {
        await click("One still frame");
        await sleep(500);
        await click("Take screenshot");
        if ((await waitFor(hasButton("Stop & draft"), 15_000)) === null)
          return { error: "no voice note" };
        await sleep(19_000); // the clip is about 18 s long
        await click("Stop & draft");
        const t0 = Date.now();
        let draftAt = null;
        let firstTextAt = null;
        while (Date.now() - t0 < LIMIT_MS) {
          for (const id of (await prompts()).split(",").filter(Boolean)) promptsSeen.add(id);
          if (await P(inReview)) break;
          if (
            draftAt === null &&
            (await P("document.body.innerText.includes('Title, description, type')"))
          )
            draftAt = Date.now();
          if (
            firstTextAt === null &&
            (await P("Boolean(document.querySelector('[aria-label=\"The draft so far\"]'))"))
          )
            firstTextAt = Date.now();
          await sleep(200);
        }
        const end = Date.now();
        const reached = await P(inReview);
        await shot(panel, `local-${name}`);
        const seconds = (ms) => Math.round(ms / 100) / 10;
        const result = {
          reached,
          transcribeSec: seconds((draftAt ?? end) - t0),
          firstTextSec: firstTextAt === null ? null : seconds(firstTextAt - t0),
          draftSec: draftAt === null ? null : seconds(end - draftAt),
          fields: JSON.parse(
            await P(
              "JSON.stringify([...document.querySelectorAll('input[type=text], input:not([type]), textarea')].map((e) => e.value).filter(Boolean))",
            ),
          ),
          model: JSON.parse(await P("JSON.stringify(window.__generate.pop() ?? null)")),
        };
        // When the model's answer isn't a usable ticket, Speqify keeps the note as it was: the
        // transcript as the description and its first 80 characters as the title.
        result.modelDraft = result.fields[0] !== result.fields[1]?.trim().slice(0, 80);
        result.draftLanguage = polish(`${result.fields[0]} ${result.fields[1]}`) ? "pl" : "other";
        await click("Discard");
        await sleep(1500);
        return result;
      };
      L.firstRun = await run("first");
      L.secondRun = await run("second");
      L.persistCalls = await P("window.__persist");
      L.prompts = [...promptsSeen];
      check("local: first run reached review", L.firstRun.reached, L.firstRun);
      check("local: second run reached review", L.secondRun.reached, L.secondRun);
      // The clip is Polish and Translate is off, so the draft stays in Polish.
      check(
        "local: the model's draft is in Polish, like the voice note",
        L.firstRun.modelDraft && L.firstRun.draftLanguage === "pl",
        { title: L.firstRun.fields?.[0], description: L.firstRun.fields?.[1] },
      );
      check(
        "local: panel never asked for persistent storage",
        L.persistCalls === 0 && !promptsSeen.has("persistent-storage"),
        {
          persistCalls: L.persistCalls,
          prompts: L.prompts,
        },
      );
    }
  } catch (e) {
    report.error = String(e?.stack ?? e);
    check("harness ran to the end", false, report.error);
  } finally {
    writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
    try {
      await bidi?.send("session.end");
    } catch {
      // Firefox may already be gone.
    }
    bidi?.ws.close();
    ff?.kill("SIGTERM");
    stub.close();
    await sleep(1000);
    if (!opts.keep) rmSync(work, { recursive: true, force: true });
  }
  const failed = Object.entries(checks).filter(([, c]) => !c.pass);
  console.log(JSON.stringify(report, null, 2));
  log(
    failed.length ? `${failed.length} check(s) failed` : "all checks passed",
    `· ${OUT}report.json`,
  );
  process.exitCode = failed.length ? 1 : 0;
}

await main();
