# Agent mode: "Your AI agent writes the issues" (UI design spec)

Status: design. Since 0.10.0 the voice half differs from what is drawn here: one speech model per
spoken language, always on this computer (no Whisper, no speech server or cloud API). Mockup: [`mockup.html`](./mockup.html) (serve the repository root over
HTTP, or open the file directly; it links `packages/ui/src/tokens.css`). Frame names such as **C3** below
refer to the captions in the mockup.

This spec covers the user interface only: Settings, the side panel, all copy, accessibility and the
migration of stored settings. The connector's protocol, its package and its MCP tools are out of scope,
except where the UI depends on them (section 9 lists what the UI needs from the connector).

## 1. Summary of decisions

| # | Decision | Reason |
|---|---|---|
| 1 | Voice stays its own card, labelled **Step 1**. The drafting card becomes **Step 2: "Who writes the issue?"** with four tiles in a 2×2 grid. | Voice is needed by all four options, including the agent. Keeping the pipeline order (voice, then writer) lets one sentence explain both. |
| 2 | Each tile carries the same five facts (Privacy, Quality, Speed, Cost, Setup) and a readiness chip. | The user compares options line by line and sees which ones already work. |
| 3 | The existing "Remote" option is split in two: **a model server on this computer** and **a cloud AI API**, each with its own stored endpoint. | They differ in the things users care about (privacy, cost, key). Separate storage means switching tiles never overwrites a key or URL. |
| 4 | In agent mode, stopping a capture never waits. Transcription runs in the background and is a queue status ("Transcribing your note…"). | "Next bug" has to be instant; local Whisper can take many seconds. |
| 5 | One list screen. In agent mode the Drafts screen becomes **Agent queue**; ordinary saved drafts stay at the bottom as "Saved drafts" and are never sent to the agent by themselves. | One place to look. Sending an old draft to an AI provider needs the user's action. |
| 6 | "Agent not connected" is a neutral state and blocks nothing. Only three things show a warning: missing Voice model, wrong pairing code / foreign program on the port, no tracker. | Record now, run the agent later is the normal flow. |
| 7 | "Port in use" is help text, not a detected state. The panel detects only: nothing listening, connector with another code, something that isn't the connector. | A bind failure happens inside the agent; the browser cannot see it. |
| 8 | "Create issues without asking me" and "Make a new code" use an inline confirmation, not a dialog. | Both have consequences outside the browser; inline keeps focus order simple and matches the page's style. |
| 9 | No "Disconnect" button. | Three ways to stop already exist: close the agent, pick another tile, make a new code. |
| 10 | Translate and Auto-labels still apply in agent mode; they are handed to the agent as instructions. | The user set them once; the writer changing should not silently drop them. |
| 11 | In this feature "your agent" always means the agent that writes issues. The existing Review button "Copy as prompt for a coding agent" keeps its label, but its success text changes from `Copied — paste it into your agent` to `Copied. Paste it into a coding agent` (required change in `CopyAgentPrompt`). | Two different jobs sit on the same screen; "your agent" must mean one thing. |
| 12 | Onboarding is unchanged. Agent mode is found in Settings. | It needs a terminal and an agent already installed; it is not a first-run default. |

## 2. Names and values kept in one place

The engineer should define these once (for example `src/agent/constants.ts`) and build every command,
sentence and label from them. The mockup uses the values below; none is final.

