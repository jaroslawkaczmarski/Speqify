// Settings → Voice & AI with "Your AI agent" as the writer (spec section 4): the voice reminder,
// the connection status the side panel publishes, the five setup steps with the pairing code,
// and, under the card, the agent options, what the agent sees and help.
// Settings never opens its own connection to the connector: the panel does.
import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from "react";
import { browser } from "#imports";
import { Icons } from "@speqify/ui";
import {
  trackerDisplay,
  useSettings,
  voiceEndpoint,
  type AgentSettings,
  type AiConfig,
} from "@/store";
import { transcribeReady } from "@/ai";
import { useLocalDownload } from "@/ai/download-store";
import { newPairingCode } from "@/agent/channel";
import { useAgentLink, type PublishedLink } from "@/agent/link-state";
import {
  AGENT_CLIENTS,
  CONNECTOR_SERVER_NAME,
  DEFAULT_PORT,
  NODE_REQUIREMENT,
  RUN_COMMAND,
  RUN_SENTENCE,
  clientDisplayName,
  setupCommand,
  removeCommand,
  type AgentClient,
} from "@/agent/constants";
import { OPEN_HINT, SHORTCUTS } from "@/lib/shortcuts";
import { Toggle } from "@/panel/controls";
import { tierInfo } from "./tiers";
import {
  ClockIcon,
  CommandBlock,
  Disclosure,
  HINT_STYLE,
  InlineConfirm,
  Label,
  LinkButton,
  PresetButtons,
  Row,
  RowsCard,
  SpinnerIcon,
  StatusBox,
  SubHeading,
  VOICE_CARD_ID,
  WarnIcon,
  focusSoon,
  useAnnounce,
  type Tone,
} from "./ui";
import type { SettingsTarget } from "./voice-ai";

function useAgent() {
  const agent = useSettings((s) => s.ai.agent);
  const setAi = useSettings((s) => s.setAi);
  // Read the latest settings when writing, so two quick changes don't undo each other.
  const setAgent = (p: Partial<AgentSettings>) =>
    setAi({ agent: { ...useSettings.getState().ai.agent, ...p } });
  return { agent, setAgent };
}

const clientLabel = (c: AgentClient) => AGENT_CLIENTS.find((x) => x.id === c)?.label ?? "Other";

/** "7F3K-Q9WD" read out one character at a time: "7 F 3 K, Q 9 W D". */
function spell(code: string): string {
  return code
    .split("-")
    .map((g) => g.split("").join(" "))
    .join(", ");
}

