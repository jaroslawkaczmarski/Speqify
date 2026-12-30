# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**Speqify** — a browser extension (MV3) that turns a screen recording + voice note into a
well-structured issue ticket and submits it straight to GitHub Issues / Jira / Linear / GitLab.
Users open a side panel (Alt+S), pick a capture source, record the screen while narrating, and AI
transcribes + drafts the ticket; the page context (console / network / errors / observed
reproduction steps / screenshot / picked element) is attached. **No backend, no accounts** —
tracker tokens and AI keys live only in `chrome.storage.local`.

**AI is local-first.** Speech-to-text always runs on-device: TinyASR as WebAssembly on the CPU, with
one ~35 MB model ("pack") per group of languages. The user picks the language they speak in
Settings (`ai.voiceLang`) and downloads its pack; there is no auto-detect, no server or cloud
option, and a language without a pack isn't supported (the note is typed). Drafting defaults to a
small Qwen3 instruct model (0.6B/1.7B ONNX) on Transformers.js / ONNX Runtime Web. Nothing
downloads until the user asks for it. `ai.draftWriter` (`browser | localServer | cloud | agent`)
picks what drafts; `localServer` and `cloud` are OpenAI-compatible endpoints the user supplies
(`/chat/completions`). In browser mode, drafting prefers **Chrome's built-in Gemini Nano** (Prompt API,
`src/ai/chrome-ai.ts`) when the browser reports it available and it speaks the note's and the
ticket's language (en, de, fr, es, ja), and otherwise the downloaded Qwen model;
`ai.browserWriter` (`auto | nano | qwen`) lets the user pick. There is no separate hosted
Anthropic/Google provider path — use OpenRouter for hosted Claude/Gemini.

**Agent mode** (`draftWriter: "agent"`, design in `docs/design/agent-mode/spec.md`): the user's
own AI agent writes the issues. Captures go to a queue (IndexedDB drafts with a `queue` field)
and are transcribed in the background; `apps/connector` (`speqify-mcp`, an MCP stdio server the
user adds to Claude Code / Codex / any MCP client) also listens on `127.0.0.1:47600`, and the open
side panel long-polls it (`src/agent/channel.ts`, pairing code + extension-origin check) to answer
`list_bugs` / `get_bug` / `submit_issue` (`src/agent/host.ts`, `report.ts`). Speqify, not the
agent, creates the issue with its own tracker adapters; page text given to the agent is fenced
as untrusted evidence.

**Stack:** pnpm 9.15 + Turborepo · Node ≥22 · TypeScript (strict) · React 19 · WXT (extension) ·
Vite (landing) · Zustand · Tailwind v4 · Vitest.

## Monorepo layout

| Path | Role | Framework |
|---|---|---|
| `apps/extension` | The MV3 extension — background, side panel, options, content scripts | WXT + React |
| `apps/connector` | `speqify-mcp`: the MCP server an AI agent runs to read queued captures and send issues back (esbuild bundle, `dist/speqify-mcp.mjs`) | plain TS |
| `apps/landing` | Marketing site (+ `changelog.mjs`: `CHANGELOG.md` → `/changelog`) | Vite + React |
| `packages/core` | Domain logic: `Ticket`/Zod schema, capture context types (incl. `ReproStep`), AI text helpers (`buildContextDigest`, `extractJson`, `describeStep` — NOT a model client), tracker adapters (github/jira/linear/gitlab) with screenshot/recording attachments (`attachesScreenshot`/`attachesRecording`; GitHub commits them to a `speqify-attachments` branch, opt-in per connection), each tracker's label list (`listLabels`; `pickLabels` keeps a draft to labels the tracker has), its projects (`listProjects`/`withProject`), its own names for the ticket's type and priority (`fields.ts`, never invented) and similar open issues (`findSimilar`). Jira gets ADF made from the Markdown (`markdown-adf.ts`). Once the create request has left it isn't aborted (`request.ts`), so a cancel can't hide an issue that exists. Only dep is `zod`. Has the Vitest tests. | plain TS |
| `packages/ui` | Shared icons + Tailwind design tokens (`tokens.css`) | React |