| Constant | Mockup value | Used in |
|---|---|---|
| `CONNECTOR_PACKAGE` | `speqify-mcp` | commands, JSON |
| `CONNECTOR_SERVER_NAME` | `speqify` | commands, JSON, help text |
| `CONNECTOR_RUNNER` | `npx -y` | commands, JSON |
| `RUN_COMMAND` | `/mcp__speqify__file-bugs` | step 4, panel tips |
| `RUN_SENTENCE` | `File my Speqify bugs` | step 4 for clients without slash commands |
| `DEFAULT_PORT` | `47600` | Advanced, status text, help |
| `NODE_REQUIREMENT` | `Node.js 20 or newer` | step 1 hint (drop it if the connector ships as a binary) |
| Pairing code | 8 characters shown as `XXXX-XXXX`, from `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (no `0 O 1 I L`) | step 1 |

Commands, built from the constants (`{code}` is the pairing code; append ` --port {port}` only when the
port differs from `DEFAULT_PORT`):

| Client | What the user copies |
|---|---|
| Claude Code | `claude mcp add --scope user speqify -- npx -y speqify-mcp --pair {code}` (on Windows `cmd /c npx`) |
| Codex | `codex mcp add speqify -- npx -y speqify-mcp --pair {code}` |
| Claude Desktop | JSON: `{ "mcpServers": { "speqify": { "command": "npx", "args": ["-y", "speqify-mcp", "--pair", "{code}"] } } }` (pretty-printed, 2 spaces) |
| Other | `npx -y speqify-mcp --pair {code}` |

`{agent}` in strings below is the client name the connector reports when it connects ("Claude Code",
"Codex", "Claude Desktop"); when it reports none, use "your agent".

## 3. Settings → Voice & AI (mockup: first frame, A2–A5)

### 3.1 Page heading

- Title: `Voice & AI` (unchanged).
- Sub: `A capture becomes an issue in two steps. First Speqify turns your voice into text. Then something writes the issue from that text and the page details. Choose each step below.`

Order of the page: Voice card, Writer card (with the selected option's setup inside), then, only in agent
mode, "Agent options", "What your agent sees" and "Help"; then the existing GPU status (when anything
runs in the browser), Microphone and Behaviour.

### 3.2 Voice card (Step 1)

Unchanged, with two additions:

- A `Step 1` pill at the right of the card header (decorative reinforcement; the `h2` stays `Voice`).
- Nothing else moves. The local/remote toggle, model size and download controls stay.

### 3.3 Writer card (Step 2)

`ModelCard` with icon `Sparkles`, title (`h2`) `Who writes the issue?`, flow line
`text → issue · writes the title, description, type & labels`, pill `Step 2`.

Body: a `role="group"` with `aria-label="Who writes the issue?"` holding four tiles. Tiles reuse the
`LocalQuality` tile: `<button type="button" aria-pressed>`, 2 columns, gap 10, selected =
`--sp-indigo-50` background and `--sp-indigo-300` border. Tile content is a title row (icon, name, chip
pushed right), one example line, and a four-row fact list. Make the tile a column flex container aligned
to the top so tiles in one row line up.

| Tile (id) | Icon | Title | Example line |
|---|---|---|---|
| `browser` | Lock | `In your browser` | `A small model that runs inside this browser.` |
| `localServer` | Layers | `A model server on this computer` | `Ollama, LM Studio or another server you run yourself.` |
| `cloud` | Globe | `A cloud AI API` | `OpenAI, OpenRouter or a compatible API, with your own key.` |
| `agent` | Terminal | `Your AI agent` | `Claude Code, Codex, Claude Desktop or another MCP client.` |

| Fact | `browser` | `localServer` | `cloud` | `agent` |
|---|---|---|---|---|
| Privacy | `The issue is written on this computer.` | `The issue is written on this computer.` | `Your note and page details go to that provider.` | `Your note, screenshot and frames go to your agent’s AI provider.` |
| Quality | `Basic. Can miss the issue type or the translation.` | `As good as the model you load.` | `High.` | `Highest. Follows your templates closely.` |
| Speed | `Seconds to a minute, depending on your computer.` | `Depends on the model and your computer.` | `A few seconds.` | `Not instant. Written in batches, when you ask your agent.` |
| Cost | `Free.` | `Free.` | `You pay the provider per use.` | `Uses the AI plan you already have.` |
| Setup | `One download, or none with Chrome’s built-in model.` | `Install a server, then paste its address.` | `Paste an API key.` | `One command. The Speqify panel stays open.` |

The Privacy line describes the writing step only. It does not say "nothing leaves this computer",
because Voice can use a remote API and the created issue goes to the tracker.

Chip on each tile (one of):

- Selected tile: `Selected` (`sp-chip-indigo`), as today.
- Not selected and usable right now: `Ready` (`sp-chip-success`).
- Not selected and not usable yet: `Not set up` (plain `sp-chip`).

"Usable" per tile: `browser` = Gemini Nano available or the Qwen model downloaded; `localServer` and
`cloud` = endpoint and model filled in (and a key for `cloud`); `agent` = a connector has paired at least
once with the current code. A button's whole content would become its name, so set it explicitly:
`aria-labelledby` points at the title and the chip, `aria-describedby` at the example line and the fact
list. A screen reader then hears "Your AI agent, Selected, toggle button, pressed" and then the facts.

Selecting a tile switches immediately (no Save button, as today) and shows that option's setup directly
under the grid. Nothing downloads and nothing connects just because a tile was selected, except that the
panel starts looking for the connector once `agent` is selected.

### 3.4 What appears under the grid

**`browser`** (A2): today's "Local" content, unchanged: the "Chrome Gemini Nano is ready" box, or the
Nano banner plus the Qwen download box (and the size picker when Voice is not local).

**`localServer`** (A3): the `RemoteForm` with these changes:

- Label `Server`; presets `Ollama` (`http://localhost:11434/v1`, `llama3.1`), `LM Studio`
  (`http://localhost:1234/v1`, model empty), `Other`. The existing Ollama note (`OLLAMA_ORIGINS…`) stays
  under the presets.
- Fields: `Server address`, `Model`. The API key field moves into a closed disclosure
  `My server needs an API key`.
- New button `Test connection` (secondary, small). It calls `{endpoint}/models`. Results, in a
  `role="status"` line next to the button:
  `The server answered. Model “{model}” is available.` /
  `The server answered, but it has no model named “{model}”.` /
  `No answer from {endpoint}. Is the server running?`
- Note under the form: `Calls {endpoint}/chat/completions.`
- The address may point anywhere (the field is not restricted). When its host is not `localhost`,
  `127.0.0.1` or `[::1]`, show a warning line under the field (`role="status"`, warning icon, `#7c2d12`):
  `This address is not on this computer. Your note and page details are sent to {host}.`

