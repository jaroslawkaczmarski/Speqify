// The side panel's agent-mode screens (docs/design/agent-mode/spec.md, section 5): the
// connection line, the end of a capture, and the agent queue.
import { useId, useRef, useState, type ReactNode } from "react";
import { Icons } from "@speqify/ui";
import type { AgentLinkState } from "@/agent/channel";
import { RUN_COMMAND, RUN_SENTENCE } from "@/agent/constants";
import type { DraftRecord, QueueItem } from "./drafts-db";

const TYPE_NAME: Record<string, string> = {
  bug: "Bug",
  feature: "Feature",
  task: "Task",
  improvement: "Improvement",
};

function hostOf(url?: string): string {
  try {
    return url ? new URL(url).host : "";
  } catch {
    return "";
  }
}

/** A queued capture's name: the agent's title, else the start of the note, else the page. */
export function itemTitle(d: DraftRecord): string {
  if (d.queue && ["ready", "creating", "created"].includes(d.queue.state) && d.ticket.title.trim())
    return d.ticket.title.trim();
  if (!d.queue && d.title.trim()) return d.title.trim();
  const note = d.transcript.trim().replace(/\s+/g, " ");
  if (note) return `“${note.slice(0, 60)}${note.length > 60 ? "…" : ""}”`;
  return `Capture on ${hostOf(d.context?.page.url) || "this page"}`;
}

