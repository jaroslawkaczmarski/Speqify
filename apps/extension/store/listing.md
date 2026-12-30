# Store listing kit

Ready-to-paste text for the Chrome Web Store, Microsoft Edge Add-ons, Firefox Add-ons (AMO)
and Opera Add-ons. The steps for building and uploading are in [`PUBLISHING.md`](./PUBLISHING.md).
Check every statement here against the build you upload: a listing that promises more than the
extension does is a common reason for rejection.

## Shared facts

| Field | Value |
|---|---|
| Name | `Speqify` |
| Summary (manifest `description`, 132 characters max) | Talk to your tracker — capture any element, record your voice, and ship a structured issue to Jira, GitHub, Linear, or GitLab. |
| Category | Developer Tools (Chrome, Edge) · Other / Developer tools (AMO) · Developer Tools (Opera) |
| Website | https://speqify.app |
| Privacy policy | https://speqify.app/privacy (source: `apps/landing/public/privacy.html`, `PRIVACY.md`) |
| Support | https://github.com/jaroslawkaczmarski/Speqify/issues |
| Licence | MIT, source at https://github.com/jaroslawkaczmarski/Speqify |
| Price | Free, no in-app purchases, no ads |

## Description (en)

Use it for every store. Chrome allows 16,000 characters, Edge 10,000, AMO and Opera have no
practical limit. The block is the exact text to paste: one line per paragraph or bullet, no
Markdown.

```text
Speqify turns what you see and say into a well-structured issue and files it in your tracker without leaving the page.

Open the side panel, take a screenshot or record the screen while you explain the problem out loud. Speqify turns your voice into text, drafts the title, description, type, priority and labels, and attaches what the page was doing. You review and edit everything, then create the issue in GitHub Issues, Jira Cloud, Linear or GitLab (including self-hosted GitLab) with one click.

What you get
• Capture a screenshot, a recording of a tab, window or screen, a dragged area, or a picked element.
• Talk instead of typing: your voice note is written down on your computer, in the language you choose out of more than 70, and turned into a structured draft.
• Page context comes with it: the page address, console errors and warnings, uncaught errors, failed network requests, and the steps you took (clicks, typing, scrolling, navigation).
• Ticket templates per issue type, automatic labels picked from the ones your tracker already has, and an option to write the ticket in another language than the one you spoke.
• Pick the project, repository or team for each issue from a list, and look for similar open issues before you create one. For GitHub, sign in with GitHub and choose which repositories Speqify may use.
• Mark up the screenshot before you send it: arrow, box or blur.
• Copy the ticket as a prompt for a coding agent such as Claude Code, Cursor or Codex.
• Optional: blur personal fields, email addresses and phone numbers on the page while you capture (best-effort).

Private by design
• No Speqify account, no Speqify server, no analytics or telemetry.
• Your tracker tokens and AI keys stay in your browser.
• Your voice is always turned into text on your computer, never by a server or a cloud service. Drafting runs there too by default, with Chrome's built-in Gemini Nano or a small Qwen model. Models download only when you ask for them in Settings.
• Prefer a bigger model for drafting? Use a model server you run on your computer (Ollama, LM Studio and others), or any OpenAI-compatible cloud API (OpenAI, OpenRouter and others) with your own key.
• Or let your own AI agent write the issues: add the Speqify connector to Claude Code, Codex, Claude Desktop or another MCP client, record bugs back to back, and ask your agent to file them. Speqify creates each issue with your own tracker connection after you review it.

Good to know
• Jira, Linear and GitLab receive the screenshot and recording as attachments. GitHub's API has no attachment upload, so for GitHub they stay in your browser unless you let Speqify commit them to a branch of the repository (Settings → Integrations).
• Choose the language you speak in Settings → Voice & AI and download its speech model once (30 to 40 MB). It needs no graphics card. If your language isn't on the list, type the note instead.
• Drafting on your device is fastest with WebGPU; without it, the model runs on the CPU and takes longer.

Free and open source under the MIT licence.
```

## Screenshots