**`cloud`** (A4): the `RemoteForm` as today with presets `OpenAI`, `OpenRouter`, `Other`. Key hint:
`Stored only in your browser. Sent only to this endpoint.` Note:
`Calls {endpoint}/chat/completions. Works with OpenAI, OpenRouter (Claude, Gemini, …) or any OpenAI-compatible API.`

**`agent`**: section 4.

### 3.5 Behaviour rows

- `Detected language`: unchanged (it belongs to Voice).
- `Translate transcript to` is renamed `Write issues in`, description
  `The issue is written in this language, whatever language you spoke.` In agent mode add the sentence
  `Your agent gets this as an instruction.` Options unchanged (`Don’t translate` stays first).
  Reason for the rename: the setting has always described the issue, not the transcript.
- `Auto-suggest labels & type`: description
  `The writer picks the type and labels your tracker already has. Always editable before you create the issue.`
  When off in agent mode, the label list is not sent to the agent and its labels are ignored.

### 3.6 Privacy section (`SimpleSection`, "privacy")

Replace the last two bullets with:

- `With Voice on this device, your audio is transcribed here and never uploaded.`
- `Who writes the issue decides where your note goes: “In your browser” and “A model server on this computer” write the issue on this computer; “A cloud AI API” sends your note and page details to that API; “Your AI agent” sends your note, screenshots and page details to your agent’s AI provider.`

`PRIVACY.md`, the landing privacy page and the store listing need the same statement before release.

## 4. Agent setup (mockup: first frame, B1–B3)

Shown under the tile grid while `agent` is selected. Deep link: `options.html#voice:agent` scrolls to it
and runs the existing attention ring on the status strip (same mechanism as `#voice:mic`).

### 4.1 Voice reminder (A5)

First element under the grid:

- Voice ready: one quiet line with a check icon:
  `Your agent can’t hear audio, so Speqify still turns your voice into text first (step 1: {voice summary}).`
  `{voice summary}` = `Whisper base, on this computer` or `{model} at {host}`.
- Voice not ready: a warning status box (`role="status"`), title `Your agent can’t hear audio`, text
  `Speqify turns your voice into text first (step 1, Voice), and the Voice model isn’t downloaded yet.`,
  button `Download {whisper model}` (starts the same download as the Voice card). For remote voice with
  missing fields the button is `Set up Voice` and moves focus to the Voice card.

### 4.2 Heading and intro

`h3`: `Set up your AI agent`. Text:
`You record bugs one after another. They wait in a queue. When you ask your agent, it writes an issue for each one and sends it back here for you to review.`

### 4.3 Connection status strip (B1)

One box in the `LocalStatus` style, `role="status"` (polite). Exactly one state at a time:

| State | Icon / style | Title | Text | Button |
|---|---|---|---|---|
| `never` (no connector has paired with this code) | clock, neutral | `Not set up yet` | `Follow the steps below. This turns green when your agent connects.` | none |
| `panelClosed` | terminal, neutral | `Open the Speqify panel to connect` | `Speqify connects to your agent from the side panel, and the panel is closed.` | `Open the panel` |
| `waiting` (panel open, nothing listening) | spinner, neutral | `Waiting for your agent` | `Start your agent. Speqify checks 127.0.0.1:{port} every few seconds while the panel is open.` | none |
| `connected` | check, success | `Connected to {agent}` | `{n} captures are waiting for it.` / `1 capture is waiting for it.` / `No captures are waiting.` | none |
| `wrongCode` | warning, warn | `The pairing code doesn’t match` | `A Speqify connector is running, but it was started with a different code. Copy the command in step 1 and add it to your agent again.` | none |
| `foreign` | warning, warn | `Another program is using port {port}` | `Something answered on that port, but it isn’t the Speqify connector. Choose another port under Advanced.` | none |