// ── Setup, inside the "Who writes the issue?" card ──────────
export function AgentSetup({ highlight }: { highlight: boolean }) {
  const ai = useSettings((s) => s.ai);
  const tracker = useSettings((s) => s.tracker);
  const { agent, setAgent } = useAgent();
  const announce = useAnnounce();
  const published = useAgentLink();

  // Agent mode without a code (settings written by an older page): make the first one now.
  // Runs only when the code changes; setAgent reads the latest settings itself.
  useEffect(() => {
    if (!agent.pairingCode) setAgent({ pairingCode: newPairingCode(), paired: false });
  }, [agent.pairingCode]);

  // Deep link options.html#voice:agent: bring the status into view and ring it.
  const stripRef = useRef<HTMLDivElement>(null);
  const [pulse, setPulse] = useState(false);
  useEffect(() => {
    if (!highlight) return;
    stripRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    setPulse(true);
    const t = setTimeout(() => setPulse(false), 8600);
    return () => clearTimeout(t);
  }, [highlight]);

  const [confirmNew, setConfirmNew] = useState(false);
  const newCodeBtn = useRef<HTMLButtonElement>(null);

  const code = agent.pairingCode;
  const client = agent.client;
  const label = clientLabel(client);
  const command = code ? setupCommand(client, code, agent.port) : "";
  const autoCreate = agent.autoCreate && Boolean(tracker);

  return (
    <div>
      <VoiceReminder ai={ai} />

      <h3 style={{ fontSize: 16, fontWeight: 650, margin: "22px 0 0" }}>Set up your AI agent</h3>
      <p style={{ fontSize: 14, color: "var(--sp-text-3)", lineHeight: 1.5, margin: "3px 0 0" }}>
        You record bugs one after another. They wait in a queue. When you ask your agent, it writes
        an issue for each one and sends it back here for you to review.
      </p>

      <ConnectionStatus
        paired={agent.paired}
        published={published}
        port={agent.port}
        boxRef={stripRef}
        pulse={pulse}
      />

      <ol style={{ listStyle: "none", margin: "17px 0 0", padding: 0 }}>
        <Step n={1} title="Add the Speqify connector to your agent" first>
          <StepText>
            {client === "claude-desktop" ? (
              <>
                Do this once. In Claude Desktop, open Settings → Developer → Edit Config. Add this
                to <code>claude_desktop_config.json</code>, then restart Claude Desktop.
              </>
            ) : client === "other" ? (
              <>
                Do this once. Add a local (stdio) MCP server named{" "}
                <code>{CONNECTOR_SERVER_NAME}</code> that runs this command:
              </>
            ) : (
              "Do this once. Pick your agent, then run the command in a terminal."
            )}
          </StepText>
          <PresetButtons
            label="Your agent"
            options={AGENT_CLIENTS.map((c) => ({ id: c.id, name: c.label }))}
            selected={client}
            onSelect={(c) => setAgent({ client: c })}
            style={{ marginTop: 10 }}
          />
          {code && (
            <CommandBlock
              text={command}
              emphasis={code}
              copyLabel={
                client === "claude-desktop"
                  ? "Copy the configuration for Claude Desktop"
                  : client === "other"
                    ? "Copy the command for your agent"
                    : `Copy the command for ${label}`
              }
              copied={client === "claude-desktop" ? "Configuration copied." : "Command copied."}
            />
          )}
          {client === "claude-desktop" && (
            <div style={HINT_STYLE}>
              If the file already has an <code>mcpServers</code> block, add only the{" "}
              <code>"{CONNECTOR_SERVER_NAME}"</code> entry to it.
            </div>
          )}

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              marginTop: 12,
              padding: "12px 14px",
              border: "1px solid var(--sp-border)",
              borderRadius: 10,
              background: "var(--sp-surface-2)",
              flexWrap: "wrap",
            }}
          >
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, color: "var(--sp-text-2)" }}>
                Pairing code
              </div>
              <div
                aria-hidden="true"
                style={{
                  fontFamily: "var(--sp-mono)",
                  fontSize: 20,
                  fontWeight: 600,
                  letterSpacing: "0.08em",
                }}
              >
                {code}
              </div>
              <span className="sp-sr-only">{spell(code)}</span>
            </div>
            <div style={{ ...HINT_STYLE, flex: "1 1 220px", margin: 0 }}>
              Already part of the command above. Only a connector started with this code can talk to
              Speqify.
            </div>
            <button
              ref={newCodeBtn}
              type="button"
              className="sp-btn sp-btn-secondary sp-btn-sm"
              aria-expanded={confirmNew}
              onClick={() => setConfirmNew(true)}
            >
              Make a new code
            </button>
          </div>
          {confirmNew && (
            <InlineConfirm
              title="Make a new pairing code?"
              text="Your agent is disconnected until you add the new command to it. Your queue is kept."
              confirmLabel="Make a new code"
              cancelLabel="Keep this code"
              onConfirm={() => {
                // The panel restarts its link with the new code; until a connector pairs with
                // it, the status reads "Not set up yet".
                setAgent({ pairingCode: newPairingCode(), paired: false });
                setConfirmNew(false);
                announce("New pairing code made. Add the new command to your agent.");
                focusSoon(newCodeBtn);
              }}
              onCancel={() => {
                setConfirmNew(false);
                focusSoon(newCodeBtn);
              }}
            />
          )}
          <div style={HINT_STYLE}>Needs {NODE_REQUIREMENT} on this computer.</div>
          {removeCommand(client) && (
            <div style={HINT_STYLE}>
              Added Speqify to {label} before (with another code or port)? Remove it first:{" "}
              <code>{removeCommand(client)}</code>
            </div>
          )}
        </Step>

        <Step n={2} title="Start your agent and keep the Speqify panel open">
          <StepText>
            Speqify connects from the side panel, on this computer only. When the panel is closed,
            your agent can’t reach your captures.
          </StepText>
        </Step>

        <Step n={3} title="Capture your bugs">
          <StepText>
            Record and talk as usual. After each capture, choose Next bug to start the next one
            right away.
          </StepText>
        </Step>

        <Step n={4} title="Ask your agent to write the issues">
          {client === "claude-code" ? (
            <>
              <StepText>In Claude Code, run this command:</StepText>
              <CommandBlock
                text={RUN_COMMAND}
                copyLabel={`Copy the command ${RUN_COMMAND}`}
                copied="Command copied."
              />
            </>
          ) : (
            <>
              <StepText>In {client === "other" ? "your agent" : label}, ask:</StepText>
              <CommandBlock
                text={RUN_SENTENCE}
                copyLabel="Copy the sentence"
                copied="Sentence copied."
              />
            </>
          )}
        </Step>

        <Step n={5} title="Review and create">
          <StepText>
            {autoCreate
              ? "Speqify creates each issue as soon as your agent sends it. Links to the created issues appear in the panel’s queue."
              : "Each draft comes back to the panel as “Ready to review”. Open it, check it and click Create issue. Speqify creates the issue itself and attaches the screenshot and recording."}
          </StepText>
        </Step>
      </ol>
    </div>
  );
}