Dependency flow: `extension → core + ui`, `landing → ui`, `core` and `connector` are standalone.

## Commands

Install deps and build/test in the containers (`compose.yaml`; deps live in named volumes, no
host `pnpm install`). Use podman when it is installed and working, otherwise `docker compose`.

```bash
podman compose run --rm install      # pnpm install --frozen-lockfile
podman compose run --rm build        # turbo build (everything)
podman compose run --rm ext-build    # pnpm ext:build → apps/extension/.output/chrome-mv3/
podman compose up landing-dev        # landing (vite) → http://localhost:5173
podman compose run --rm check        # oxlint + typecheck + test (CHECK_FILTER=<turbo --filter args>)
podman compose run --rm audit        # pnpm audit
podman compose run --rm e2e          # build + Playwright browser tests (E2E_VOICE=1 adds the speech model)
podman compose run --rm tinyasr      # rebuild TinyASR's WebAssembly (--check compares it with the committed one)
podman compose run --rm shell        # shell; run other scripts as `corepack pnpm <script>`
```

Root scripts (run in the container, e.g. `podman compose run --rm shell bash -lc "corepack pnpm test"`):

```bash
pnpm dev | pnpm build | pnpm typecheck | pnpm test   # all via turbo
pnpm lint              # oxlint, one run over the whole repo (.oxlintrc.json)
pnpm format            # prettier --write .

# Extension (filtered to @speqify/extension)
pnpm ext:build         # → apps/extension/.output/chrome-mv3/
pnpm ext:build:firefox # → .output/firefox-mv3/ (MV3, sidebar_action, gecko id)
pnpm ext:build:opera   # → .output/opera-mv3/ (sidebar_action instead of side_panel)
pnpm ext:zip           # → .output/speqifyextension-<ver>-chrome.zip (Chrome/Edge)
pnpm ext:zip:firefox   # → …-firefox.zip + …-sources.zip (AMO source upload)
pnpm ext:zip:opera     # → …-opera.zip

# Single package / single test
pnpm --filter @speqify/core test
```

`pnpm ext:dev` (WXT dev) launches a browser, which the container doesn't have — build in the
container and load `.output/<browser>-mv3/` unpacked on the host instead. Store packaging and
per-store steps: `apps/extension/store/PUBLISHING.md`.

**Landing deploy:** `apps/landing/wrangler.jsonc` is an assets-only Cloudflare Worker named
`speqify` serving `apps/landing/dist` (`html_handling: drop-trailing-slash`,
`not_found_handling: 404-page`). `pnpm --filter @speqify/landing build` = `vite build` + SSR build +
`prerender.mjs` (static HTML) — never deploy a bare `vite build`. The worker name was aligned
with the Cloudflare build connected to this repo, so assume a push to `main` deploys the landing
(confirm in the Cloudflare dashboard). `wrangler` is not a workspace dependency.

Turbo task graph (`turbo.json`): `build`/`zip`/`typecheck`/`test` all `dependsOn: ["^build"]`
(workspace deps build first); `dev` is `persistent`, non-cached. Lint is not a turbo task.

## Checks

