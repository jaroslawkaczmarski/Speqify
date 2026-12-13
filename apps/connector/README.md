# speqify-mcp

Lets your own AI agent write the issues for the bugs you record with
[Speqify](https://speqify.app), the browser extension that turns a screen recording and a spoken
note into an issue in GitHub, GitLab, Jira or Linear.

You record bugs one after another in Speqify's side panel, talking through each one. Then your
agent (Claude Code, Codex, Claude Desktop or any other MCP client) reads each report through this
connector: your note (transcribed by Speqify), the page, the reproduction steps, console and
network errors, the screenshot and frames from the recording, your issue templates and your
tracker's labels. It writes the issue and sends it back; Speqify creates it with its own tracker
connection, with the screenshot and recording attached, or keeps it for you to review first.

## Set it up

1. In Speqify, open **Settings → Voice & AI** and choose **Your AI agent**.
2. Copy the command Speqify shows for your agent. It holds a pairing code, so only your Speqify
   can talk to this connector. For Claude Code it looks like:

   ```sh
   claude mcp add --scope user speqify -- npx -y speqify-mcp --pair 7F3K-Q9WD
   ```

   On Windows, the commands Speqify shows start it through `cmd /c npx` (for Claude Desktop:
   `"command": "cmd"` with `/c` and `npx` first in `args`), which agents need there. If you added the connector before with another pairing
   code or port, remove it first (`claude mcp remove --scope user speqify`).

3. Record a few bugs with Speqify. Keep its side panel open.
4. In your agent, run the connector's prompt (`/mcp__speqify__file-bugs` in Claude Code) or just ask it
   to file the Speqify bug reports.

## What it does and doesn't do

- It's an MCP server over stdio, started by your agent. While it runs, it listens on
  `127.0.0.1:47600` (change it with `--port`, and set the same port in Speqify), and only answers
  Speqify's own extension pages that send the pairing code. Speqify's side panel long-polls
  `POST /poll` for the agent's requests and answers each with `POST /reply`.
- It never sees your tracker token: Speqify creates the issues.
- What your agent reads goes to your agent's AI provider, under your own account and plan.
  Speqify's "Blur personal data" applies to the screenshot and the recording before anything is
  captured.

## Tools

| Tool | What it does |
|---|---|
| `list_bugs` | The bug reports queued in Speqify, with their status |
| `get_bug` | One report: note, page context, screenshot, recording frames, templates, labels |
| `submit_issue` | Sends the issue back; Speqify creates it or keeps it for review |

Prompt: `file-bugs` writes and submits an issue for every waiting report.

Options: `--pair <code>` (required), `--port <port>` (default 47600). The same can be set with the
`SPEQIFY_PAIR` and `SPEQIFY_PORT` environment variables.

MIT licensed.