`panelClosed` wins over `never` and `waiting` when the panel is closed and a code has paired before;
`never` shows only until the first successful pairing. `Open the panel` opens the side panel (Chrome
`sidePanel.open`, Firefox/Opera `sidebarAction.open`; both need the click's user gesture). The panel
publishes its connection state (for example in `storage.session`) so Settings can show it; Settings never
opens its own connection.

### 4.4 Numbered steps

An `<ol>`; each item has a numbered circle (`aria-hidden`, the list supplies the number), an `h4`
title and text.

**1. `Add the Speqify connector to your agent`**

- Text, per client: Claude Code and Codex: `Do this once. Pick your agent, then run the command in a terminal.`
  Claude Desktop: `Do this once. In Claude Desktop, open Settings → Developer → Edit Config. Add this to claude_desktop_config.json, then restart Claude Desktop.`
  Other: `Do this once. Add a local (stdio) MCP server named speqify that runs this command:`
- Client picker: four `aria-pressed` buttons in the `RemoteForm` preset style, in a
  `role="group" aria-label="Your agent"`: `Claude Code`, `Codex`, `Claude Desktop`, `Other`. The choice is
  stored (it only changes which instructions are shown) and defaults to `Claude Code`.
- Command block: dark `<pre>` with the command or JSON from section 2, the pairing code emphasised; the
  text wraps and is selectable. `Copy` button beside it; accessible name
  `Copy the command for {client}` (Claude Desktop: `Copy the configuration for Claude Desktop`). After a
  click the button reads `Copied` with a check for 2.5 s and a polite live region says `Command copied.`;
  on failure `Couldn’t copy. Select the text and copy it yourself.`
- Claude Desktop only, under the block:
  `If the file already has an mcpServers block, add only the "speqify" entry to it.`
- Pairing code row: label `Pairing code`, the code in large monospace
  (`aria-label` spells it out: `7 F 3 K, Q 9 W D`), the hint
  `Already part of the command above. Only a connector started with this code can talk to Speqify.` and
  the button `Make a new code`.
- `Make a new code` opens an inline confirmation right below the row (B3), focus moves to it:
  `Make a new pairing code? Your agent is disconnected until you add the new command to it. Your queue is kept.`
  Buttons `Make a new code` (primary) and `Keep this code`. Confirming generates a code, drops the
  current connection, sets the status to `never`, updates every command on the page, returns focus to the
  `Make a new code` button and announces `New pairing code made. Add the new command to your agent.`
- Hint: `Needs Node.js 20 or newer on this computer.`

A first pairing code is generated the first time the `agent` tile is selected; before that none exists.

**2. `Start your agent and keep the Speqify panel open`**
`Speqify connects from the side panel, on this computer only. When the panel is closed, your agent can’t reach your captures.`

**3. `Capture your bugs`**
`Record and talk as usual. After each capture, choose Next bug to start the next one right away.`

**4. `Ask your agent to write the issues`**

- Claude Code: `In Claude Code, run this command:` + block `/mcp__speqify__file-bugs` with `Copy`
  (`Copy the command /mcp__speqify__file-bugs`).
- Codex, Claude Desktop, Other: `In {client}, ask:` + block `File my Speqify bugs` with `Copy`
  (for Other: `In your agent, ask:`).

**5. `Review and create`**
`Each draft comes back to the panel as “Ready to review”. Open it, check it and click Create issue. Speqify creates the issue itself and attaches the screenshot and recording.`
With "Create issues without asking me" on, the text is instead:
`Speqify creates each issue as soon as your agent sends it. Links to the created issues appear in the panel’s queue.`

### 4.5 Agent options

Sub-heading `Agent options`, then a `Row` with a `Toggle`:

- Title `Create issues without asking me`.
- Description: `Speqify creates each issue in {tracker name} · {tracker sub} as soon as your agent sends the draft, and gives your agent the link. You don’t review the draft first.`
- Turning it **on** does not flip the switch at once. An inline confirmation appears under the
  description (B3): `Create issues without a review? Everything your agent writes goes straight to {tracker name} · {tracker sub}, where your team can see it.`
  Buttons `Turn on` (primary) and `Cancel`. Turning it off is immediate.
- No tracker connected: the switch is disabled and off; description becomes
  `Connect a tracker first. Speqify has nowhere to create issues yet.` followed by the link
  `Open Integrations`. If the tracker is removed later, the option turns itself off.
- Drafts that are already "Ready to review" when the option is turned on stay for review; it applies to
  drafts that arrive afterwards.

### 4.6 What your agent sees

Sub-heading `What your agent sees`, then an indigo note box that is always open (not a disclosure:
privacy text should not need a click). Two lists and one paragraph:

`Sent to your agent, for each capture`

- `The text of your voice note`
- `The screenshot, or a few still frames from the recording`
- `Reproduction steps, console errors and failed network requests`
- `The page address and title`
- `Your issue templates, your tracker’s label names and your language setting`

`Not sent to your agent`

- `Your recorded voice`
- `The full video (Speqify attaches it to the issue itself)`
- `Your tracker token and AI keys`
- `Captures you saved as drafts without queueing them`

`Your agent sends what it reads to its AI provider (for example Anthropic or OpenAI), under your plan’s terms. Blur personal data (Settings → Privacy) is applied before anything leaves the panel.`
"Blur personal data" links to the Privacy section. If blur is off, append:
`It is off right now.`

### 4.7 Help

Sub-heading `Help`, a card of native `<details>` disclosures (all closed by default):

1. `It says “Waiting for your agent”`
   1. `Check that your agent is running. The connector only runs while the agent does.`
   2. `In Claude Code, run /mcp and check that speqify is listed as connected.` (shown for Claude Code;
      for other clients: `Check your agent’s MCP server list for speqify.`)
   3. `Check that the Speqify panel is open in this browser.`
   4. `If you made a new pairing code, add the new command to your agent again.`
2. `I closed the Speqify panel`:
   `Open it again ({open shortcut}). Your queue is saved. Captures the agent was writing go back to “Waiting for the agent”; ask your agent to run the command again.`
3. `My agent says the port is already in use`:
   `The connector may already be running in another agent window, for example a second Claude Code session or Claude Desktop. Only one of them can use the port: close the other window, or ask that agent instead. If no other agent is running, another program has port {port}: open Advanced below, choose another port, then copy the command again and add it to your agent.`
   (Each agent session starts its own connector, so a second session is the likeliest cause; changing
   the port does not help there.)
4. `Advanced`: field `Connector port` (numeric input, 1024–65535, default `DEFAULT_PORT`), ghost button
   `Reset to {DEFAULT_PORT}`, hint
   `Speqify talks to the connector at 127.0.0.1 on this port. If you change it, the command in step 1 changes too: add it to your agent again.`
   Invalid value: `Use a number from 1024 to 65535.` (the old port stays in use until the value is valid).

## 5. Side panel in agent mode

Everything in this section applies only when the writer is `agent`. With any other writer the panel
behaves exactly as today.

### 5.1 Item states

A queue item is a saved draft (`DraftRecord`) with queue data. States and what moves them:

| State | Row status text | Icon | Entered when | Row action |
|---|---|---|---|---|
| `transcribing` | `Transcribing your note…` | spinner | capture stopped with audio | delete |
| `needsVoice` | `Can’t transcribe yet` + `The Voice model isn’t downloaded. This capture continues by itself once it is.` | warning | transcription can't start | `Open Voice & AI settings` |
| `waiting` | `Waiting for the agent` (append ` · no voice note` when there is none) | clock | transcript ready, or no audio | delete |
| `writing` | `Agent is writing…` | spinner | the agent fetched the capture | delete |
| `ready` | `Ready to review · {Type}` | pencil | the agent sent a valid draft | `Review` |
| `creating` | `Creating the issue…` | spinner | auto-create, or Create issue clicked | none |
| `created` | `Created · {issue key}` | check | tracker returned the issue | `Open` |
| `failed` | `Failed` + reason | warning | see reasons below | per reason |

Failure reasons and actions:

| Reason text | Actions |
|---|---|
| `Your agent stopped before it sent a draft.` (agent reported an error or gave the item up) | `Send again`, `Write it myself` |
| `Your agent’s draft had no title.` (invalid draft) | `Send again`, `Write it myself` |
| `Couldn’t transcribe your note: {error}` | `Try again`, `Write it myself` |
| Status `Couldn’t create the issue`, text `{Tracker} answered: {error}. The draft is kept.` (auto-create failed) | `Review` |

Rules:

- Losing the connection (agent closed, panel closed) is not a failure: `writing` items return to
  `waiting`.
- `Send again` moves the item to `waiting`. `Write it myself` opens Review with today's stub draft
  (transcript as the description) and takes the item out of the queue; "Save for later" there makes it an
  ordinary saved draft.
- Transcriptions run one at a time, oldest first, while the panel is open.
- Item title: the agent's title once there is a draft; before that the first 60 characters of the
  transcript in quotes; before that `Capture on {host}`.
- Created items stay listed until the user clears them. This is new: today a draft record is deleted
  after a successful send. In agent mode keep a slim record instead (title, issue key and link; the
  recording and page context are removed from storage). As today, when the tracker reports an attachment
  warning the recording is kept; the row then shows the warning text under `Created · {issue key}`,
  followed by `The recording is kept.`, with the actions `Open` and `Review`.
- Switching to another writer keeps every item. Items without a draft appear as ordinary saved drafts
  (Resume opens Review with the stub draft); `ready` items stay reviewable. Switching back to `agent`
  resumes them as `waiting`: the user queued them for the agent themselves.
- Drafts saved with "Save for later" are never queued automatically (see 5.4, Saved drafts).

### 5.2 Capture home (C1)

- The Drafts nav button becomes the queue button: list icon, `title="Agent queue"`. The badge counts the
  items that need the user: `ready` plus `failed`/`needsVoice`, not everything in the list. Accessible
  name: `Agent queue`, followed by the non-zero parts: `, {r} ready to review` and
  `, {a} need attention` (`1 needs attention`).
- Under the header, the **connection line**: a full-width button that opens Settings at
  `#voice:agent`. Text and style:
  - connected: green tint, filled dot, `Connected to {agent}` and, when items wait, ` · {n} waiting`.
  - anything else: neutral, hollow dot, `Agent not connected · captures will wait`, trailing link text
    `Set up`.
  Accessible name: the visible text plus `. Open agent settings.`
- Under the connection line, at most **one warning banner** in the existing `aiNotReady` style (amber
  button that opens Settings). Priority order and strings (C7):
  1. Voice not ready (existing strings, unchanged): `Download the local Voice model in Settings → Voice & AI so your recording can be transcribed.` / `Add your Voice (transcription) API endpoint, key and model in Settings → Voice & AI.` Link text `Open Voice & AI settings →`.
  2. Wrong pairing code: `Your agent’s Speqify connector uses a different pairing code, so it can’t read your captures.` Link `Fix it in Settings →` (opens `#voice:agent`).
  3. Foreign program on the port: `Another program is using port {port}, so Speqify can’t reach your agent.` Link `Change the port in Settings →`.
  4. No tracker: `No tracker is connected. Your agent can write the drafts, but Speqify can’t create the issues.` Link `Connect a tracker →` (opens Integrations).
- None of these disables **Start recording**. In agent mode `aiReady` must not require a drafting model:
  the banner logic uses `transcribeReady` only.

### 5.3 End of a capture (C2, C8)

Replaces the Transcribing → Review sequence. Shown immediately after Stop (recording), after the voice
note (screenshot with mic), or after the shot (screenshot without mic). Layout follows the existing
Success screen.

- Check icon, `h1` `Added to the agent’s queue` (focused when the screen opens, as other screens do).
- Sub line: `{n} captures are waiting for your agent.` / `1 capture is waiting for your agent.`
- The item as a card: thumbnail, title, and its live status (`0:42 · Transcribing your note…`, then
  `0:42 · Waiting for the agent`). Not a button.
- A tip, by connection state:
  - connected, Claude Code: `When you’re done, run /mcp__speqify__file-bugs in Claude Code.`
  - connected, other clients: `When you’re done, ask {agent}: “File my Speqify bugs”.`
  - not connected: the neutral connection line (`Agent not connected · captures will wait`, `Set up`).
- No voice note (C8): sub line `No voice note was recorded.` and a field
  `Add a note for your agent (optional)` (textarea, placeholder
  `What went wrong? What did you expect?`, hint
  `Without a note, your agent writes the issue from the screenshot, the steps and the errors only.`).
  The text is saved as the item's transcript when the user leaves the screen. The item is offered to the
  agent only after the user leaves this screen, so a half-typed note is never sent.
- Footer:
  - `Next bug` (primary, plus icon): starts a new capture at once with the same capture options: the same
    code path as Start on the capture home (area/element picker, share prompt or screenshot). The click
    is the user gesture `getDisplayMedia` needs.
  - `Done, show the queue` (secondary): opens the queue.
  - `Write it myself` (ghost): takes this capture out of the queue and opens Review with the stub draft.
    If transcription is still running, the existing Transcribing screen shows until it finishes.
- A capture that fails before anything was recorded (share prompt cancelled, mask failure) behaves as
  today and adds nothing to the queue. A recording stopped by the mask failure is queued, and the
  existing error text is shown on this screen in the existing red alert box.

### 5.4 Agent queue (C3, C4)

Replaces the Saved drafts screen while the writer is `agent`.

- Header: `h1` `Agent queue`, Settings button. Then the connection line (same component as on the
  capture home) and the same single warning banner.
- Tip box, shown when at least one item is `waiting` and the agent is connected:
  `{n} captures are waiting. In Claude Code, run /mcp__speqify__file-bugs` with an icon button
  (`aria-label="Copy the command"`, `title` the same). Other clients:
  `{n} captures are waiting. Ask {agent}: “File my Speqify bugs”` with the same copy button
  (`Copy the sentence`). Not connected: no tip (the connection line already says why nothing moves).
- Groups, each an `h2` with a count, in this order; empty groups are not rendered:
  1. `Ready to review · {n}`: `ready` items, oldest first. Action `Review` (primary, small;
     `aria-label="Review: {title}"`).
  2. `In progress · {n}`: `creating`, `writing`, `waiting`, `transcribing`, in that order.
  3. `Needs attention · {n}`: `failed` and `needsVoice`, with reason text and their actions under the
     status.
  4. `Created · {n}`: newest first, action `Open` (`aria-label="Open issue {key}: {title}"`, opens the
     issue in a new tab). The group heading has a text button `Clear list` that removes created items
     from the list (the issues are untouched); it announces `Created issues cleared from the list.`
  5. `Saved drafts · {n}`: ordinary drafts, row text `{age} · video · not sent to the agent`, action
     `Resume` as today. No "send to agent" action in this version: a draft the user already edited by
     hand is finished in Review. (One line to add later if testers ask for it.)
- Every row except `creating` and `created` has the existing trash icon button
  (`aria-label="Delete capture: {title}"`). Deleting an item the agent is writing discards the draft when
  it arrives. Deletion is immediate, as for drafts today.
- A row's status is text plus an icon; colour only reinforces it (indigo for ready, green for created,
  red for failed).
