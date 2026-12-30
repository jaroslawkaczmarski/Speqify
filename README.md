# Speqify

Turn a rough note — typed or spoken — into a well-structured issue and ship it
straight to your tracker, without leaving the page you're on.

Speqify is a **browser extension** (Manifest V3). Open the side panel (**Alt+S**) on any
web app, capture what's wrong, and it drafts a clean ticket and submits it to
**GitHub Issues, Jira, Linear, or GitLab** in one click.

- **Capture** a screenshot, a screen recording, a dragged area, or a picked DOM element.
- **Describe it your way:** type it yourself, or turn the mic on and dictate — Speqify
  transcribes your voice and the AI drafts the title, description, type, priority and labels.
- **Context comes for free:** the page URL, console & network errors, and a
  reproduction-step timeline (clicks, inputs, scrolls, navigation) are captured and
  attached — so the ticket is actually actionable. The recording is uploaded too, on
  trackers that can host it.
- **Review before it goes:** mark up the screenshot (arrow, box, blur), look for similar open
  issues, and pick the project. **Alt+Shift+S** stops a recording from the page. Captures save
  themselves in Drafts, so closing the panel doesn't lose one.

> **No backend, no accounts.** Your tracker tokens and AI keys live only in your browser
> (`chrome.storage.local`). Nothing is sent to a Speqify server — there isn't one.
> See [SECURITY.md](./SECURITY.md).

## AI — local-first, bring your own

Transcription always runs **on your device**. So does drafting by default; reach for a cloud
endpoint only if you want to. Both are set up in Settings → Voice & AI.