CI does not run tests, lint or typecheck. The only GitHub workflow is
`.github/workflows/release.yml`: pushing a `v<version>` tag (must equal
`apps/extension/package.json`'s version) builds the Chrome/Firefox/Opera zips and publishes them
to a GitHub Release under stable names (`speqify-chrome.zip`, …), which the landing's Install
section links via `releases/latest/download/`. `.githooks/pre-push` runs the
checks for the changed packages once, in containers, on `git push` (oxlint + typecheck + Vitest
via `podman compose run --rm check`; enable once per clone: `git config core.hooksPath .githooks`;
run by hand: `.githooks/pre-push`). Do not run checks after every change or add a test for every
small addition; run them when shipping (`/ship`), or one focused test when diagnosing a bug.
Before a release, also run by hand: `podman compose run --rm audit`, the browser tests
(`podman compose run --rm e2e`, plus `E2E_VOICE=1` when transcription changed and
`E2E_DRAFT=1 E2E_DRAFT_TIERS=light,quick,medium` when the drafting prompt or model changed), and a
smoke test of the built extension in the host browser (real share dialog, microphone, WebGPU,
tracker). For Firefox, build with `pnpm ext:build:firefox` in the container, then run
`node apps/extension/scripts/firefox-check.mjs` on the host: a dependency-free WebDriver BiDi
check of blur, screenshot upload, labels, on-device models with their timings, and the
persistent-storage prompt (it downloads ~0.6 GB of models; `--phases shot` skips them). It
can't drive Firefox's screen-share picker or microphone prompt, so check those by hand.
The browser tests live in `apps/extension/e2e/` (Playwright, in the
`mcr.microsoft.com/playwright` image whose tag must equal `@playwright/test`'s version).
`a11y.spec.ts` runs axe-core over the first-run guide, each step of a capture (options, voice
note, recording, transcribing, review with its preview, sending, done), the drafts list and
every Settings section; the area/element confirmation isn't covered, and keyboard order and
screen-reader announcements still need a pass by hand. `draft-quality.spec.ts` runs the local
drafting model in Node on sample notes, with the brief prompt Speqify gives it, and saves each
draft with its language, type and kept facts to `.output/draft-quality/`; it fails only on a
fallback draft or an answer over the token budget, so compare the rest with the previous run.
The 0.6B model misses some translations and labels nearly everything a bug; 1.7B gets types
right more often but still calls improvements bugs. In the
container, tab capture records Chromium's fake video source, so check masking on screenshot
pixels, not on recorded frames.

## Extension specifics

- **WXT** generates the MV3 manifest from `apps/extension/wxt.config.ts`. Permissions:
  `sidePanel, activeTab, scripting, storage, tabs` + `host_permissions: ["<all_urls>"]` (host access
  is what lets it call tracker APIs directly, bypassing CORS — that's the whole reason it's an
  extension and not a web app). CSP includes `'wasm-unsafe-eval'` so TinyASR and ONNX Runtime can run on-device.
- Entry points (`src/entrypoints/`): `background.ts` (service worker), `sidepanel/` (main React UI),
  `options/` (settings, opens as a tab), `capture.content.ts` (buffers console/network/errors,
  the element picker and the drag-to-select area picker, and, while a capture session is
  connected, records reproduction steps, applies the blur and streams both to the panel) and
  `inject.content.ts` (hooks `console`/`fetch`/`XHR`/errors, relays via `window.postMessage`).
- **Capture sessions** (`SESSION_PORT` in `src/messaging.ts`, `startSession` in
  `src/capture-client.ts`) live in the panel, not the page: the panel holds a port to the
  captured tab and follows it to each new document after a full navigation (back/forward cache
  included). A page joining the session sends its buffered console/network/errors and page
  info, then streams new entries and steps; the panel keys them by a per-document id, so a page
  restored from the cache isn't counted twice, and `context()` never reads the page directly.
  URL changes come from `tabs.onUpdated` (`changeInfo.url` only: a bare "loading" status also
  fires for iframes); reloads come from the reloaded page (Navigation Timing). Ending the
  session or closing the panel disconnects the port, which stops recording and unmasks the page.
  The e2e fixtures are served from a plain-http, non-localhost host on purpose: content-script
  code must work outside secure contexts (no `crypto.randomUUID`).
- **Speech to text** (`src/ai/speech*.ts`, `live.ts`): `speech-packs.ts` lists the languages and
  their packs (pinned Hugging Face revision, sizes, SHA-256), `speech-cache.ts` downloads and keeps
  them in a Cache of their own, `speech.ts` talks to a worker (`speech-worker.ts` →
  `speech-engine.ts`) apart from the drafting one. Chromium runs it on up to four threads
  (`speech-threads.ts`, `speech-helper.ts`); Firefox's extension pages can't share memory, so one
  thread there. `live.ts` feeds the note a second at a time while the user records, so after Stop
  only the end is left; when some of that sound went missing, the recording is transcribed instead.
  A pack hears only its own languages: speech in another one comes back as no text with
  `spoken: true`, and the panel names the language it expected. The WebAssembly in
  `public/tinyasr/` is committed and built from a pinned commit by `tinyasr/build.sh`; TinyASR is
  Apache-2.0 only since ded454f (GPL before), so never pin an older one.
- **AI layer (`src/ai/`)** is the real model client (core has none): `local.ts` (Transformers.js
  Qwen, WebGPU, run off-thread by `local-worker.ts` → `engine.ts`; a failed run breaks a
  worker for every later one, so it starts a new one, and while the user records nothing falls back
  to the main thread), `writer.ts` (Qwen at work: reads the system prompt ahead while the user
  records, streams the answer, stops on cancel; on WASM it yields between tokens, or the worker
  would hear a cancel only at the end), `models.ts` (model per tier; the 8-bit "Quicker drafts" build is a separate download with
  its own flag, light tier only), `chrome-ai.ts` (Chrome's built-in Gemini Nano via the Prompt API
  — `probeNano`/`nanoGenerate`, preferred for local drafting with a JSON `responseConstraint`),
  `remote.ts` (OpenAI-compatible chat; asks for `json_schema` output and retries
  without it), `presets.ts` (server and cloud presets; `withLivingModel` moves saved settings off
  models their provider shut down), `prompt.ts` (`buildDraftSystem`/`buildDraftUser` — honors
  `autoLabels`, `translateTo` and the note's language, and injects per-type Templates for Nano and
  remote models; the downloaded Qwen model gets a `brief` prompt without them, as it can't follow
  them and every answer token costs time on the CPU), `download-store.ts` (model download
  state), `index.ts` (`draftTicket`/`transcribeAudio`). Edit AI behaviour here, not in core.
- **Capture flow (`src/panel/flow/`)**: `useCaptureFlow.ts` is the state machine from Start to
  "Issue created" (`sidepanel/App.tsx` only composes screens). Each capture is one `Run`
  (`run.ts`) with its own `AbortController`, so late work of a cancelled capture can't reach the
  next one, and with one saved record. A run saves itself from the start: a recording piece by
  piece, then edits as they're made. `useAgentQueue.ts` is agent mode's half.
- **Recording (`src/panel/recorder.ts`)** always opens the browser's standard share picker
  (`quality`→height constraint). For `area`/`element` (and for click rings when cursor highlight
  is on) frames are piped through a canvas, one drawing per new video frame, to crop + draw
  rings; crop/ring coordinate mapping assumes a current-tab capture.
- **Drafts** (`src/panel/drafts-db.ts`) persist captures, including the recorded video Blob, in
  **IndexedDB** (`speqify`, stores `drafts`, `media` and `pieces`), too big for `chrome.storage`. The panel
  holds a Web Lock per recording; pieces whose lock is gone belong to a closed panel and become a
  draft the next time one opens (`rescueRecordings`).
- **Pre-build asset step (`pnpm assets`)** runs before every dev/build/zip: `scripts/copy-ort.mjs`
  copies ONNX Runtime Web's `.wasm`/`.mjs` into `public/ort/` (must be same-origin under the CSP),
  and `scripts/gen-icons.mjs` generates the icon set. Don't skip it.
- State: a Zustand store (`src/store.ts`) persisted to `chrome.storage.local` (tracker, AI config,
  capture defaults, editable per-type ticket `templates`), with a safe fallback when not running
  inside an extension.

## Conventions

Strict TS from `tsconfig.base.json` (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`, etc.; `ui`
relaxes `verbatimModuleSyntax` for re-exports). oxlint (`.oxlintrc.json`, migrated from the old
ESLint recommended + typescript-eslint recommended set), Prettier
(width 100, double quotes). Dev container builds inside the container, but **load the unpacked
extension on the host browser** (the browser isn't in the container).

## Skills

`.gitignore` ignores `.claude/*` **except `.claude/skills/`**, so project-local skills under
`.claude/skills/` can be committed with the code (`release-extension` and `test-core` are tracked);
other `.claude/` files (`launch.json`, `settings.local.json`) stay local.