Real UI of the 0.6.0 build, 1280×800, in `screenshots/`: a made-up admin page
(`admin.acme.example`) with the side panel beside it, following one bug from capture to a
created Jira issue. They are the landing's hero tour pictures, made by
`apps/landing/scripts/tour/shoot.mjs` + `stitch.py` (the transcript and the draft are scripted
answers, so retake them after visible panel changes). Chrome takes up to 5; 1280×800 is accepted
by every store. Upload them in this order, with these captions:

| File | Caption |
|---|---|
| `01-capture-1280x800.png` | Pick what to capture: a screenshot, a tab, an area or an element |
| `02-recording-1280x800.png` | Show the bug and say what's wrong, with personal data blurred |
| `03-review-1280x800.png` | Review the drafted issue before it's created |
| `04-context-1280x800.png` | Console errors, failed requests and repro steps are attached |
| `05-created-1280x800.png` | The issue is created in your tracker |

Other assets: `icon-128.png` (Chrome Web Store icon, 128×128: 96×96 artwork with transparent
padding, as Chrome asks), `logo-300.png` (Edge logo, 300×300), `promo-small-440x280.png`
(Chrome small promo tile), `promo-marquee-1400x560.png` (Chrome marquee, optional). Both
icon and logo come from `scripts/gen-store-logo.mjs`. The extension's own 128×128 icon is
generated into the build (`icon/128.png`).

## Permissions and why they are needed

Paste one line per field (Chrome "Privacy practices", Edge "Privacy").

| Permission | Justification |
|---|---|
| `sidePanel` | Speqify's whole interface is a side panel that opens next to the page you are filing an issue about. (Not in the Firefox and Opera builds, which use `sidebar_action`.) |
| `activeTab` | Lets Speqify capture and read the current tab after the user clicks its toolbar button, also when the user has limited Speqify's site access to "on click". |
| `tabs` | Reads the URL and title of the active tab for the issue and targets the capture, the element picker and the screenshot at that tab. |
| `scripting` | Adds Speqify's page scripts to tabs that were already open when the extension was installed or updated; manifest content scripts only reach pages loaded afterwards. |
| `storage` | Keeps the user's settings, tracker connection and templates in local extension storage. |
| Host access `<all_urls>` | (1) Two content scripts run on every page: one keeps the page's last console errors, uncaught errors and failed network requests in the page's own memory so an issue includes what happened before the panel was opened; the other runs the element and area pickers, records reproduction steps and applies the optional blur during a capture. Nothing leaves the page unless the user starts a capture and files or copies the issue. (2) Speqify calls the user's tracker (Jira, GitHub, Linear, GitLab, including self-hosted instances at any address) and the user's optional AI endpoint directly from the browser, and the user's own local agent connector on 127.0.0.1 when agent mode is on; host access exempts these requests from CORS. (3) On-device models are downloaded from Hugging Face when the user asks for them. |

The microphone is not a manifest permission: the browser asks when the user starts a
recording with the microphone on.

**Remote code: No.** All executable code, including the WebAssembly of TinyASR (speech to text)
and ONNX Runtime Web with Transformers.js (drafting), ships in the package and runs from the
extension's own origin. Models downloaded from Hugging Face are data (weights), not code; a speech
model is used only if it matches the SHA-256 written in the extension. Tracker and AI endpoint
calls are REST requests.

**Single purpose (Chrome):** Speqify turns a capture of the current web page (screenshot or
recording, voice note and page context) into an issue in the user's own issue tracker.

## Data disclosures

Speqify has no server, so nothing reaches the developer. The stores still count data that the
extension sends to third parties on the user's behalf, so declare what goes to the tracker and
the optional AI endpoint.

**Chrome Web Store** (Privacy practices → data usage). Recommended ticks:

- **Website content**: screenshots, recordings, page title, console messages, sent to the
  user's tracker when they create an issue.
- **Web history**: the address of the captured page.
- **User activity**: the recorded reproduction steps (clicks, typing, scrolling).
- **Authentication information**: the tracker and AI tokens the user enters; stored locally
  and sent only to the service they belong to.

Then certify all three statements: data isn't sold, isn't used for purposes unrelated to the
single purpose, and isn't used for creditworthiness or lending.