- Footer: `Back to capture` (secondary, full width), as today.
- Empty queue (C4): connection line, then centred `Nothing in the queue` (a visible `h2`; the `h1` stays
  `Agent queue`), text
  `Captures you record wait here until your agent writes the issues. You can record now and start your agent later.`
  and the button `Capture a bug`.

### 5.5 Review, opened from the queue (C5)

The existing Review screen with these differences:

- A strip at the top: a ghost button `Queue` with a back arrow (`aria-label="Back to the queue"`; the
  item stays `ready`, edits are kept), and the chip `Written by {agent}`.
- The screen-reader `h1` stays `Review the issue`.
- Footer: `Create issue` (unchanged, disabled without a tracker or a title, with the existing
  "connect a tracker" notice). `Copy as prompt for a coding agent` unchanged. Below: `Discard`
  (deletes the item) and `Ask the agent again` in place of `Save for later`. `Ask the agent again` puts
  the capture back to `waiting` and drops the draft; it asks for no extra input.
- Opened through `Write it myself`, Review is today's screen without the strip chip; the footer keeps
  `Save for later`.
- If a draft arrives from the agent for a capture the user has open through `Write it myself`, the draft
  is dropped (the user took that capture out of the queue).

After **Create issue** the existing Sending and Success screens run (C6). On Success, in agent mode:

- Primary button: `Review the next one ({n} left)` when other items are `ready` (opens the oldest),
  otherwise `Back to the queue`.
- Secondary row: `Back to the queue` (hidden when it is already the primary) and `Capture another`.
- The item becomes `created`; the connector is told the issue key and link so the agent can report it.

### 5.6 Create issues without asking me

When the option is on and a draft arrives: the item goes `writing` → `creating` → `created` without a
`ready` stop, using the same include defaults as Review (errors, network, steps, recording when the
tracker can host it). The agent receives the issue link. A tracker error makes the item `failed` with
`Couldn’t create the issue` and the action `Review`, which opens Review with the draft and the error in
the existing alert box. The capture home's connection line then reads, for example,
`Connected to Claude Code · 1 waiting`, and the badge counts only failures.

### 5.7 Panel closed or reloaded

Queue items live in IndexedDB with the drafts, so nothing is lost. When the panel opens: `writing` and
`creating` items return to `waiting` / `ready`, transcription resumes, the connection is retried. Closing
the panel during a recording behaves as today.

## 6. Copy rules

- Sentence case, full stops, no exclamation marks, no "please", no "simply".
- "your agent" for the issue writer; "{agent}" (Claude Code, …) once connected; never "the AI".
- "capture" before an issue exists, "draft" for what the agent sends back, "issue" once it is in the
  tracker. "Queue" for the list.