function Step({
  n,
  title,
  first,
  children,
}: {
  n: number;
  title: string;
  first?: boolean;
  children: ReactNode;
}) {
  return (
    <li
      style={{
        display: "grid",
        gridTemplateColumns: "30px minmax(0, 1fr)",
        gap: 12,
        padding: "17px 0",
        borderTop: first ? undefined : "1px solid var(--sp-border)",
      }}
    >
      <div
        aria-hidden="true"
        style={{
          width: 28,
          height: 28,
          borderRadius: 999,
          background: "var(--sp-indigo-600)",
          color: "#fff",
          fontSize: 14,
          fontWeight: 700,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {n}
      </div>
      <div style={{ minWidth: 0 }}>
        <h4 style={{ margin: 0, fontSize: 15, fontWeight: 650, lineHeight: "28px" }}>{title}</h4>
        {children}
      </div>
    </li>
  );
}

function StepText({ children }: { children: ReactNode }) {
  return (
    <p style={{ fontSize: 14, color: "var(--sp-text-3)", lineHeight: 1.5, margin: "2px 0 0" }}>
      {children}
    </p>
  );
}

// ── Voice reminder (spec 4.1) ────────────────────────────────
/** What step 1 uses, for "step 1: Whisper base, on this computer". */
function voiceSummary(ai: AiConfig): string {
  const ep = voiceEndpoint(ai);
  if (!ep) return `${tierInfo(ai.localTier).whisper}, on this computer`;
  let host = ep.endpoint.trim();
  try {
    host = new URL(host).host;
  } catch {
    /* show the address as typed */
  }
  return `${ep.model.trim()} at ${host}`;
}

/** "Set up Voice": move focus to the first Voice field still to fill in. */
function focusVoiceSetup() {
  const card = document.getElementById(VOICE_CARD_ID);
  if (!card) return;
  const inputs = [...card.querySelectorAll<HTMLInputElement>("input")].filter(
    (i) => i.offsetParent !== null,
  );
  const target: HTMLElement | null =
    inputs.find((i) => !i.value.trim()) ?? inputs[0] ?? card.querySelector("h2");
  target?.scrollIntoView({ behavior: "smooth", block: "center" });
  target?.focus({ preventScroll: true });
}

function VoiceReminder({ ai }: { ai: AiConfig }) {
  const { active, kind, start, clearError } = useLocalDownload();
  if (transcribeReady(ai)) {
    return (
      <p
        style={{
          fontSize: 14,
          color: "var(--sp-text-3)",
          lineHeight: 1.5,
          margin: 0,
          display: "flex",
          gap: 7,
          alignItems: "flex-start",
        }}
      >
        <Icons.Check
          size={14}
          stroke={2.4}
          style={{ color: "var(--sp-success)", marginTop: 3, flexShrink: 0 }}
        />
        <span>
          Your agent can’t hear audio, so Speqify still turns your voice into text first (step 1:{" "}
          {voiceSummary(ai)}).
        </span>
      </p>
    );
  }
  const inBrowser = ai.voiceSource === "browser";
  const whisper = tierInfo(ai.localTier).whisper;
  const what =
    ai.voiceSource === "browser"
      ? "the Voice model isn’t downloaded yet."
      : ai.voiceSource === "localServer"
        ? "your speech server isn’t set up yet."
        : "the Voice API isn’t set up yet.";
  return (
    <StatusBox
      role="status"
      tone="warn"
      icon={<Icons.Wave size={19} />}
      title="Your agent can’t hear audio"
      text={`Speqify turns your voice into text first (step 1, Voice), and ${what}`}
      action={
        inBrowser ? (
          <button
            type="button"
            className="sp-btn sp-btn-secondary sp-btn-sm"
            disabled={active}
            onClick={() => {
              clearError();
              void start("speech", ai.localTier);
            }}
          >
            {/* Progress shows in the Voice card; this box is a live region, so no percentages. */}
            {active && kind === "speech" ? "Downloading…" : `Download ${whisper}`}
          </button>
        ) : (
          <button
            type="button"
            className="sp-btn sp-btn-secondary sp-btn-sm"
            onClick={focusVoiceSetup}
          >
            Set up Voice
          </button>
        )
      }
    />
  );
}

// ── Connection status (spec 4.3) ─────────────────────────────
type LinkView =
  | "never"
  | "panelClosed"
  | "waiting"
  | "connected"
  | "wrongCode"
  | "foreign"
  | "elsewhere";

/** What the strip shows, from the stored pairing and what the open panel published (null when
 *  the panel is closed). "Not set up yet" lasts until a connector first pairs with this code;
 *  after "Make a new code" that also hides the old connection until the panel restarts. */
function linkView(paired: boolean, published: PublishedLink | null): LinkView {
  if (!published) return paired ? "panelClosed" : "never";
  switch (published.link.kind) {
    case "connected":
      return paired ? "connected" : "never";
    case "wrongCode":
      return "wrongCode";
    case "foreign":
      return "foreign";
    case "elsewhere":
      return "elsewhere";
    default:
      return paired ? "waiting" : "never";
  }
}

function waitingText(n: number): string {
  return n === 0
    ? "No captures are waiting."
    : n === 1
      ? "1 capture is waiting for it."
      : `${n} captures are waiting for it.`;
}

type PanelApi =
  | { kind: "sidePanel"; open: (o: { windowId: number }) => Promise<void> }
  | { kind: "sidebar"; open: () => Promise<void> };

/** How this browser opens Speqify's panel from a page: Chrome and Edge `sidePanel.open`,
 *  Firefox `sidebarAction.open`. Opera has no way to (null). */
function panelApi(): PanelApi | null {
  // Opera's sidebar has no way to be opened from code (see wxt.config.ts): no button there.
  if (import.meta.env.OPERA) return null;
  const b = browser as unknown as {
    sidePanel?: { open?: (o: { windowId: number }) => Promise<void> };
    sidebarAction?: { open?: () => Promise<void> };
  };
  if (import.meta.env.FIREFOX) {
    const sidebar = b.sidebarAction;
    return typeof sidebar?.open === "function"
      ? { kind: "sidebar", open: () => sidebar.open!() }
      : null;
  }
  const sidePanel = b.sidePanel;
  return typeof sidePanel?.open === "function"
    ? { kind: "sidePanel", open: (o) => sidePanel.open!(o) }
    : null;
}

/** A click handler that opens the panel, or null where that isn't possible. It calls the API
 *  straight from the click, as the browsers require a user gesture: the window id is looked
 *  up beforehand. */
function usePanelOpener(): (() => void) | null {
  const [api] = useState(panelApi);
  const [windowId, setWindowId] = useState<number | null>(null);
  useEffect(() => {
    if (api?.kind !== "sidePanel") return;
    browser.windows
      .getCurrent()
      .then((w) => setWindowId(w.id ?? null))
      .catch(() => {});
  }, [api]);
  if (!api) return null;
  const fail = (e: unknown) => console.warn("[speqify] couldn't open the panel", e);
  if (api.kind === "sidebar") return () => void api.open().catch(fail);
  return windowId == null ? null : () => void api.open({ windowId }).catch(fail);
}

function ConnectionStatus({
  paired,
  published,
  port,
  boxRef,
  pulse,
}: {
  paired: boolean;
  published: PublishedLink | null;
  port: number;
  boxRef: Ref<HTMLDivElement>;
  pulse: boolean;
}) {
  const openPanel = usePanelOpener();
  const view = linkView(paired, published);
  const link = published?.link;
  const name = (link?.kind === "connected" ? clientDisplayName(link.client) : null) ?? "your agent";
  const s: { tone: Tone; icon: ReactNode; title: string; text: ReactNode; action?: ReactNode } =
    view === "never"
      ? {
          tone: "neutral",
          icon: <ClockIcon size={19} />,
          title: "Not set up yet",
          text: "Follow the steps below. This turns green when your agent connects.",
        }
      : view === "panelClosed"
        ? {
            tone: "neutral",
            icon: <Icons.Terminal size={19} />,
            title: "Open the Speqify panel to connect",
            text: openPanel
              ? "Speqify connects to your agent from the side panel, and the panel is closed."
              : `Speqify connects to your agent from the side panel, and the panel is closed. ${OPEN_HINT}`,
            action: openPanel && (
              <button
                type="button"
                className="sp-btn sp-btn-secondary sp-btn-sm"
                onClick={openPanel}
              >
                Open the panel
              </button>
            ),
          }
        : view === "waiting"
          ? {
              tone: "neutral",
              icon: <SpinnerIcon size={19} />,
              title: "Waiting for your agent",
              text: `Start your agent. Speqify checks 127.0.0.1:${port} every few seconds while the panel is open.`,
            }
          : view === "connected"
            ? {
                tone: "ok",
                icon: <Icons.Check size={19} stroke={2.4} />,
                title: `Connected to ${name}`,
                text: waitingText(published?.waiting ?? 0),
              }
            : view === "wrongCode"
              ? {
                  tone: "warn",
                  icon: <WarnIcon size={19} />,
                  title: "The pairing code doesn’t match",
                  text: "A Speqify connector is running, but it was started with a different code. Copy the command in step 1 and add it to your agent again.",
                }
              : view === "foreign"
                ? {
                    tone: "warn",
                    icon: <WarnIcon size={19} />,
                    title: `Another program is using port ${port}`,
                    text: "Something answered on that port, but it isn’t the Speqify connector. Choose another port under Advanced.",
                  }
                : {
                    tone: "neutral",
                    icon: <Icons.Terminal size={19} />,
                    title: "Linked in another Speqify window",
                    text: "Only one Speqify panel talks to your agent at a time, and the panel in another window has the link. Close that panel if you want this window’s panel to take over.",
                  };
  return (
    <StatusBox
      role="status"
      boxRef={boxRef}
      className={pulse ? "sp-attn" : undefined}
      tone={s.tone}
      icon={s.icon}
      title={s.title}
      text={s.text}
      action={s.action || undefined}
      style={{ marginTop: 14 }}
    />
  );
}

// ── Under the card: options, what the agent sees, help ──────
export function AgentExtras({ onNavigate }: { onNavigate: (target: SettingsTarget) => void }) {
  const tracker = useSettings((s) => s.tracker);
  const mask = useSettings((s) => s.capture.mask);
  const { agent, setAgent } = useAgent();
  const id = useId();
  const switchId = `${id}-auto`;
  const [confirmAuto, setConfirmAuto] = useState(false);
  const display = trackerDisplay(tracker);
  const where = display ? `${display.name} · ${display.sub}` : "";
  const focusSwitch = () => window.setTimeout(() => document.getElementById(switchId)?.focus(), 0);

  return (
    <>
      <SubHeading>Agent options</SubHeading>
      <RowsCard>
        <Row
          htmlFor={switchId}
          title="Create issues without asking me"
          desc={
            display ? (
              `Speqify creates each issue in ${where} as soon as your agent sends the draft, and gives your agent the link. You don’t review the draft first.`
            ) : (
              <>
                Connect a tracker first. Speqify has nowhere to create issues yet.{" "}
                <LinkButton onClick={() => onNavigate("integrations")}>
                  Open Integrations
                </LinkButton>
              </>
            )
          }
          below={
            confirmAuto &&
            display && (
              <InlineConfirm
                title="Create issues without a review?"
                text={`Everything your agent writes goes straight to ${where}, where your team can see it.`}
                confirmLabel="Turn on"
                cancelLabel="Cancel"
                onConfirm={() => {
                  setAgent({ autoCreate: true });
                  setConfirmAuto(false);
                  focusSwitch();
                }}
                onCancel={() => {
                  setConfirmAuto(false);
                  focusSwitch();
                }}
              />
            )
          }
        >
          <Toggle
            id={switchId}
            label="Create issues without asking me"
            describedBy={`${switchId}-desc`}
            on={agent.autoCreate && Boolean(tracker)}
            disabled={!tracker}
            onChange={(on) => {
              // Turning it on asks first; turning it off is immediate.
              if (on) setConfirmAuto(true);
              else {
                setConfirmAuto(false);
                setAgent({ autoCreate: false });
              }
            }}
          />
        </Row>
      </RowsCard>

      <SubHeading>What your agent sees</SubHeading>
      <div
        style={{
          padding: "14px 17px",
          borderRadius: 12,
          background: "var(--sp-indigo-50)",
          border: "1px solid var(--sp-indigo-100)",
          fontSize: 14,
          lineHeight: 1.5,
          color: "var(--sp-text-2)",
        }}
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))",
            gap: 14,
          }}
        >
          <SeesList
            icon={<Icons.Arrow size={14} />}
            title="Sent to your agent, for each capture"
            items={[
              "The text of your voice note",
              "The screenshot, or a few still frames from the recording",
              "Reproduction steps, console errors and failed network requests",
              "The page address and title",
              "Your issue templates, your tracker’s label names and your language setting",
            ]}
          />
          <SeesList
            icon={<Icons.Lock size={14} />}
            title="Not sent to your agent"
            items={[
              "Your recorded voice",
              "The full video (Speqify attaches it to the issue itself)",
              "Your tracker token and AI keys",
              "Captures you saved as drafts without queueing them",
            ]}
          />
        </div>
        <p style={{ margin: "12px 0 0" }}>
          Your agent sends what it reads to its AI provider (for example Anthropic or OpenAI), under
          your plan’s terms.{" "}
          <LinkButton onClick={() => onNavigate("privacy")}>Blur personal data</LinkButton>{" "}
          (Settings → Privacy &amp; data) is applied before anything leaves the panel.
          {!mask && " It is off right now."}
        </p>
      </div>

      <SubHeading>Help</SubHeading>
      <RowsCard style={{ padding: "0 19px" }}>
        <Disclosure border={false} summary="It says “Waiting for your agent”">
          <ol style={{ margin: "4px 0 0", paddingLeft: 20 }}>
            <li>Check that your agent is running. The connector only runs while the agent does.</li>
            <li>
              {agent.client === "claude-code" ? (
                <>
                  In Claude Code, run <code>/mcp</code> and check that{" "}
                  <code>{CONNECTOR_SERVER_NAME}</code> is listed as connected.
                </>
              ) : (
                <>
                  Check your agent’s MCP server list for <code>{CONNECTOR_SERVER_NAME}</code>.
                </>
              )}
            </li>
            <li>Check that the Speqify panel is open in this browser.</li>
            <li>If you made a new pairing code, add the new command to your agent again.</li>
          </ol>
        </Disclosure>
        <Disclosure summary="I closed the Speqify panel">
          {SHORTCUTS.capture
            ? `Open it again (${SHORTCUTS.capture.keys.join("+")}).`
            : "Open it again from its icon in Opera’s sidebar."}{" "}
          Your queue is saved. Captures the agent was writing go back to “Waiting for the agent”;
          ask your agent to run the command again.
        </Disclosure>
        <Disclosure summary="My agent says the port is already in use">
          The connector may already be running in another agent window, for example a second Claude
          Code session or Claude Desktop. Only one of them can use the port: close the other window,
          or ask that agent instead. If no other agent is running, another program has port{" "}
          {agent.port}: open Advanced below, choose another port, then copy the command again and
          add it to your agent.
        </Disclosure>
        <Disclosure summary="Advanced">
          <PortField port={agent.port} onPort={(port) => setAgent({ port })} />
        </Disclosure>
      </RowsCard>
    </>
  );
}

