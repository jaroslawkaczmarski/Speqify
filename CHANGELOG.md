# Changelog

All notable changes to Speqify are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project aims for
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.10.0] — 2026-12-30

### Added
- **A new speech model, TinyASR.** It writes down your note while you talk, on your computer and
  without a graphics card, and makes far fewer mistakes than Whisper tiny did. One download of 30
  to 40 MB per language.
- **Choose the language you speak** in Settings → Voice & AI, out of more than 70. Speqify suggests
  your browser's. Models you download stay when you switch to another language.
- When you spoke but Speqify couldn't make out a word in the chosen language, it says so and keeps
  the capture, so you can fix the language and have the note written down again.

### Changed
- **Voice needs one download after this update**, also if you had Whisper: the panel and Settings
  tell you, and until then you can type your notes. What drafts your issues stays as you set it up,
  with its downloads.
- Your voice is always turned into text on your computer. It leaves your browser only inside a
  recording you attach to an issue.

### Removed
- Whisper, the “Best speech” size and the automatic language detection. Speqify deletes Whisper's
  files the first time you open it. “Best speech” becomes “Accurate”, with the same drafting model.
- Speech servers and cloud APIs as the source of voice notes, with the addresses and keys saved for
  them. Servers and APIs that draft your issues aren't affected.
- Voice notes in languages the new model doesn't know, such as Catalan, Filipino, Nepali, Swahili
  and Welsh. Type the note in those.

## [0.9.0] — 2026-12-23

### Added
- **See the draft while it's being written** by the downloaded Qwen model, instead of waiting
  for all of it.
- **Quicker drafts** (Settings → Voice & AI, for computers without WebGPU): an 8-bit build of the
  Qwen model, about three times as fast and a smaller download. Drafts can come out a little
  different, and it's a download of its own, so it's off by default.

### Changed
- **Whisper transcribes while you talk**, so after Stop only the last seconds of a long note are
  left. Speech servers and cloud APIs still get the sound only after Stop.
- The Qwen model reads its instructions while you record, so it starts writing sooner.
- GitLab and Linear get the screenshot and the recording at the same time, not one after the
  other.
- Settings shows how big the drafting model's download really is on this computer.

### Fixed
- In a long voice note, Whisper sometimes repeated one word instead of writing the rest, and after
  a long silence at the start it could take the note for another language. It now gets the note in
  pieces, cut where you pause, without the long silences.
- Cancelling a draft stops the model on your computer. It used to go on to the end, and the next
  draft had to wait for it.
- Pages that log large objects to the console as warnings or errors were slowed down while
  Speqify was installed.

## [0.8.0] — 2026-12-23

### Added
- **Captures save themselves.** Every capture is kept in Drafts from the moment it's made, a
  recording while it's still running. Close the panel by accident, and the next time you open
  Speqify the recording is there, with its steps.
- **Mark up the screenshot** on the review screen: an arrow, a box, or blur for what shouldn't
  leave your computer.
- **Look for similar issues** in the tracker before you create one, with a button under the title.
- **Pick the project for each issue** in Jira, Linear and GitLab too, from a list, as with
  GitHub's repositories. Settings lists them as well, so there's no key or ID to look up.
- **Priority.** Pick one on the review screen; a cloud or local model server and your own agent
  set it when your note says how urgent it is. Jira and Linear get it as the issue's priority,
  GitHub and GitLab as a label when the project has one for it, otherwise in the text.
