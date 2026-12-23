// Speqify connector: an MCP server the user's own AI agent (Claude Code, Codex, Claude Desktop…)
// starts over stdio. It lets the agent read the bug reports queued in Speqify's side panel and
// send back the issues it writes; Speqify then creates them with its own tracker connection, so
// tracker tokens, screenshots and recordings never leave the browser except to the tracker.
//
// The panel reaches this process over loopback: it long-polls POST /poll on 127.0.0.1:<port>
// with the pairing code Speqify showed in Settings. Requests without that code, or from a
// web page rather than an extension, are refused. Nothing listens on other interfaces.
//
// stdout belongs to the MCP protocol: log only to stderr.
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { Bridge, BridgeError } from "./bridge.js";
import { FILE_BUGS_PROMPT, SERVER_INSTRUCTIONS } from "./text.js";

declare const __VERSION__: string;
const VERSION = typeof __VERSION__ === "string" ? __VERSION__ : "0.0.0-dev";

export const DEFAULT_PORT = 47600;

function parseArgs(argv: string[]): { pair: string; port: number } {
  let pair = process.env.SPEQIFY_PAIR ?? "";
  let port = Number(process.env.SPEQIFY_PORT ?? DEFAULT_PORT);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (a === "--pair") pair = argv[++i] ?? "";
    else if (a.startsWith("--pair=")) pair = a.slice(7);
    else if (a === "--port") port = Number(argv[++i]);
    else if (a.startsWith("--port=")) port = Number(a.slice(7));
    else if (a === "--version") {
      console.log(VERSION);
      process.exit(0);
    } else if (a === "--help" || a === "-h") {
      console.error(
        "Usage: speqify-mcp --pair <code> [--port <port>]\n" +
          "Add it to your AI agent with the command Speqify shows in Settings → Voice & AI.",
      );
      process.exit(0);
    }
  }
  if (!pair) {
    console.error("speqify-mcp: missing --pair <code>. Copy the command from Speqify's Settings.");
    process.exit(2);
  }
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    console.error(`speqify-mcp: --port must be a number from 1024 to 65535, not ${port}.`);
    process.exit(2);
  }
  return { pair: pair.trim().toUpperCase(), port };
}

const { pair, port } = parseArgs(process.argv.slice(2));
const server = new McpServer(
  { name: "speqify", version: VERSION },
  { instructions: SERVER_INSTRUCTIONS },
);

/** The agent's name, for "Connected to Claude Code" in Speqify: from the 2025-era handshake,
 *  or from the identity a 2026-era client sends with each request. */
let seenClient: string | null = null;
function clientName(): string | null {
  const info = server.server.getClientVersion() as { name?: string; version?: string } | undefined;
  return info?.name ? `${info.name}${info.version ? ` ${info.version}` : ""}` : seenClient;
}
function noteClient(ctx: unknown) {
  const envelope = (ctx as { mcpReq?: { envelope?: Record<string, unknown> } })?.mcpReq?.envelope;
  const info = envelope?.["io.modelcontextprotocol/clientInfo"] as
    | { name?: string; version?: string }
    | undefined;
  if (info?.name) seenClient = `${info.name}${info.version ? ` ${info.version}` : ""}`;
}

const bridge = new Bridge({ pair, port, version: VERSION, clientName });

/** A tool's error as the agent should see it: what went wrong and what the user can do. */
function failure(e: unknown) {
  const text = e instanceof BridgeError || e instanceof Error ? e.message : String(e);
  return { isError: true, content: [{ type: "text" as const, text }] };
}

server.registerTool(
  "list_bugs",
  {
    title: "List Speqify bug reports",
    description:
      'List the bug reports queued in Speqify\'s side panel, with their status. Reports waiting for an issue have status "waiting".',
    inputSchema: z.object({}),
  },
  async (_args, ctx) => {
    noteClient(ctx);
    try {
      const res = (await bridge.ask("list", {})) as { text: string };
      return { content: [{ type: "text" as const, text: res.text }] };
    } catch (e) {
      return failure(e);
    }
  },
);

server.registerTool(
  "get_bug",
  {
    title: "Read one Speqify bug report",
    description:
      "Everything Speqify captured for one report: the tester's spoken note (transcribed), the page, reproduction steps, console and network errors, the screenshot and key frames of the recording, the issue template for each type, the tracker's labels and the language to write in.",
    inputSchema: z.object({ id: z.string().describe("The report's id from list_bugs") }),
  },
  async ({ id }, ctx) => {
    noteClient(ctx);
    try {
      const res = (await bridge.ask("get", { id }, 90_000)) as {
        text: string;
        images: { data: string; mimeType: string; caption: string }[];
      };
      return {
        content: [
          { type: "text" as const, text: res.text },
          ...res.images.flatMap((img) => [
            { type: "text" as const, text: img.caption },
            { type: "image" as const, data: img.data, mimeType: img.mimeType },
          ]),
        ],
      };
    } catch (e) {
      return failure(e);
    }
  },
);

server.registerTool(
  "submit_issue",
  {
    title: "Send an issue to Speqify",
    description:
      "Send the issue you wrote for one report back to Speqify. Speqify either creates it in the tracker right away (and returns its link) or keeps it for the user to review and create.",
    inputSchema: z.object({
      id: z.string().describe("The report's id from list_bugs"),
      type: z.enum(["bug", "feature", "task", "improvement"]),
      title: z.string().min(1).describe("Concise and specific, without a type prefix"),
      description: z.string().min(1).describe("Markdown, following the template for the type"),
      labels: z
        .array(z.string())
        .default([])
        .describe("Only labels from the tracker's list in get_bug"),
      priority: z
        .enum(["low", "medium", "high", "urgent"])
        .optional()
        .describe("Only when the tester's note says how serious or urgent it is"),
    }),
  },
  async (ticket, ctx) => {
    noteClient(ctx);
    try {
      const res = (await bridge.ask("submit", ticket, 180_000)) as { text: string };
      return { content: [{ type: "text" as const, text: res.text }] };
    } catch (e) {
      return failure(e);
    }
  },
);

server.registerPrompt(
  "file-bugs",
  {
    title: "File the Speqify bug reports",
    description: "Write an issue for each bug report queued in Speqify and send it back.",
  },
  () => ({
    messages: [
      { role: "user" as const, content: { type: "text" as const, text: FILE_BUGS_PROMPT } },
    ],
  }),
);

await bridge.start();
const stdio = serveStdio(() => server);
const stop = () => {
  bridge.stop();
  void stdio.close().finally(() => process.exit(0));
};
process.stdin.on("close", stop);
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