**Voice (speech → text):** [TinyASR](https://github.com/dkaraush/tinyasr), a small speech model
that runs in the browser as WebAssembly on the processor, without a GPU. Choose the language you
speak, one of more than 70, and download its model once, 30 to 40 MB; it writes down your note
while you talk. It understands only the chosen language, and a language it has no model for isn't
supported: type the note then.

**Who writes the issue:**

- **A small model in your browser (default):** a Qwen3 model via
  [Transformers.js](https://github.com/huggingface/transformers.js) / ONNX Runtime Web, or Chrome's
  built-in **Gemini Nano** where available. Nano drafts in English, German, French, Spanish and
  Japanese only, so other languages go to Qwen once you download it; Settings can pick one, and
  offers a quicker 8-bit Qwen to computers without WebGPU.
- **A model server on your computer:** Ollama, LM Studio, llama.cpp or any OpenAI-compatible
  server.
- **A cloud API:** OpenAI directly, **OpenRouter** (for hosted Claude or Gemini), or any
  OpenAI-compatible endpoint. You supply the URL + key, and can let the model see the
  screenshot too (off by default).
- **Your own AI agent:** Claude Code, Codex, Claude Desktop or any MCP client writes the
  issues through the Speqify connector ([`apps/connector`](./apps/connector)). Record bugs back
  to back; each waits in the panel's agent queue until you ask your agent to file them
  (`/mcp__speqify__file-bugs` in Claude Code). The agent reads the transcript, the page context, the
  screenshot and frames from the recording, and sends the issue back; Speqify creates it with
  your own tracker connection, so the agent never sees your tracker token. You review each
  draft, or let Speqify create it right away.

Captured context is redacted — URL query strings stripped, common token shapes scrubbed —
before it's sent to a remote model or embedded in an issue.

## Why an extension

Trackers (Jira, Linear, GitLab) block direct browser calls via CORS. A browser extension
with host permissions is exempt from CORS, so it can talk to those APIs directly — no
proxy server required.

## Monorepo layout

```
apps/
  extension/   # The MV3 browser extension — WXT + React 19 + Tailwind v4
  connector/   # speqify-mcp: the MCP server an AI agent uses to write issues from captures
  landing/     # Marketing site — Vite + React
packages/
  core/        # Ticket schema (zod), capture-context types, AI text helpers + redaction, tracker adapters
  ui/          # Shared icons + design tokens
```

## Toolchain

- Node `>=22`, pnpm `9.15`, Turborepo
- TypeScript (strict), oxlint, Prettier
- Extension: [WXT](https://wxt.dev) (Vite-native, cross-browser MV3)

## Develop in a container (recommended)

Install/build happen **inside a container**, deps live in a volume — your host stays
clean. Use Docker or rootless Podman.

```bash
# devcontainer CLI (see .devcontainer/devcontainer.json)
devcontainer up --workspace-folder . --docker-path podman   # build + pnpm install (frozen)
devcontainer exec --workspace-folder . bash

# …or podman compose (see compose.yaml)
podman compose run --rm install     # deps (frozen lockfile)
podman compose run --rm ext-build   # extension → apps/extension/.output/chrome-mv3
podman compose up landing-dev       # landing → http://localhost:5173
podman compose run --rm audit       # pnpm audit
podman compose run --rm tinyasr     # rebuild the speech engine's WebAssembly (--check: compare)
podman compose run --rm e2e         # build + browser tests (Playwright image)
```

**The browser tests** (`apps/extension/e2e/`) load the built extension in headless Chromium
inside the Playwright container: capture, blur, reproduction steps across navigations, what
happens to a capture that is cancelled or cut short, and "Copy as prompt". Run them before a release. `E2E_VOICE=1 podman compose run --rm e2e` adds
the real speech model, which downloads two languages on each run.

**For everyday use the browser runs on your HOST, not in the container.** Build the extension inside the
container, then load the unpacked output on the host (below). Hardening: `--cap-drop=ALL`,
`--security-opt no-new-privileges`, non-root, deps in a named volume, no host secrets mounted.

## Common commands

```bash
pnpm install          # install all workspaces
pnpm ext:dev          # run the extension in dev (launches Chrome with it loaded)
pnpm ext:build        # production extension build → apps/extension/.output/chrome-mv3
pnpm ext:zip          # zip for the Web Store
pnpm landing:dev      # landing dev server
pnpm -r typecheck     # typecheck all · pnpm lint (oxlint) · pnpm --filter @speqify/core test
```

> In the container, run `corepack enable pnpm` first if `pnpm` isn't on PATH.

## Installing a release

Chrome, Edge, Brave and Arc: install Speqify from the
[Chrome Web Store](https://chromewebstore.google.com/detail/speqify/gcjngkjjehgkdnlnmmanmbghggplfcop).
Firefox 140+: install it from
[Firefox Add-ons](https://addons.mozilla.org/firefox/addon/speqify/). Both stores keep it up to
date. The Edge Add-ons listing is on its way.

Each version tag also publishes ready-to-load packages on the
[latest release](https://github.com/jaroslawkaczmarski/Speqify/releases/latest):
`speqify-chrome.zip` (Chrome, Edge, Brave, Arc), `speqify-firefox.zip` and `speqify-opera.zip`.
Unzip and load it unpacked (Firefox: load the zip as a temporary add-on). Step-by-step
instructions: <https://speqify.app/#install>.

## Loading your own build

`chrome://extensions` → enable **Developer mode** → **Load unpacked** →
`apps/extension/.output/chrome-mv3`. (`pnpm ext:dev` does this for you in a dev profile.)

## Credits

Speech recognition is [TinyASR](https://github.com/dkaraush/tinyasr) (Apache 2.0), built from its
sources by `apps/extension/tinyasr` and shipped with its licence. Its models, trained on
[YODAS v3](https://huggingface.co/datasets/espnet/yodas3) (CC BY 3.0), and
[Silero VAD](https://github.com/snakers4/silero-vad) (MIT), which finds the speech in a recording,
are downloaded from [Hugging Face](https://huggingface.co/TelegramMessenger/TinyASR) when you ask
for a language.

## Contributing & license

[CONTRIBUTING.md](./CONTRIBUTING.md) · [SECURITY.md](./SECURITY.md) ·
[CHANGELOG.md](./CHANGELOG.md). Licensed under the [MIT License](./LICENSE).