function ago(ts: number): string {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

export const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

// ── Connection line ─────────────────────────────────────────────────────────

export function ConnectionLine({
  link,
  agentName,
  waiting,
  onOpen,
}: {
  link: AgentLinkState;
  agentName: string | null;
  waiting: number;
  onOpen: () => void;
}) {
  const connected = link.kind === "connected";
  const text = connected
    ? `Connected to ${agentName ?? "your agent"}${waiting ? ` · ${waiting} waiting` : ""}`
    : link.kind === "elsewhere"
      ? "Connected in another Speqify window"
      : "Agent not connected · captures will wait";
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${text}. Open agent settings.`}
      style={{
        width: "100%",
        display: "flex",
        alignItems: "center",
        gap: 10,
        marginBottom: 14,
        padding: "10px 12px",
        borderRadius: 10,
        cursor: "pointer",
        textAlign: "left",
        fontSize: 14,
        background: connected ? "var(--sp-success-bg)" : "var(--sp-surface-2)",
        border: `1px solid ${connected ? "#BBF7D0" : "var(--sp-border)"}`,
        color: connected ? "var(--sp-success)" : "var(--sp-text-2)",
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 9,
          height: 9,
          borderRadius: 99,
          flexShrink: 0,
          background: connected ? "currentColor" : "transparent",
          border: "2px solid currentColor",
        }}
      />
      <span style={{ flex: 1, minWidth: 0 }}>{text}</span>
      {!connected && link.kind !== "elsewhere" && (
        <span
          style={{ fontWeight: 700, color: "var(--sp-indigo-700)", textDecoration: "underline" }}
        >
          Set up
        </span>
      )}
    </button>
  );
}

/** "When you're done, run /mcp__speqify__file-bugs in Claude Code." */
function RunTip({ agentName }: { agentName: string | null }) {
  return (
    <div
      style={{
        padding: "12px 14px",
        borderRadius: 10,
        background: "var(--sp-indigo-50)",
        border: "1px solid var(--sp-indigo-100)",
        color: "var(--sp-text-2)",
        fontSize: 14,
        lineHeight: 1.5,
        textAlign: "left",
      }}
    >
      {agentName === "Claude Code" ? (
        <>
          When you’re done, run <code>{RUN_COMMAND}</code> in Claude Code.
        </>
      ) : (
        <>
          When you’re done, ask {agentName ?? "your agent"}: “{RUN_SENTENCE}”.
        </>
      )}
    </div>
  );
}

// ── Item status ─────────────────────────────────────────────────────────────

function Spinner() {
  return (
    <span
      aria-hidden="true"
      style={{
        width: 11,
        height: 11,
        borderRadius: 99,
        border: "2px solid var(--sp-border-2)",
        borderTopColor: "var(--sp-indigo-600)",
        display: "inline-block",
        animation: "sp-spin 0.9s linear infinite",
        flexShrink: 0,
      }}
    />
  );
}

function statusOf(q: QueueItem, d: DraftRecord): { icon: ReactNode; text: string; color: string } {
  switch (q.state) {
    case "transcribing":
      return { icon: <Spinner />, text: "Transcribing your note…", color: "var(--sp-text-3)" };
    case "needsVoice":
      return {
        icon: <Icons.Alert size={13} />,
        text: "Can’t transcribe yet",
        color: "var(--sp-danger)",
      };
    case "waiting":
      return {
        icon: <Icons.Clock size={13} />,
        text: `Waiting for the agent${d.transcript.trim() ? "" : " · no voice note"}`,
        color: "var(--sp-text-3)",
      };
    case "writing":
      return { icon: <Spinner />, text: "Agent is writing…", color: "var(--sp-text-3)" };
    case "ready":
      return {
        icon: <Icons.Edit size={13} />,
        text: `Ready to review · ${TYPE_NAME[d.ticket.type] ?? "Task"}`,
        color: "var(--sp-indigo-700)",
      };
    case "creating":
      return { icon: <Spinner />, text: "Creating the issue…", color: "var(--sp-text-3)" };
    case "created":
      return {
        icon: <Icons.Check size={13} stroke={2.4} />,
        text: `Created${q.issueKey ? ` · ${q.issueKey}` : ""}`,
        color: "var(--sp-success)",
      };
    case "failed":
      return {
        icon: <Icons.Alert size={13} />,
        text: q.failure === "create" ? "Couldn’t create the issue" : "Failed",
        color: "var(--sp-danger)",
      };
  }
}

function failureText(q: QueueItem): string {
  switch (q.failure) {
    case "transcribe":
      return `Couldn’t transcribe your note: ${q.reason ?? "unknown error"}`;
    case "create":
      return `${q.reason ?? "The tracker refused it"}. The draft is kept.`;
    case "invalid":
      return "Your agent’s draft had no title.";
    default:
      return q.reason ?? "Your agent stopped before it sent a draft.";
  }
}

function Thumb({ d }: { d: DraftRecord }) {
  return (
    <div
      aria-hidden="true"
      style={{
        width: 44,
        height: 33,
        borderRadius: 7,
        background: d.video ? "#0E0C0A" : "var(--sp-surface-2)",
        border: d.video ? "none" : "1px solid var(--sp-border)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: d.video ? "#fff" : "var(--sp-text-3)",
        flexShrink: 0,
      }}
    >
      {d.video ? <Icons.Play size={14} /> : <Icons.Image size={15} />}
    </div>
  );
}

const iconBtn = {
  width: 34,
  height: 34,
  borderRadius: 7,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  background: "transparent",
  border: "none",
  cursor: "pointer",
  color: "var(--sp-text-3)",
  flexShrink: 0,
} as const;

// ── End of a capture (C2, C8) ───────────────────────────────────────────────

export function Queued({
  item,
  waitingCount,
  link,
  agentName,
  error,
  onNote,
  onNext,
  onDone,
  onWriteMyself,
  onOpenSettings,
}: {
  item: DraftRecord | null;
  /** Captures waiting for the agent, this one included. */
  waitingCount: number;
  link: AgentLinkState;
  agentName: string | null;
  error?: string | null;
  /** The note typed for a capture without a voice note. */
  onNote: (text: string) => void;
  onNext: () => void;
  onDone: () => void;
  /** With the note typed on this screen, if the capture has no voice note. */
  onWriteMyself: (note?: string) => void;
  onOpenSettings: () => void;
}) {
  const id = useId();
  const [note, setNote] = useState("");
  // Only a capture without a voice note is held on this screen (until the user leaves it).
  const noVoice = Boolean(item?.queue?.held);
  const status = item?.queue ? statusOf(item.queue, item) : null;
  // Always release on the way out: the item may have loaded after the screen did.
  const leave = (go: () => void) => () => {
    onNote(noVoice ? note : "");
    go();
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div
        className="sp-scroll"
        style={{
          flex: 1,
          overflowY: "auto",
          padding: 24,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 14,
          textAlign: "center",
        }}
      >
        <div
          aria-hidden="true"
          style={{
            width: 58,
            height: 58,
            borderRadius: 99,
            background: "var(--sp-success-bg)",
            color: "var(--sp-success)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icons.Check size={26} stroke={2.4} />
        </div>
        <div>
          <h1 aria-live="polite" style={{ margin: 0, fontSize: 19, fontWeight: 650 }}>
            Added to the agent’s queue
          </h1>
          <div style={{ fontSize: 15, color: "var(--sp-text-3)", marginTop: 5 }}>
            {noVoice
              ? "No voice note was recorded."
              : `${waitingCount} ${plural(waitingCount, "capture is", "captures are")} waiting for your agent.`}
          </div>
        </div>
        {error && (
          <div
            role="alert"
            style={{
              width: "100%",
              padding: "10px 12px",
              borderRadius: 10,
              background: "var(--sp-danger-bg)",
              border: "1px solid #FECACA",
              color: "var(--sp-danger)",
              fontSize: 14,
              textAlign: "left",
            }}
          >
            {error}
          </div>
        )}
        {item && (
          <div
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              gap: 12,
              padding: 12,
              borderRadius: 12,
              background: "var(--sp-surface)",
              border: "1px solid var(--sp-border)",
              textAlign: "left",
            }}
          >
            <Thumb d={item} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontSize: 15,
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {itemTitle(item)}
              </div>
              {status && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 13,
                    color: status.color,
                    marginTop: 2,
                  }}
                >
                  {status.icon}
                  {item.durationMs ? `${clock(item.durationMs)} · ` : ""}
                  {status.text}
                </div>
              )}
            </div>
          </div>
        )}
        {noVoice && (
          <div style={{ width: "100%", textAlign: "left" }}>
            <label htmlFor={`${id}-note`} style={{ fontSize: 14, fontWeight: 600 }}>
              Add a note for your agent (optional)
            </label>
            <textarea
              id={`${id}-note`}
              aria-describedby={`${id}-note-hint`}
              className="sp-input"
              rows={3}
              value={note}
              placeholder="What went wrong? What did you expect?"
              onChange={(e) => setNote(e.target.value)}
              style={{ width: "100%", marginTop: 6, resize: "vertical", fontSize: 14 }}
            />
            <div
              id={`${id}-note-hint`}
              style={{ fontSize: 13, color: "var(--sp-text-3)", marginTop: 4 }}
            >
              Without a note, your agent writes the issue from the screenshot, the steps and the
              errors only.
            </div>
          </div>
        )}
        <div style={{ width: "100%" }}>
          {link.kind === "connected" ? (
            <RunTip agentName={agentName} />
          ) : (
            <ConnectionLine link={link} agentName={agentName} waiting={0} onOpen={onOpenSettings} />
          )}
        </div>
      </div>
      <div
        style={{
          padding: 14,
          borderTop: "1px solid var(--sp-border)",
          background: "var(--sp-surface)",
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <button
          type="button"
          className="sp-btn sp-btn-primary"
          style={{ width: "100%", justifyContent: "center" }}
          onClick={leave(onNext)}
        >
          <Icons.Plus size={16} /> Next bug
        </button>
        <div style={{ display: "flex", gap: 10 }}>
          <button
            type="button"
            className="sp-btn sp-btn-secondary sp-btn-sm"
            style={{ flex: 1, justifyContent: "center" }}
            onClick={leave(onDone)}
          >
            Done, show the queue
          </button>
          <button
            type="button"
            className="sp-btn sp-btn-ghost sp-btn-sm"
            style={{ flex: 1, justifyContent: "center" }}
            onClick={() => onWriteMyself(noVoice ? note : undefined)}
          >
            Write it myself
          </button>
        </div>
      </div>
    </div>
  );
}

function clock(ms: number): string {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// ── Agent queue (C3, C4) ────────────────────────────────────────────────────

export function AgentQueue({
  items,
  link,
  agentName,
  connection,
  notice,
  onReview,
  onOpenIssue,
  onDelete,
  onSendAgain,
  onWriteMyself,
  onResume,
  onClearCreated,
  onSaveRecording,
  onOpenVoiceSettings,
  onSettings,
  onCapture,
  onBack,
}: {
  items: DraftRecord[];
  link: AgentLinkState;
  agentName: string | null;
  connection: ReactNode;
  notice: ReactNode;
  onReview: (d: DraftRecord) => void;
  onOpenIssue: (url: string) => void;
  onDelete: (d: DraftRecord) => void;
  onSendAgain: (d: DraftRecord) => void;
  onWriteMyself: (d: DraftRecord) => void;
  onResume: (d: DraftRecord) => void;
  onClearCreated: () => void;
  /** A created issue's recording that couldn't be attached: save it as a file. */
  onSaveRecording: (d: DraftRecord) => void;
  onOpenVoiceSettings: () => void;
  onSettings: () => void;
  onCapture: () => void;
  onBack: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const byAge = (a: DraftRecord, b: DraftRecord) => a.createdAt - b.createdAt;
  const inState = (...s: QueueItem["state"][]) =>
    items.filter((d) => d.queue && s.includes(d.queue.state));
  const ready = inState("ready").sort(byAge);
  const order: QueueItem["state"][] = ["creating", "writing", "waiting", "transcribing"];
  const progress = inState(...order).sort(
    (a, b) => order.indexOf(a.queue!.state) - order.indexOf(b.queue!.state) || byAge(a, b),
  );
  const attention = inState("failed", "needsVoice").sort(byAge);
  const created = inState("created").sort((a, b) => b.createdAt - a.createdAt);
  const saved = items.filter((d) => !d.queue).sort((a, b) => b.createdAt - a.createdAt);
  const waiting = inState("waiting").length;

  // After a row is deleted by the user, focus the next row's first action (spec 7).
  const removeAndRefocus = (d: DraftRecord, act: (d: DraftRecord) => void) => {
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>("li[data-id]") ?? [])];
    const i = rows.findIndex((r) => r.dataset.id === d.id);
    const nextId = rows[i + 1]?.dataset.id ?? rows[i - 1]?.dataset.id;
    act(d);
    requestAnimationFrame(() => {
      const target = nextId
        ? listRef.current?.querySelector<HTMLElement>(`li[data-id="${nextId}"] button`)
        : document.querySelector<HTMLElement>("main h1");
      target?.focus();
    });
  };

  const copyTip = async () => {
    try {
      await navigator.clipboard.writeText(agentName === "Claude Code" ? RUN_COMMAND : RUN_SENTENCE);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      /* the text is on screen to copy by hand */
    }
  };

  const empty = items.length === 0;
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div className="sp-scroll" style={{ flex: 1, overflowY: "auto", padding: 19 }} ref={listRef}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
          <h1
            style={{ flex: 1, margin: 0, fontSize: 19, fontWeight: 650, letterSpacing: "-0.01em" }}
          >
            Agent queue
          </h1>
          <button
            type="button"
            onClick={onSettings}
            title="Settings"
            aria-label="Settings"
            style={{
              ...iconBtn,
              width: 43,
              height: 43,
              border: "1px solid var(--sp-border)",
              background: "var(--sp-surface)",
              color: "var(--sp-text-2)",
              borderRadius: 10,
            }}
          >
            <Icons.Cog size={22} />
          </button>
        </div>
        {connection}
        {notice}
        {waiting > 0 && link.kind === "connected" && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "10px 12px",
              marginBottom: 14,
              borderRadius: 10,
              background: "var(--sp-indigo-50)",
              border: "1px solid var(--sp-indigo-100)",
              fontSize: 14,
              color: "var(--sp-text-2)",
            }}
          >
            <span style={{ flex: 1 }}>
              {waiting} {plural(waiting, "capture is", "captures are")} waiting.{" "}
              {agentName === "Claude Code" ? (
                <>
                  In Claude Code, run <code>{RUN_COMMAND}</code>
                </>
              ) : (
                <>
                  Ask {agentName ?? "your agent"}: “{RUN_SENTENCE}”
                </>
              )}
            </span>
            <button
              type="button"
              onClick={() => void copyTip()}
              aria-label={agentName === "Claude Code" ? "Copy the command" : "Copy the sentence"}
              title={agentName === "Claude Code" ? "Copy the command" : "Copy the sentence"}
              style={iconBtn}
            >
              {copied ? <Icons.Check size={16} stroke={2.4} /> : <Icons.Copy size={16} />}
            </button>
          </div>
        )}

        {empty ? (
          <div
            style={{
              textAlign: "center",
              padding: "38px 10px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 12,
            }}
          >
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>Nothing in the queue</h2>
            <div style={{ fontSize: 15, color: "var(--sp-text-3)", maxWidth: 300 }}>
              Captures you record wait here until your agent writes the issues. You can record now
              and start your agent later.
            </div>
            <button type="button" className="sp-btn sp-btn-primary sp-btn-sm" onClick={onCapture}>
              Capture a bug
            </button>
          </div>
        ) : (
          <>
            <Group title="Ready to review" items={ready}>
              {(d) => (
                <Row d={d} onDelete={() => removeAndRefocus(d, onDelete)}>
                  <button
                    type="button"
                    className="sp-btn sp-btn-primary sp-btn-sm"
                    aria-label={`Review: ${itemTitle(d)}`}
                    onClick={() => onReview(d)}
                  >
                    Review
                  </button>
                </Row>
              )}
            </Group>
            <Group title="In progress" items={progress}>
              {(d) => (
                <Row
                  d={d}
                  onDelete={
                    d.queue!.state === "creating" ? undefined : () => removeAndRefocus(d, onDelete)
                  }
                />
              )}
            </Group>
            <Group title="Needs attention" items={attention}>
              {(d) => (
                <Row d={d} onDelete={() => removeAndRefocus(d, onDelete)}>
                  {null}
                  <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                    {d.queue!.state === "needsVoice" ? (
                      <button
                        type="button"
                        className="sp-btn sp-btn-secondary sp-btn-sm"
                        onClick={onOpenVoiceSettings}
                      >
                        Open Voice &amp; AI settings
                      </button>
                    ) : d.queue!.failure === "create" ? (
                      <button
                        type="button"
                        className="sp-btn sp-btn-secondary sp-btn-sm"
                        onClick={() => onReview(d)}
                      >
                        Review
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="sp-btn sp-btn-secondary sp-btn-sm"
                        onClick={() => onSendAgain(d)}
                      >
                        {d.queue!.failure === "transcribe" ? "Try again" : "Send again"}
                      </button>
                    )}
                    {d.queue!.failure !== "create" && (
                      <button
                        type="button"
                        className="sp-btn sp-btn-ghost sp-btn-sm"
                        onClick={() => onWriteMyself(d)}
                      >
                        Write it myself
                      </button>
                    )}
                  </div>
                </Row>
              )}
            </Group>
            <Group
              title="Created"
              items={created}
              action={
                <button
                  type="button"
                  onClick={onClearCreated}
                  style={{
                    background: "none",
                    border: "none",
                    padding: 0,
                    cursor: "pointer",
                    fontSize: 13,
                    fontWeight: 600,
                    color: "var(--sp-indigo-700)",
                    textDecoration: "underline",
                  }}
                >
                  Clear list
                </button>
              }
            >
              {(d) => (
                <Row
                  d={d}
                  // Clear list keeps these (they hold the only copy of the recording).
                  onDelete={
                    d.queue!.reason && d.video ? () => removeAndRefocus(d, onDelete) : undefined
                  }
                >
                  {d.queue!.issueUrl && (
                    <button
                      type="button"
                      className="sp-btn sp-btn-secondary sp-btn-sm"
                      aria-label={`Open issue ${d.queue!.issueKey ?? ""}: ${itemTitle(d)}`}
                      onClick={() => onOpenIssue(d.queue!.issueUrl!)}
                    >
                      Open
                    </button>
                  )}
                  {d.queue!.reason && d.video && (
                    <div style={{ marginTop: 8 }}>
                      <button
                        type="button"
                        className="sp-btn sp-btn-secondary sp-btn-sm"
                        aria-label={`Save the recording: ${itemTitle(d)}`}
                        onClick={() => onSaveRecording(d)}
                      >
                        <Icons.Download size={14} /> Save the recording
                      </button>
                    </div>
                  )}
                </Row>
              )}
            </Group>
            <Group title="Saved drafts" items={saved}>
              {(d) => (
                <Row
                  d={d}
                  sub={`${ago(d.createdAt)}${d.video ? " · video" : ""}${d.filed ? ` · created as ${d.filed.key}` : ""} · not sent to the agent`}
                  onDelete={() => removeAndRefocus(d, onDelete)}
                >
                  <button
                    type="button"
                    className="sp-btn sp-btn-secondary sp-btn-sm"
                    aria-label={`Resume ${itemTitle(d)}`}
                    onClick={() => onResume(d)}
                  >
                    Resume
                  </button>
                </Row>
              )}
            </Group>
          </>
        )}
      </div>
      <div
        style={{
          padding: 14,
          borderTop: "1px solid var(--sp-border)",
          background: "var(--sp-surface)",
        }}
      >
        <button
          type="button"
          className="sp-btn sp-btn-secondary"
          style={{ width: "100%", justifyContent: "center" }}
          onClick={onBack}
        >
          Back to capture
        </button>
      </div>
    </div>
  );
}

function Group({
  title,
  items,
  action,
  children,
}: {
  title: string;
  items: DraftRecord[];
  action?: ReactNode;
  children: (d: DraftRecord) => ReactNode;
}) {
  if (!items.length) return null;
  return (
    <section style={{ marginBottom: 17 }}>
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          justifyContent: "space-between",
          marginBottom: 8,
        }}
      >
        <h2
          style={{
            margin: 0,
            fontSize: 12,
            fontWeight: 700,
            letterSpacing: "0.06em",
            textTransform: "uppercase",
            color: "var(--sp-text-2)",
          }}
        >
          {title} · {items.length}
        </h2>
        {action}
      </div>
      <ul
        style={{
          listStyle: "none",
          margin: 0,
          padding: 0,
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        {items.map((d) => (
          <li key={d.id} data-id={d.id}>
            {children(d)}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Row({
  d,
  sub,
  onDelete,
  children,
}: {
  d: DraftRecord;
  sub?: string;
  onDelete?: () => void;
  children?: ReactNode;
}) {
  const title = itemTitle(d);
  const status = d.queue ? statusOf(d.queue, d) : null;
  const kids = Array.isArray(children) ? children : [children];
  const [action, extra] = [kids[0], kids.slice(1)];
  return (
    <div
      style={{
        padding: 12,
        background: "var(--sp-surface)",
        border: "1px solid var(--sp-border)",
        borderRadius: 12,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <Thumb d={d} />
        <div style={{ flex: 1, minWidth: 0 }}>
          {/* Up to two lines: the side panel is narrow and titles matter here. */}
          <div
            style={{
              fontSize: 15,
              fontWeight: 600,
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
              overflowWrap: "anywhere",
            }}
          >
            {title}
          </div>
          {status ? (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 13,
                color: status.color,
                marginTop: 2,
              }}
            >
              {status.icon}
              <span>{status.text}</span>
            </div>
          ) : (
            sub && (
              <div style={{ fontSize: 13, color: "var(--sp-text-3)", marginTop: 2 }}>{sub}</div>
            )
          )}
        </div>
        {action}
        {onDelete && (
          <button
            type="button"
            onClick={onDelete}
            title={`Delete capture: ${title}`}
            aria-label={`Delete capture: ${title}`}
            style={iconBtn}
          >
            <Icons.Trash size={17} />
          </button>
        )}
      </div>
      {d.queue && (d.queue.state === "failed" || d.queue.state === "needsVoice") && (
        <div style={{ fontSize: 13, color: "var(--sp-text-2)", marginTop: 6, marginLeft: 56 }}>
          {d.queue.state === "needsVoice"
            ? "The speech model isn’t downloaded. This capture continues by itself once it is."
            : failureText(d.queue)}
        </div>
      )}
      {d.queue?.state === "created" && d.queue.reason && (
        <div style={{ fontSize: 13, color: "var(--sp-warn)", marginTop: 6, marginLeft: 56 }}>
          {d.queue.reason} The recording is kept.
        </div>
      )}
      {extra.length > 0 && <div style={{ marginLeft: 56 }}>{extra}</div>}
    </div>
  );
}
