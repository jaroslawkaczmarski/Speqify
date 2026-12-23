# Privacy Policy

_Last updated: 2026-12-23_

Speqify is a browser extension that turns a screenshot or screen recording, plus your voice
note, into a structured issue and submits it to your issue tracker. **Speqify has no backend
and no user accounts.** We do not operate any servers and do not collect analytics or
telemetry. **None of your data is ever sent to us**: there is nothing to send it to.

This policy explains what data Speqify handles, where it stays, and the only cases in which
data leaves your browser.

## The short version

- **No Speqify servers, no accounts, no telemetry.**
- Your settings, tracker tokens and AI keys are stored **only in your browser**.
- Data leaves your browser only when you act, and only to **services you configure
  yourself**: your issue tracker, and optionally an AI service you choose (a speech or model
  server, a cloud API, or your own AI agent).
- Your voice is recorded only while you record with the microphone on. It is part of the
  screen recording, which stays in your browser unless you attach it to an issue or have
  chosen a cloud speech API to transcribe it (then only the sound is sent there).

## What Speqify stores, and where

All of the following stays on your device and is never transmitted to us:

- **Settings** (selected tracker, AI configuration, capture defaults, ticket templates), in
  the browser's extension storage.
- **Tracker tokens and AI API keys** that you enter, and the GitHub sign-in token if you use
  "Sign in with GitHub", in the browser's extension storage. Each one is sent only to the service it belongs to, to authenticate the requests you
  trigger.
- **Drafts**, in the browser's IndexedDB. Speqify saves each capture there by itself, a
  recording while it is still being made, so closing the panel doesn't lose it. A capture stays,
  with its recording, until you create its issue, discard it or delete the draft. Captures waiting for your AI agent are kept
  there too, with the voice note until it is transcribed; once an issue is created, only its
  title and link stay listed until you clear the list.
- **On-device AI models**, if you download them, in the browser's cache.

Uninstalling the extension removes this local data.

## What Speqify reads on the pages you visit

- **In the background, on every page.** Speqify keeps a small buffer in the page's own
  memory of the page's console errors and warnings, uncaught JavaScript errors, and failed
  network requests (method, address without its query string, and status code), at most the
  last 100 of each. This is so that an issue you file includes what went wrong *before* you
  opened Speqify. The buffer never leaves the page unless you start a capture, and it is gone
  when the page closes.
- **During a capture you start:** the page's address and title, a screenshot or screen
  recording, the buffers above, and a timeline of reproduction steps (clicks, typing into
  fields, the Enter, Escape and Tab keys, scrolling, navigation). Password, payment and one-time-code fields are
  never recorded verbatim. All of it is shown to you for review before anything is sent.
- **The microphone,** only while you record with it on. Your voice note is transcribed (on
  your device by default) to draft the issue.

**Blur personal data** (optional, off by default) blurs personal fields and paints over
email addresses and phone numbers on the page while you capture, and hides the same values in
the recorded steps. It is best-effort and does not cover everything; check a capture before
you share it.

## The only data that leaves your browser

Speqify sends data only to the third-party services **you** configure, and only when you
act:

1. **Your issue tracker**: Jira, GitHub, Linear or GitLab, including self-hosted instances
   at a domain you provide. When you create an issue, Speqify sends the ticket (title,
   description, type, priority, labels and the captured page context you kept) to that tracker's API with
   the token you provided. Where the tracker accepts uploads (Jira, Linear, GitLab), the
   screenshot is attached, and so is the screen recording, including your voice, unless you
   untick "Attach the recording to the issue". GitHub's API has no attachment upload, so for
   GitHub they are attached only if you turn on attachments for that connection: Speqify then
   commits them to a `speqify-attachments` branch of the repository, where anyone who can read
   the repository can open them (everyone, in a public repository) until someone deletes
   them. When it drafts a ticket with automatic labels on, and just before it creates an issue,
   Speqify also reads from the tracker, with the same token, what labels, issue types and
   priorities the project has, so it uses only those; these requests send nothing from your
   capture. Your use of that tracker is
   governed by **its** privacy policy.

   Speqify asks the tracker for two more things only when you press a button for them: the list
   of projects, repositories or teams your connection reaches, so you can pick where an issue
   goes, and open issues similar to yours ("Look for similar issues"), for which it sends the
   words of the issue's title to the tracker's search. If you choose "Sign in with GitHub", you
   approve Speqify's GitHub App on github.com and pick the repositories it may use; Speqify gets
   a token from GitHub that reaches only those repositories (issues, plus their files for the
   optional attachments), keeps it in your browser and renews it with GitHub while you use it.
2. **An AI service you choose (optional).** By default, transcription and drafting run in
   your browser: Whisper and a small Qwen model, or Chrome's built-in Gemini Nano where
   available. You can choose instead:
   - for **transcription**, a speech server you run on your computer or a cloud speech API
     (OpenAI-compatible). Speqify sends it the sound of your voice note alone, as audio, never
     the video.
   - for **drafting**, a model server you run on your computer (for example Ollama) or a cloud
     API (for example OpenAI or OpenRouter). Speqify sends it the transcript and the captured
     page context, as text. Pictures go along only if you turn on "Let the model see the page"
     (off by default): then it also gets the screenshot, or up to four still frames of the
     recording.

   Each request goes to **that** address, with your key when it needs one.
3. **Your own AI agent (optional).** If you choose "Your AI agent" in Settings, a small program
   you install yourself, the Speqify connector, runs on your computer as a tool of your agent
   (for example Claude Code). While the side panel is open, Speqify talks to it over your
   computer's local network interface (`127.0.0.1`) only, with a pairing code that you copy into
   the connector, so other programs and web pages can't read your captures. When your agent asks,
   Speqify gives it a queued capture: the transcript, the page's address and title, the steps,
   console and network errors, the screenshot and a few still frames from the recording, plus
   your tracker's name, labels and templates. It never gives the agent your tracker token or the
   recording file. The agent sends back the issue text, and Speqify creates the issue with your
   tracker as described above. What the agent reads is sent to **its** AI provider under the
   agent's own account and terms; Speqify never starts the agent and never sees its sign-in.

Before page context is sent or included in an issue, query strings are removed from
addresses and common token formats are scrubbed.

**Model downloads.** On-device AI models are downloaded from a public model host (Hugging
Face) only after you choose to download them in Settings. That host sees an ordinary download
request, as with any website.

"Copy as prompt for a coding agent" only places text on your clipboard.

Speqify is not a party to any of these transfers beyond making the request you asked for in
your browser; it receives no copy of the data.

## Permissions

- **Access to all websites** lets Speqify's page scripts run on any page you may want to
  file an issue from (see "What Speqify reads" above), and lets Speqify call your tracker and
  AI APIs directly, including self-hosted ones at any address and the local connector of your
  AI agent (browsers otherwise block these cross-origin calls). It is **not** used to monitor your browsing: no browsing history or
  page data is collected or sent to us.
- **Side panel, active tab, tabs, scripting and storage** are used to show the Speqify
  panel, read the current tab's address and title, capture it, add Speqify's page scripts to
  tabs that were already open when it was installed or updated, and keep your settings
  locally.

## Children

Speqify is a developer tool and is not directed to children under 13.

## Changes

If this policy changes, the "Last updated" date above changes. Material changes are noted in
the extension's changelog.

## Contact

Questions or requests: open an issue at
<https://github.com/jaroslawkaczmarski/Speqify/issues>.

Speqify is open source under the MIT license; you can read exactly what it does in the
source code.
