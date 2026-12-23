import AxeBuilder from "@axe-core/playwright";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import {
  activateFixture,
  baseCapture,
  expect,
  openPageAndPanel,
  saveSettings,
  startRecording,
  test,
} from "./extension";

// Agent mode end to end: the real connector (apps/connector) runs as the agent's MCP server, this
// test plays the agent over stdio, and the built extension's side panel answers it.

const CONNECTOR_DIR = fileURLToPath(new URL("../../connector/", import.meta.url));
const CONNECTOR = `${CONNECTOR_DIR}dist/speqify-mcp.mjs`;
const PAIR = "ABCD-EFGH";
const PANEL = { width: 380, height: 760 };

// Built every run: a connector left over from an older protocol would hang the tests.
test.beforeAll(() => {
  execFileSync("node", ["build.mjs"], { cwd: CONNECTOR_DIR });
});

/** The connector, driven like an MCP client (Claude Code) drives it: JSON-RPC over stdio. */
class Agent {
  private child: ChildProcess;
  private buf = "";
  private next = 0;
  private waiters = new Map<number, (msg: { result?: unknown; error?: unknown }) => void>();

  constructor(port: number) {
    this.child = spawn("node", [CONNECTOR, "--pair", PAIR, "--port", String(port)], {
      stdio: ["pipe", "pipe", "inherit"],
    });
    this.child.stdout!.on("data", (d: Buffer) => {
      this.buf += d.toString();
      let i;
      while ((i = this.buf.indexOf("\n")) >= 0) {
        const line = this.buf.slice(0, i);
        this.buf = this.buf.slice(i + 1);
        if (!line.trim()) continue;
        const msg = JSON.parse(line) as { id?: number; result?: unknown; error?: unknown };
        if (msg.id != null) this.waiters.get(msg.id)?.(msg);
      }
    });
  }

  rpc(method: string, params: unknown): Promise<{ result?: unknown; error?: unknown }> {
    const id = ++this.next;
    return new Promise((resolve) => {
      this.waiters.set(id, resolve);
      this.child.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  async start(): Promise<void> {
    await this.rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "claude-code", version: "2.1.0" },
    });
    this.child.stdin!.write(
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n",
    );
  }

  /** Call a tool; its text parts joined, and how many images it returned. */
  async call(name: string, args: Record<string, unknown>) {
    const { result, error } = await this.rpc("tools/call", { name, arguments: args });
    if (error) throw new Error(JSON.stringify(error));
    const r = result as { content: Array<{ type: string; text?: string }>; isError?: boolean };
    return {
      text: r.content.flatMap((c) => (c.type === "text" ? [c.text ?? ""] : [])).join("\n"),
      images: r.content.filter((c) => c.type === "image").length,
      isError: Boolean(r.isError),
    };
  }

  stop(): void {
    this.child.kill();
  }
}