**Firefox (AMO).** New add-ons must declare data collection in the manifest
(`browser_specific_settings.gecko.data_collection_permissions`, required since
3 November 2025). The Firefox build declares
`"required": ["authenticationInfo", "browsingActivity", "websiteActivity", "websiteContent"]`
and needs Firefox 140 or later, where Firefox shows this consent at install.
`authenticationInfo` covers the tracker and AI tokens, as in the Chrome disclosure above. The
listing must say what is transmitted and to whom; the description above and the privacy policy
do.

**Edge.** Answer "Yes" to whether the extension accesses, collects or transmits personal
information, give the privacy policy URL, answer "No" to remote code, and paste the permission
justifications above.

**Opera.** Give the privacy policy URL; use the description and reviewer notes above.

## Notes for reviewers

Paste into Chrome "Test instructions", Edge "Notes for certification", AMO "Notes to reviewer"
and Opera's reviewer notes. Like the description, the block is the exact text to paste.

```text
No account is needed to install or use Speqify, and there are no Speqify test credentials because there is no Speqify backend.

1. Open any web page and click the Speqify toolbar button (or press Alt+S) to open the side panel. In Firefox it opens in the browser's sidebar. In Opera, open Speqify from its icon in the sidebar; Opera lets extensions open their sidebar only that way, so there is no toolbar button or Alt+S there.
2. Choose "Screenshot" and take one, or start a recording; the browser asks which surface to share and, if the microphone is on, for microphone access.
3. After you stop, Speqify shows an editable draft with the captured page context.
4. "Copy as prompt for a coding agent" works without any tracker. To create an issue, add a tracker in Settings → Integrations, for example "Sign in with GitHub" (or a GitHub personal access token) with access to a test repository.

On-device AI is opt-in: in Settings → Voice & AI choose the language you speak and press "Download English speech model" (about 35 MB); a drafting model is a separate download there. Nothing downloads before that. Without a model, the draft is filled from the page context and stays editable. Two content scripts run on all pages: an isolated one (pickers, steps, blur) and one in the page's main world that records the page's own console errors and failed requests into a buffer in page memory. Nothing leaves the browser until the user creates an issue, or drafts one with a remote AI endpoint they set up.

The package contains WebAssembly: tinyasr/*.wasm is TinyASR (speech to text), ort/*.wasm is ONNX Runtime Web (drafting). No code is downloaded. The files fetched from huggingface.co are model weights, read as data; a speech model is pinned to one revision and checked against a SHA-256 in the code before use. A voice note is turned into text inside the browser and its sound is never sent to any service for that.

Agent mode (off by default): only when the user picks "Your AI agent" in Settings → Voice & AI does the open side panel talk to a connector the user runs on their own computer (the open-source speqify-mcp npm package), at http://127.0.0.1:47600 with a pairing code. It contacts no other host for this, and without the connector nothing happens.
```

**AMO only:** upload `speqifyextension-<version>-sources.zip` with the Firefox package. Build
from the repository root with Node 22 and pnpm 9.15: `pnpm install --frozen-lockfile`, then
`pnpm --filter @speqify/extension zip:firefox`. The package is
`apps/extension/.output/speqifyextension-<version>-firefox.zip`, and the same build unpacked is
in `apps/extension/.output/firefox-mv3/`.

Paste this too, for the WebAssembly:

```text
Build: Node 22 and pnpm 9.15, from the root of the sources: pnpm install --frozen-lockfile, then pnpm --filter @speqify/extension zip:firefox. The result is in apps/extension/.output/.

WebAssembly in the package:
- ort/*.wasm is copied unchanged from the npm package onnxruntime-web (version in pnpm-lock.yaml) by apps/extension/scripts/copy-ort.mjs.
- tinyasr/*.wasm comes built in the sources (apps/extension/public/tinyasr). It is TinyASR (https://github.com/dkaraush/tinyasr, Apache 2.0) at the commit pinned in apps/extension/tinyasr/build.sh, compiled with the small Rust file next to it, no other dependencies. To rebuild it, with Docker or Podman: docker compose run --rm tinyasr. With --check at the end it only compares: "The committed files are what the sources build."
```

## Search terms (Edge: up to 7)

`bug report`, `issue tracker`, `Jira`, `GitHub issues`, `Linear`, `screen recorder`,
`voice to ticket`
