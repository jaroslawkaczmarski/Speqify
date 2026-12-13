// Everything the agent setup shows that depends on how the connector is distributed and named.
// Change it here only: Settings, the panel's tips and the copy buttons are built from these.

/** The npm package of the connector (apps/connector). */
export const CONNECTOR_PACKAGE = "speqify-mcp";
/** The name the user gives the MCP server in their agent; Claude Code prefixes its prompts. */
export const CONNECTOR_SERVER_NAME = "speqify";
/** Must match apps/connector/src/main.ts. */
export const DEFAULT_PORT = 47600;
/** The connector's prompt as a Claude Code command, in the /mcp__<server>__<prompt> form it
 *  documents and accepts with `claude -p` too (checked with 2.1.346, which didn't recognise
 *  /speqify:file-bugs there). */
export const RUN_COMMAND = `/mcp__${CONNECTOR_SERVER_NAME}__file-bugs`;
/** What to ask agents that don't show MCP prompts as commands. */
export const RUN_SENTENCE = "File my Speqify bugs";
export const NODE_REQUIREMENT = "Node.js 20 or newer";

export type AgentClient = "claude-code" | "codex" | "claude-desktop" | "other";

export const AGENT_CLIENTS: { id: AgentClient; label: string }[] = [
  { id: "claude-code", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "claude-desktop", label: "Claude Desktop" },
  { id: "other", label: "Other" },
];

function connectorArgs(pair: string, port: number): string[] {
  return [
    "-y",
    CONNECTOR_PACKAGE,
    "--pair",
    pair,
    ...(port !== DEFAULT_PORT ? ["--port", String(port)] : []),
  ];
}

/** Whether this browser runs on Windows, where agents can't start `npx` (a .cmd script) without
 *  `cmd /c`. */
export function onWindows(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  return /^win/i.test(nav.userAgentData?.platform ?? nav.platform ?? "");
}

/** What the user copies to add the connector to their agent: a shell command, or for Claude
 *  Desktop the JSON for claude_desktop_config.json. Claude Code gets it for every project
 *  (user scope), not only the folder the command runs in. */
export function setupCommand(
  client: AgentClient,
  pair: string,
  port: number,
  windows = onWindows(),
): string {
  const args = connectorArgs(pair, port);
  const npx = windows ? "cmd /c npx" : "npx";
  switch (client) {
    case "claude-code":
      return `claude mcp add --scope user ${CONNECTOR_SERVER_NAME} -- ${npx} ${args.join(" ")}`;
    case "codex":
      return `codex mcp add ${CONNECTOR_SERVER_NAME} -- ${npx} ${args.join(" ")}`;
    case "claude-desktop":
      return JSON.stringify(
        {
          mcpServers: {
            [CONNECTOR_SERVER_NAME]: windows
              ? { command: "cmd", args: ["/c", "npx", ...args] }
              : { command: "npx", args },
          },
        },
        null,
        2,
      );
    case "other":
      return `npx ${args.join(" ")}`;
  }
}

/** The command that removes an earlier connector, for agents that refuse to add a second one
 *  under the same name (after a new pairing code or port). */
export function removeCommand(client: AgentClient): string | null {
  switch (client) {
    case "claude-code":
      return `claude mcp remove --scope user ${CONNECTOR_SERVER_NAME}`;
    case "codex":
      return `codex mcp remove ${CONNECTOR_SERVER_NAME}`;
    default:
      return null;
  }
}

/** The agent's own name for itself (MCP clientInfo) as people know it. */
export function clientDisplayName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const name = raw.toLowerCase();
  if (name.includes("claude-code") || name.includes("claude code")) return "Claude Code";
  if (name.includes("claude-ai") || name.includes("claude desktop") || name === "claude")
    return "Claude Desktop";
  if (name.includes("codex")) return "Codex";
  return raw.replace(/\s+\d[\w.-]*$/, "");
}