async function violations(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
    .analyze();
  return violations.map(
    (v) => `${v.id}: ${v.help} — ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
  );
}
/** Check a state with axe; with E2E_SHOTS=1, also save a screenshot of it to look at. */
const check = async (page: Page, state: string) => {
  if (process.env.E2E_SHOTS)
    await page.screenshot({ path: `.output/agent-shots/${state.replace(/\W+/g, "-")}.png` });
  expect.soft(await violations(page), state).toEqual([]);
};

/** Agent mode with a cloud speech API set up, so no Voice banner shows. */
const agentAi = (port: number, autoCreate = false) => ({
  voiceSource: "cloud",
  voiceCloud: {
    preset: "openai",
    endpoint: "https://ai.speqify.test/v1",
    apiKey: "k",
    model: "whisper-1",
  },
  draftWriter: "agent",
  agent: { pairingCode: PAIR, port, client: "claude-code", autoCreate, paired: true },
});

/** The id list_bugs gives for the first capture. */
const firstId = (text: string) => /^- (\S+) · /m.exec(text)?.[1] ?? "";

test("the agent writes an issue that waits for review", async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  const agent = new Agent(47611);
  try {
    await saveSettings(serviceWorker, {
      capture: { ...baseCapture, mode: "screenshot" },
      ai: agentAi(47611),
    });
    await agent.start();
    const { page, panel } = await openPageAndPanel(context, serviceWorker, extensionId);
    await panel.setViewportSize(PANEL);
    // Resizing the panel tab makes it the active one; Speqify captures the active tab.
    await activateFixture(serviceWorker);
    await page.bringToFront();
    await expect(panel.getByRole("button", { name: /Connected to Claude Code/ })).toBeVisible({
      timeout: 30_000,
    });
    await check(panel, "capture home, connected");

    // A screenshot without a voice note goes to the queue; the note typed here goes with it.
    await panel.getByRole("button", { name: /Take screenshot/ }).click();
    await expect(panel.getByRole("heading", { name: "Added to the agent’s queue" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(panel.getByText("/mcp__speqify__file-bugs")).toBeVisible();
    await check(panel, "end of capture, no voice note");
    // Held until the user leaves the screen.
    expect((await agent.call("list_bugs", {})).text).toContain("No captures are queued");
    await panel
      .getByLabel("Add a note for your agent (optional)")
      .fill("The Save button does nothing when I click it.");
    await panel.getByRole("button", { name: "Done, show the queue" }).click();
    await expect(panel.getByRole("heading", { name: "Agent queue", level: 1 })).toBeVisible();
    // Named after the note, which is now offered to the agent.
    await expect(panel.getByText("“The Save button does nothing when I click it.”")).toBeVisible();
    await expect(panel.getByText("Waiting for the agent", { exact: true })).toBeVisible();
    await check(panel, "queue, one waiting");

    // The agent lists it, reads it (text and the screenshot) and sends the issue back.
    const list = await agent.call("list_bugs", {});
    expect(list.text).toContain("1 waiting");
    const id = firstId(list.text);
    expect(id).not.toBe("");
    const bug = await agent.call("get_bug", { id });
    expect(bug.text).toContain("The Save button does nothing");
    expect(bug.images).toBeGreaterThan(0);
    await expect(panel.getByText("Agent is writing…")).toBeVisible();
    const sent = await agent.call("submit_issue", {
      id,
      type: "bug",
      title: "Save button does nothing",
      description: "## What happened\nClicking Save does nothing.",
      labels: [],
      priority: "high",
    });
    expect(sent.isError).toBe(false);
    expect(sent.text).toContain("Saved in Speqify");

    // Ready to review, with the agent's draft.
    await expect(panel.getByRole("heading", { name: /Ready to review · 1/ })).toBeVisible();
    await check(panel, "queue, one ready");
    await panel.getByRole("button", { name: "Review: Save button does nothing" }).click();
    await expect(panel.getByText("Written by Claude Code")).toBeVisible();
    await expect(panel.getByLabel("Title", { exact: true })).toHaveValue(
      "Save button does nothing",
    );
    await expect(panel.getByRole("combobox", { name: "Priority" })).toHaveValue("high");
    await check(panel, "review from the queue");

    // Back to the queue keeps it ready; a second submit for it changes nothing.
    await panel.getByRole("button", { name: "Back to the queue" }).click();
    await expect(panel.getByRole("heading", { name: /Ready to review · 1/ })).toBeVisible();
    const again = await agent.call("submit_issue", {
      id,
      type: "bug",
      title: "Another title",
      description: "x",
      labels: [],
    });
    expect(again.text).toContain("already has an issue");
  } finally {
    agent.stop();
  }
});

test("with “Create issues without asking me”, the issue is created at once", async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  const agent = new Agent(47612);
  const created: string[] = [];
  await context.route("https://api.github.com/**", async (route) => {
    const req = route.request();
    if (req.method() === "POST" && req.url().endsWith("/repos/acme/web/issues")) {
      created.push((req.postDataJSON() as { title: string }).title);
      await route.fulfill({
        status: 201,
        json: { id: 1, number: 7, html_url: "https://github.com/acme/web/issues/7" },
      });
    } else await route.fulfill({ status: 200, json: [] });
  });
  try {
    await saveSettings(serviceWorker, {
      capture: { ...baseCapture, mode: "screenshot" },
      ai: agentAi(47612, true),
      tracker: { kind: "github", token: "t", owner: "acme", repo: "web" },
    });
    await agent.start();
    const { page, panel } = await openPageAndPanel(context, serviceWorker, extensionId);
    await panel.setViewportSize(PANEL);
    // Resizing the panel tab makes it the active one; Speqify captures the active tab.
    await activateFixture(serviceWorker);
    await page.bringToFront();
    await expect(panel.getByRole("button", { name: /Connected to Claude Code/ })).toBeVisible({
      timeout: 30_000,
    });
    await panel.getByRole("button", { name: /Take screenshot/ }).click();
    await panel.getByRole("button", { name: "Done, show the queue" }).click();
    await expect(panel.getByText(/Waiting for the agent/)).toBeVisible();
    const id = firstId((await agent.call("list_bugs", {})).text);
    await agent.call("get_bug", { id });
    const sent = await agent.call("submit_issue", {
      id,
      type: "bug",
      title: "Checkout total is wrong",
      description: "## What happened\nThe total ignores the discount.",
      labels: [],
    });
    expect(sent.text).toContain("Created https://github.com/acme/web/issues/7");
    expect(created).toEqual(["Checkout total is wrong"]);
    await expect(panel.getByText("Created · #7")).toBeVisible();
    await check(panel, "queue, one created");
    // The agent sees the link too.
    expect((await agent.call("list_bugs", {})).text).toContain(
      "https://github.com/acme/web/issues/7",
    );
    await panel.getByRole("button", { name: "Clear list" }).click();
    await expect(panel.getByRole("heading", { name: "Nothing in the queue" })).toBeVisible();
    await check(panel, "queue, empty");
  } finally {
    agent.stop();
  }
});

test("recordings with a voice note are transcribed in the background, back to back", async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  const agent = new Agent(47613);
  const notes = ["The total ignores the discount code.", "The Save button does nothing."];
  let heard = 0;
  try {
    await saveSettings(serviceWorker, {
      capture: { ...baseCapture, mode: "recording", mic: true },
      ai: agentAi(47613),
    });
    await agent.start();
    const { page, panel } = await openPageAndPanel(context, serviceWorker, extensionId);
    await panel.route("https://ai.speqify.test/v1/audio/transcriptions", (route) =>
      route.fulfill({ json: { text: notes[heard++ % notes.length] } }),
    );
    await panel.setViewportSize(PANEL);
    await activateFixture(serviceWorker);
    await page.bringToFront();
    await expect(panel.getByRole("button", { name: /Connected to Claude Code/ })).toBeVisible({
      timeout: 30_000,
    });

    // First bug: record, stop, and go straight to the next one.
    await startRecording(panel);
    await page.click("#next");
    await page.waitForURL("**/page2.html");
    await page.waitForTimeout(1500);
    await panel.getByRole("button", { name: /Stop/ }).first().click();
    await expect(panel.getByRole("heading", { name: "Added to the agent’s queue" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(panel.getByText("Waiting for the agent", { exact: false })).toBeVisible({
      timeout: 30_000,
    });
    await check(panel, "end of capture, recording transcribed");
    await panel.getByRole("button", { name: "Next bug" }).click();
    await panel.getByRole("button", { name: /Stop/ }).first().waitFor({ timeout: 15_000 });
    await page.waitForTimeout(1500);
    await panel.getByRole("button", { name: /Stop/ }).first().click();
    await expect(panel.getByRole("heading", { name: "Added to the agent’s queue" })).toBeVisible({
      timeout: 30_000,
    });
    await panel.getByRole("button", { name: "Done, show the queue" }).click();
    await expect(panel.getByRole("heading", { name: /In progress · 2/ })).toBeVisible();
    await expect(panel.getByText(/Transcribing/)).toHaveCount(0, { timeout: 30_000 });

    // The agent gets each note and frames from its recording (a recording has no screenshot).
    const list = await agent.call("list_bugs", {});
    expect(list.text).toContain("2 waiting");
    const id = firstId(list.text);
    const bug = await agent.call("get_bug", { id });
    expect(bug.text).toContain(notes[0]);
    expect(bug.images).toBeGreaterThan(0);
    expect(bug.text).not.toContain("Screenshot of the page");
    expect(bug.text).toContain("Recording at");
  } finally {
    agent.stop();
  }
});
