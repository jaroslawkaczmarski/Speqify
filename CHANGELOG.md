# Changelog

All notable changes to Speqify are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project aims for
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.4.0] — 2026-12-10

### Fixed
- Reproduction steps, console errors and failed requests are no longer lost when the page
  navigates during a recording, including going back to a page from the browser's cache.
  The recording follows the tab to each new page, and the blur follows it too, with no time
  limit (it used to give up after 15 seconds).
- Errors a page logs while it loads are kept even when it opened during the recording.
- Navigation steps now include reloads, in-page URL changes in single-page apps, and pages
  Speqify can't run on.
- If a page opened during a recording with blur on blocks the blur (a strict content security
  policy), the recording stops, also when that happens while the microphone prompt is still
  open. Pages Speqify can't run on at all (browser pages, the PDF viewer) still aren't blurred.
- Steps to browser pages, local files and data: URLs read "Navigate to chrome://settings/" or
  "a local file" instead of exposing the file's path or the URL's content.
- Tokens typed or clicked during a capture (for example a pasted GitHub token) are scrubbed
  from the steps in the issue and the AI prompt, like they already were from console messages.
- On-device drafting works on graphics cards without 16-bit float shaders (common with Chrome
  on Linux): the draft used to fail there and the issue fell back to the raw transcript.

### Changed
- Firefox: the add-on declares the data it sends to your tracker and AI endpoint, including
  the tokens you enter for them, as addons.mozilla.org requires for new add-ons, and needs
  Firefox 140 or later (was 128).

### Added
- Browser tests (`podman compose run --rm e2e`), run before each release.

## [0.3.0] — 2026-12-10

### Added
- **Copy as prompt for a coding agent** (Review): the ticket as a Markdown task for Claude Code,
  Cursor, Codex and similar agents, with the captured page context fenced and labelled as
  evidence rather than instructions. Works without a connected tracker.
- **Blur personal data while capturing** (opt-in, off by default): blurs email, phone, password,
  name, address and card fields plus user-listed selectors, and paints over emails and phone
  numbers in page text; recorded steps hide the same values. Best-effort: not iframes, shadow
  DOM, canvas or images.
- **Best speech** local tier with Whisper small.

### Fixed
- On-device transcription with **Auto-detect** now detects the spoken language. Before, it
  assumed English and turned other languages into a poor English translation.
- Local models run on the CPU when the browser exposes WebGPU but has no usable adapter,
  instead of failing.
- Code fences around page text in issue bodies can no longer be closed early by that text.
- Tokens in the URLs of recorded navigation steps are now redacted, like the page URL.
- Settings > About shows the real version.

## [0.2.0] — 2026-12-10

### Cross-browser & distribution
- **Install without building:** pushing a version tag publishes `speqify-chrome.zip`
  (Chrome, Edge, Brave, Arc), `speqify-firefox.zip`, `speqify-opera.zip` and the AMO source
  bundle to a GitHub Release.
- **Firefox build (MV3):** dedicated `build:firefox`/`zip:firefox` — drops the Chromium-only
  `sidePanel` permission, adds `browser_specific_settings.gecko` (id + `strict_min_version`
  128.0), and opens the panel via Firefox's `sidebar_action` (Alt+S = `_execute_sidebar_action`).
- **Opera build:** `build:opera`/`zip:opera` — a Chromium build that emits `sidebar_action`
  instead of `side_panel` (Opera has no `chrome.sidePanel`).
- Forced **Manifest V3** on every target (WXT defaulted Firefox/Opera to MV2).
- Reproducible **AMO source bundle** (`zip.sourcesRoot` = monorepo root).

### Docs & assets
- **Privacy policy** — `PRIVACY.md` + a public `/privacy.html` page, linked from the landing footer.
- **Store kit** under `apps/extension/store/`: `PUBLISHING.md` (build + per-store publish/update
  steps), `edge-addons-listing.md`, a 300×300 logo, promo tiles, and 1280×800 screenshots.

### Landing
- Marketing site is now **responsive** (mobile / tablet / desktop).
- New **Install** section with per-browser steps and download links; every "Install" button
  now leads there instead of the repository.
- Removed claims the product doesn't back up: custom vocabulary, an AI-filled priority, Jira
  Data Center support and real-time transcription.

### Fixes & cleanup
- Upgraded `zod` (bundled in the extension) to 4.6.7 for a memory-exhaustion advisory.
- The advertised **Alt+Shift+S "Stop & attach"** shortcut now works (it was listed in
  Settings but had no handler).
- Removed dead code found in review: `TRACKER_LABELS`, the `IconName` type, the
  `SPEQIFY_CANCEL_PICK` message type, and the unread `ActiveRecorder.displayStream` field.
- De-duplicated the icon/logo PNG generators into a shared `scripts/icon-mark.mjs`.

## [0.1.0] — 2026-05-30

First public (open-source) release.

### Capture
- Side-panel capture on any page (Alt+S): **screen recording** (current tab,
  drag-to-select area, picked DOM element, or whole window) **or a single screenshot**.
- The **microphone is the input switch**: on → dictate (your voice is transcribed and
  the AI drafts the ticket); off → you fill the form yourself (screenshot/recording goes
  straight to an editable form).
- Automatic context: a **reproduction-step timeline** (clicks, inputs, key presses,
  scrolls, navigation) plus **console / JS errors** and **failed network requests**,
  shown in the Review screen and embedded in the issue (each group toggleable).
- Optional **screen-recording upload** to trackers that can host it.

### AI — local-first, bring-your-own
- **On-device default:** Whisper (speech→text) + Qwen3 (drafting) via Transformers.js /
  ONNX Runtime Web (WebGPU). Nothing leaves the browser.
- **Chrome built-in Gemini Nano** used for drafting where available, with
  JSON-schema-constrained output.
- **Any OpenAI-compatible endpoint:** OpenAI directly, OpenRouter (for hosted Claude or
  Gemini), or a local server (Ollama, LM Studio, llama.cpp).

### Trackers
- Create issues directly in **GitHub Issues, Jira, Linear, or GitLab** from the browser
  (no proxy server — the extension's host permissions bypass CORS), with screenshot and
  recording attachments where the tracker supports them.

### Privacy & security
- Captured context is **redacted before it leaves the browser** — URL query strings and
  fragments are stripped and common secret shapes (Bearer/JWT/`sk-`/`ghp_`/`AKIA…`) scrubbed.
- Configured endpoints are validated: a key/token is only attached over **HTTPS** (or to
  `localhost`). Secret-bearing form fields are masked during reproduction capture.
- **No backend, no accounts** — tracker tokens and AI keys live only in
  `chrome.storage.local`. See [`SECURITY.md`](./SECURITY.md).