- **Alt+Shift+S stops the recording from the page**, not only from the panel (Chrome, Edge and
  Firefox; the browser's shortcut settings can change it).
- **Let the model see the page** (Settings → Voice & AI, off by default): send the screenshot, or
  up to four moments of the recording, to the model server or cloud API that drafts your issues.
- Choose which model in the browser drafts: Chrome's Gemini Nano, the downloaded Qwen, or
  automatic.

### Changed
- **The issue's type reaches the tracker**: as the issue type in Jira and in GitHub organizations
  that have types, as a matching label elsewhere. In Jira the type from Settings is now optional:
  leave it empty to match each ticket. The old default, "Task", counts as empty.
- **Jira descriptions are formatted**: headings, lists, code and links instead of raw Markdown.
- **Steps read like steps**: "Click the "Save" button" instead of a CSS selector, and issues list
  up to 60 of them (10 before), with repeated scrolls merged.
- Drafts in Polish and other languages Gemini Nano doesn't write use the downloaded Qwen model.
- The on-device models load while you record, so the draft starts sooner.
- On-device models use several processor cores in Chrome and Edge when there is no WebGPU:
  about three times as fast on a 16-core computer.
- New default cloud models: `gpt-transcribe` and `gpt-6-luna` at OpenAI, and the latest Claude
  Haiku at OpenRouter. Settings with a model its provider has shut down, or is about to, move to
  the new one.

### Fixed
- **Cancel while an issue is being created** now stops it. If the tracker already has the
  issue, Speqify shows it instead of letting you create it twice.
- A capture you cancelled could put its draft into the next one.
- Drafting with LM Studio, which refused Speqify's requests, and with models that don't accept a
  temperature.
- Errors from an AI service show the service's own reason.
- Requests the page itself cancelled, and cross-site requests whose result browsers hide, were
  listed as failed.
- A draft could be reported as saved when the browser had no room for it.

### Security
- The part of Speqify that runs inside web pages no longer has access to the storage that holds
  your tokens (Chrome and Edge).

## [0.7.0] — 2026-12-18

### Added
- **Sign in with GitHub.** Settings → Integrations → GitHub Issues now signs you in with
  GitHub instead of asking for a token: enter the code GitHub shows, choose which
  repositories Speqify may use, and pick one from a list. Speqify's GitHub App can reach only
  those repositories (issues, plus their files for the optional attachments); the sign-in
  stays in your browser and renews itself. A personal access token still works.
- **Pick the repository per issue.** The review screen's destination has **Change**: send an
  issue to another of your repositories without going to Settings. Speqify remembers the
  choice for the next issue, and the draft keeps only labels the new repository has.

### Changed
- Switching the destination from the review screen turns off "Create issues without asking
  me" in agent mode, as switching trackers in Settings already did.

## [0.6.0] — 2026-12-13

### Added
- **Your own AI agent can write the issues.** Pick "Your AI agent" in Settings → Voice & AI
  and add the Speqify connector (`speqify-mcp`) to Claude Code, Codex, Claude Desktop or any
  MCP client with the one command Settings shows. Record bugs back to back: each capture
  waits in the side panel's new agent queue, transcribed in the background. Then ask your
  agent to file them (`/mcp__speqify__file-bugs` in Claude Code): it reads each note, the page
  context, the screenshot and frames from the recording, and sends the issue back. You review
  each draft in Speqify, or let Speqify create the issues right away. Speqify creates them
  with your own tracker connection, so the agent never gets your tracker token, and the
  screenshot and recording are attached as usual. The connector only talks to your Speqify,
  on your computer, with a pairing code.
- **A speech server on your computer** for transcription: point Speqify at an
  OpenAI-compatible speech server you run (Speaches, whisper.cpp's server and others) to use
  full-size Whisper models without sending your voice anywhere (presets for Speaches, LocalAI
  and whisper.cpp).
- A changelog page on the website: [speqify.app/changelog](https://speqify.app/changelog).

### Changed
- Settings → Voice & AI is reorganised around two choices: where your voice is transcribed
  (in your browser, a speech server on your computer, or a cloud API) and who writes the
  issue (a small model in your browser, a model server on your computer, a cloud API, or your
  AI agent). Your current setup carries over.
- Cloud and local speech services now receive the sound of your note alone, as audio, instead
  of the whole recording.

## [0.5.0] — 2026-12-12

### Added
- **GitHub attachments** (opt-in per connection, Settings → Integrations): GitHub's API can't
  attach files to an issue, so Speqify can commit the screenshot and recording to a
  `speqify-attachments` branch of the repository (no history shared with the code) and link
  them from the issue. Needs a token with Contents: Read and write; if the token can't write,
  the issue is still created and Speqify says what's missing.

### Changed
- Automatic labels now come from the labels your tracker already has: Speqify reads the
  project's labels while it transcribes, offers them to the model and drops any other label
  the model suggests, so drafts no longer add labels the project doesn't use. Linear issues
  get their labels too (they used to appear only in the description). Labels you type
  yourself on the review screen are sent as they are; Linear can only take labels the team
  has, so Speqify says which ones it couldn't set, and sets one label per Linear label group.
  When a tracker has more than 60 labels, the model is offered the ones whose words your note
  uses.
- On-device drafts keep the language you spoke when "Translate transcript to" is off (they
  used to come out in English) and translate more often when it's on: Speqify tells the model
  which language Whisper heard and names the target language instead of passing a code. The
  model also picks the issue type before it writes, and is told not to write about anything the
  note doesn't mention or to guess causes. On eleven sample notes the Accurate model (1.7B)
  wrote in the right language for 10 (6 before) and the Fast model (0.6B) for 8 (3 before).
  The Fast model still misses some translations and calls nearly everything a bug, and
  Settings now says so. The downloaded models are asked for a short description and no
  longer get the ticket templates, which they couldn't follow: without a graphics card
  (Firefox) a draft takes about as long as before, about 2¼ minutes for an 18-second Polish
  note, even though Polish takes the model more words than English. Gemini Nano and remote
  models still fill the templates.
- Accessibility of the panel and Settings: switches are announced as switches with their
  names, fields have labels, the selected option of each choice is announced, every screen has
  a heading and landmarks, progress ("Transcribing your voice note", "Creating issue") is
  announced, and focus moves to each new screen's heading. The recording and screenshot
  previews are dialogs: the panel behind them can't be reached until they close, and Escape
  or Close returns you to the button that opened them. The issue-type picker's
  colours meet contrast requirements, the recording's status chips are no longer buttons that
  do nothing, and spinners and pulses stand still when your system asks for reduced motion.

### Fixed
- The side panel picks up changes made in Settings while it is open. It used to keep the old
  tracker connection until it was reopened, so an issue could be created without attachments
  you had just turned on.
- When an attachment fails, the capture is now really kept in Drafts (a fresh capture used to
  be lost although Speqify said it was kept).
- Firefox: on-device transcription and drafting no longer sit on "Transcribing your voice
  note" until you answer Firefox's "store data in persistent storage" prompt, which is easy to
  miss. The model now loads right away, and Firefox asks about keeping the model only when you
  download it in Settings, next to the Download button.
- On-device drafting no longer falls back to your bare transcript when the small model keeps
  adding fields nobody asked for: Speqify stops the model as soon as the title, description,
  type and labels are written and keeps them even if the answer is cut off. Without a
  graphics card (Firefox always runs on the processor), that also ends the draft minutes
  sooner.
- If the background worker for on-device models can't start, the model runs on the panel
  instead of leaving the draft waiting forever.
- A draft is no longer replaced by your bare transcript when the model leaves out a comma in
  its answer or names a type other than bug, feature, task or improvement (the type is then
  set to Task, which you can change).
- The "Ollama (local)" provider couldn't work as set up: Ollama refuses requests from browser
  extensions unless it is started with `OLLAMA_ORIGINS=chrome-extension://*,moz-extension://*`.
  Settings now says so next to the provider, and the error after a refused request says what
  to change.
- Pressing Escape while watching the recording (or the screenshot) on the review screen threw
  away the whole capture, draft included. It now only closes the preview.
- In the capture options, clicking the "Blur personal data" title opened Settings instead of
  switching the blur, and clicking "Record voice over" did the same while the microphone wasn't
  allowed. A setting's title now switches it.
- "Blur personal data" now also blurs fields whose label, `name`, `id`, placeholder or
  accessible label say they hold a name, email, phone, address, date of birth, card or ID
  number, not only fields that declare it with `type` or `autocomplete`. Fields for a company
  or project name, and a microphone picker, stay visible. Typed values in those fields are
  hidden in the recorded steps too.
- Opera: the build no longer has a toolbar button and an Alt+S shortcut that did nothing
  there (Opera can't open an extension's sidebar from code); Speqify opens from its sidebar
  icon, and Settings no longer lists the shortcut. The sidebar entry now has the icon Opera's
  docs require.
- Settings → Keyboard shortcuts names the right place to change the open shortcut in Firefox.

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