- "on this computer" instead of "locally" or "on-device" in new text; "your browser" for storage.
- Numbers: `1 capture is waiting`, `{n} captures are waiting`; never "capture(s)".

## 7. Accessibility (WCAG 2.2 AA)

Structure and names:

- One `h1` per screen as today: `Voice & AI`, `Agent queue`, `Added to the agent’s queue`,
  `Review the issue` (screen-reader only), `Issue created`. On the Settings page: card titles and the
  sub-headings `Agent options`, `What your agent sees`, `Help` are `h2` (make the existing `Microphone`
  and `Behaviour` labels `h2` too; they are plain `div`s today); `Set up your AI agent` and the two list
  titles in "What your agent sees" are `h3`; step titles are `h4`. In the panel, queue groups and
  `Nothing in the queue` are `h2`.
- Tiles, client picker and presets are `aria-pressed` buttons inside a labelled `role="group"`.
  Switches are `role="switch"` with the row title as the name and the description as
  `aria-describedby` (existing `Toggle`).
- Steps are an `<ol>`; number circles are `aria-hidden`.
- Queue groups are `<ul>` lists; each row is an `<li>`; the row itself is not a button, its actions are.
- Icon-only buttons: `Agent queue[, {r} ready to review][, {a} need attention]`, `Settings`, `Copy the command`,
  `Delete capture: {title}`. Each also has a `title` with the same text.
- The pairing code has an `aria-label` that separates the characters; the command blocks are plain text
  a screen reader can read and the user can select.
- Disclosures are native `<details>`/`<summary>`.

Announcements. One visually hidden `role="status"` (polite) region per surface (panel, Settings); rows
carry no `aria-live` of their own:

| Event | Announcement |
|---|---|
| Agent connects | `Connected to {agent}.` |
| Connection lost | `Agent disconnected. Captures will wait.` |
| Wrong code detected | `Your agent’s connector uses a different pairing code.` |
| Draft arrives | `Draft ready to review: {title}.` (several within 2 s: `{n} drafts ready to review.`) |
| Auto-created | `Issue created: {key}, {title}.` |
| Item fails | `Couldn’t finish “{title}”: {reason}` |
| Copy | `Command copied.` / `Link copied.` |
| New code | `New pairing code made. Add the new command to your agent.` |
| Transcription done | nothing (the row text changes; announcing every one would be noise) |

The end-of-capture heading keeps `aria-live="polite"` like the existing Success heading. The settings
status strip is its own `role="status"`, so its state changes are read without the hidden region
repeating them.

Focus:

- A screen that opens moves focus to its `h1` (`tabindex="-1"`), as today. After the heading, tab order
  on the end-of-capture screen is: note field (if shown), connection line, `Next bug`,
  `Done, show the queue`, `Write it myself`.
- Queue tab order follows reading order: Settings, connection line, banner, copy button, then each row's
  action and delete button, then `Back to capture`.
- When a row leaves the list because of the user's action (delete, clear), focus moves to the next row's
  first action, or to the group heading's successor when the group is now empty. Rows that move by
  themselves (status changes) never move focus.
- Inline confirmations take focus on their first button and return it to the control that opened them.
- Sticky bars (the Settings top bar, the panel footer) must not cover the focused control: give the
  scroll containers `scroll-padding-top`/`-bottom` equal to the bar heights (2.4.11 Focus Not Obscured).

Contrast and size:

- Body and hint text use `--sp-text-2`/`--sp-text-3`; do not use `--sp-text-4` on `--sp-surface-2` or
  tinted boxes (it falls below 4.5:1 there).
- Warning boxes use `#7c2d12` text on `--sp-warn-bg` (existing banner colours), not `--sp-warn` for
  body text. `--sp-success` on `--sp-success-bg` and `--sp-indigo-700` on `--sp-indigo-50` pass 4.5:1.