function SeesList({ icon, title, items }: { icon: ReactNode; title: string; items: string[] }) {
  return (
    <div>
      <h3
        style={{
          margin: 0,
          fontSize: 14,
          fontWeight: 650,
          display: "flex",
          gap: 7,
          alignItems: "center",
          color: "var(--sp-text)",
        }}
      >
        <span aria-hidden="true" style={{ display: "inline-flex", color: "var(--sp-indigo-700)" }}>
          {icon}
        </span>
        {title}
      </h3>
      <ul style={{ margin: "7px 0 0", paddingLeft: 20 }}>
        {items.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </div>
  );
}

/** The connector's port. A value is used once it is valid and the field is left (or Enter is
 *  pressed), so typing doesn't restart the panel's link on every key. */
function PortField({ port, onPort }: { port: number; onPort: (port: number) => void }) {
  const id = useId();
  const [text, setText] = useState(String(port));
  useEffect(() => setText(String(port)), [port]);
  const n = Number(text.trim());
  const valid = /^\d+$/.test(text.trim()) && n >= 1024 && n <= 65535;
  const commit = () => {
    if (valid && n !== port) onPort(n);
  };
  return (
    <>
      <Label htmlFor={`${id}-port`}>Connector port</Label>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <input
          id={`${id}-port`}
          className="sp-input"
          inputMode="numeric"
          autoComplete="off"
          value={text}
          aria-invalid={!valid}
          aria-describedby={valid ? `${id}-hint` : `${id}-error ${id}-hint`}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
          }}
          style={{
            width: 120,
            height: 38,
            padding: "0 12px",
            fontFamily: "var(--sp-mono)",
            fontSize: 14,
          }}
        />
        <button
          type="button"
          className="sp-btn sp-btn-ghost sp-btn-sm"
          onClick={() => {
            setText(String(DEFAULT_PORT));
            if (port !== DEFAULT_PORT) onPort(DEFAULT_PORT);
          }}
        >
          Reset to {DEFAULT_PORT}
        </button>
      </div>
      {!valid && (
        <div id={`${id}-error`} style={{ ...HINT_STYLE, color: "var(--sp-danger)" }}>
          Use a number from 1024 to 65535.
        </div>
      )}
      <div id={`${id}-hint`} style={HINT_STYLE}>
        Speqify talks to the connector at 127.0.0.1 on this port. If you change it, the command in
        step 1 changes too: add it to your agent again.
      </div>
    </>
  );
}