- Status never relies on colour: every state has its own icon and words. The connection dot is filled
  when connected and hollow otherwise.
- Targets are at least 24×24 CSS px (2.5.8); icon buttons stay 34–38 px as today.
- Spinners follow the existing `prefers-reduced-motion` rule in `tokens.css`.
- The command blocks wrap instead of scrolling sideways, so the panel and Settings reflow at 320 px
  width and 200 % zoom.

## 8. Mapping existing settings to the four options

Nobody is moved to agent mode, and no existing user sees a different writer after the update.

Suggested stored shape (names are the engineer's call):

```ts
type DraftWriter = "browser" | "localServer" | "cloud" | "agent";

interface AiConfig {
  // unchanged: voiceMode, voiceRemote, localTier, speechDownloaded, llmDownloaded,
  //            detectedLang, translateTo, autoLabels
  draftWriter: DraftWriter;          // replaces draftMode
  draftLocalServer: RemoteEndpoint;  // preset: "ollama" | "lmstudio" | "custom"
  draftCloud: RemoteEndpoint;        // preset: "openai" | "openrouter" | "custom"
  agent: {
    pairingCode: string;             // "" until the agent tile is first selected
    port: number;                    // DEFAULT_PORT
    client: "claude-code" | "codex" | "claude-desktop" | "other";
    autoCreate: boolean;             // false
    paired: boolean;                 // a connector has connected with this code
  };
}
```

Migration from today's `draftMode` + `draftRemote`:

The stored `preset` cannot be trusted to say where the endpoint is: editing the Endpoint URL in today's
form leaves the preset unchanged, so a blob with preset `ollama` can point at a remote host. Classify by
the endpoint's host, and use the preset only to choose which preset button is highlighted.

`isLoopback(endpoint)` = the URL parses and its host is `localhost`, `127.0.0.1` or `[::1]`.

| Stored today | `draftWriter` | `draftRemote` is copied to |
|---|---|---|
| `draftMode: "local"`, loopback endpoint | `browser` | `draftLocalServer` |
| `draftMode: "local"`, any other endpoint | `browser` | `draftCloud` |
| `draftMode: "remote"`, loopback endpoint | `localServer` | `draftLocalServer` |
| `draftMode: "remote"`, any other endpoint (or an unparsable URL) | `cloud` | `draftCloud` |

Preset after the copy: in `draftLocalServer`, `ollama` stays `ollama`, everything else becomes `custom`;
in `draftCloud`, `openai` and `openrouter` stay, everything else becomes `custom`. (`custom` is shown as
"Other".)

- The endpoint that receives no data keeps its defaults: `draftLocalServer` = Ollama
  (`http://localhost:11434/v1`, `llama3.1`, no key), `draftCloud` = today's default (OpenRouter).
- A model server on another machine in the user's network lands in `cloud` under this rule. That is
  the safe label: its tile says data leaves this computer. A user who later types such an address into
  "A model server on this computer" gets the warning line from 3.4.
- `voiceMode`/`voiceRemote` are untouched. `agent` gets defaults.
- `merge` in `store.ts` runs `migrateAi` on every hydrate, so the migration must be idempotent: when
  `draftWriter` is present, only backfill missing fields; otherwise derive it from `draftMode` and leave
  `draftMode`/`draftRemote` out of the new state.
- Readiness helpers in `src/ai/index.ts`: `draftReady` becomes per writer (`agent` → always true for
  capture purposes); `aiReady`/`aiReason` in agent mode depend on transcription only. The existing
  reason strings for the other three writers stay, with "AI (drafting) API" wording kept for `cloud`
  and, for `localServer`: `Add your model server’s address and model in Settings → Voice & AI.`
- `DraftRecord` gains optional queue data (state, agent name, failure reason, issue key and link). Old
  records have none and are ordinary saved drafts.

## 9. What the UI needs from the connector

Not a protocol design; only the facts the screens above depend on.

- A way to tell apart: no answer on the port, a Speqify connector that rejects the code, and anything
  else answering.
- The client's display name on connect.
- Events: the agent took a capture, sent a draft for it, or gave it up with a reason.
- A reply channel for the created issue's key and link (after Create issue or auto-create).
- The per-capture payload listed in 4.6, plus the instructions derived from "Write issues in" and
  "Auto-suggest labels & type".

## 10. Open points for the owner

5. Several agent sessions at once. Each session starts its own connector and only one can bind the
   port, so a second Claude Code window (or Claude Code plus Claude Desktop) fails to start it. The UI
   only explains this in Help. A connector that hands over to, or forwards to, the instance already
   running would remove the problem; that is a connector decision.

1. Final package name, distribution (npm vs binary) and default port: change section 2 only.
2. How Claude Code names the connector's command (`/mcp__speqify__file-bugs` here) and whether Codex and
   Claude Desktop surface it as a command; until verified, those clients get the plain sentence.
3. Whether "Saved drafts" should get a "Send to the agent" action (left out on purpose, see 5.4).
4. Renaming "Translate transcript to" to "Write issues in" touches existing users' Settings; it can be
   dropped without affecting the rest.
