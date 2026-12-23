import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Icons, Trackers } from "@speqify/ui";
import {
  composeAgentPrompt,
  describeStep,
  type CaptureContext,
  type Ticket,
  type TicketPriority,
  type TicketType,
  type TrackerKind,
} from "@speqify/core";
import type { FiledIssue } from "./drafts-db";
import { Markup } from "./Markup";
import { ProjectSwitch } from "./ProjectSwitch";
import { SimilarIssues } from "./SimilarIssues";

export type IncludeFlags = { errors: boolean; network: boolean; steps: boolean };

/** The captured context with the groups the user unchecked in Review removed. Everything
 *  that leaves the panel (the issue, the agent prompt) goes through this. */
export function applyInclude(
  context: CaptureContext | undefined,
  include: IncludeFlags,
): CaptureContext | undefined {
  if (!context) return undefined;
  return {
    ...context,
    errors: include.errors ? context.errors : [],
    console: include.errors ? context.console : [],
    network: include.network ? context.network : [],
    steps: include.steps ? context.steps : [],
  };
}

/** Copies the ticket as a prompt for a coding agent; works with no tracker connected. */
function CopyAgentPrompt({
  draft,
  context,
  include,
}: {
  draft: Ticket;
  context?: CaptureContext;
  include: IncludeFlags;
}) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const copy = async () => {
    let next: "copied" | "failed" = "copied";
    try {
      await navigator.clipboard.writeText(
        composeAgentPrompt(draft, applyInclude(context, include)),
      );
    } catch {
      next = "failed";
    }
    setStatus(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus("idle"), 2500);
  };
  return (
    <button
      onClick={() => void copy()}
      disabled={!draft.title.trim()}
      className="sp-btn sp-btn-secondary sp-btn-sm"
      title="Copy the ticket as a Markdown task for Claude Code, Cursor, Codex or another coding agent"
      style={{
        width: "100%",
        justifyContent: "center",
        marginTop: 10,
        color: status === "failed" ? "var(--sp-danger)" : undefined,
      }}
    >
      {status === "copied" ? <Icons.Check size={14} stroke={2.4} /> : <Icons.Copy size={14} />}
      {status === "copied"
        ? "Copied. Paste it into a coding agent"
        : status === "failed"
          ? "Couldn't copy — try again"
          : "Copy as prompt for a coding agent"}
    </button>
  );
}

const TYPE_OPTS: { id: TicketType; label: string; color: string; bg: string }[] = [
  { id: "bug", label: "Bug", color: "#B91C1C", bg: "#FEE2E2" },
  { id: "task", label: "Task", color: "#075985", bg: "#E0F2FE" },
  { id: "feature", label: "Feature", color: "#6D28D9", bg: "#EDE9FE" },
  { id: "improvement", label: "Improve", color: "#047857", bg: "#D1FAE5" },
];

const PRIORITIES: { id: TicketPriority; label: string }[] = [
  { id: "urgent", label: "Urgent" },
  { id: "high", label: "High" },
  { id: "medium", label: "Medium" },
  { id: "low", label: "Low" },
];

const LOGO: Record<TrackerKind, (p: { size?: number }) => React.JSX.Element> = {
  github: Trackers.GitHub,
  jira: Trackers.Jira,
  linear: Trackers.Linear,
  gitlab: Trackers.GitLab,
};

function TypePicker({
  value,
  onChange,
  labelledBy,
}: {
  value: TicketType;
  onChange: (v: TicketType) => void;
  labelledBy: string;
}) {
  return (
    <div
      role="group"
      aria-labelledby={labelledBy}
      style={{
        display: "flex",
        gap: 5,
        background: "var(--sp-surface-2)",
        borderRadius: 10,
        padding: 4,
        border: "1px solid var(--sp-border)",
      }}
    >
      {TYPE_OPTS.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          style={{
            flex: 1,
            padding: "6px 12px",
            borderRadius: 6,
            border: "none",
            cursor: "pointer",
            fontSize: 14,
            fontWeight: 600,
            background: value === o.id ? o.bg : "transparent",
            color: value === o.id ? o.color : "var(--sp-text-3)",
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A field's caption: it labels the field with id `htmlFor`, or names a group with id `id`. */
function FieldLabel({
  label,
  hint,
  htmlFor,
  id,
}: {
  label: string;
  hint?: string;
  htmlFor?: string;
  id?: string;
}) {
  const style = {
    fontSize: 13,
    fontWeight: 600,
    color: "var(--sp-text-3)",
    textTransform: "uppercase",
    letterSpacing: "0.04em",
  } as const;
  return (
    <div style={{ display: "flex", alignItems: "center", marginBottom: 7 }}>
      {htmlFor ? (
        <label htmlFor={htmlFor} id={id} style={style}>
          {label}
        </label>
      ) : (
        <div id={id} style={style}>
          {label}
        </div>
      )}
      {hint && (
        <div style={{ fontSize: 13, color: "var(--sp-text-4)", marginLeft: 10 }}>{hint}</div>
      )}
    </div>
  );
}

/** A full-panel preview (recording or screenshot): a modal dialog that closes on Escape, on a
 *  click outside it and on Close, and gives focus back to the control that opened it. It is a
 *  native modal <dialog>, so the browser keeps keyboard and screen-reader focus inside it,
 *  the video's own controls included. */
function Preview({
  label,
  onClose,
  returnFocus,
  actions,
  children,
}: {
  label: string;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
  /** More buttons, shown before Close. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current;
    const opener = returnFocus.current;
    el?.showModal();
    close.current?.focus();
    return () => {
      el?.close();
      opener?.focus();
    };
  }, [returnFocus]);
  return (
    <dialog
      ref={dialog}
      aria-label={label}
      // Close through React state, not the browser's own Escape handling, and mark the key as
      // handled: the panel's Escape would otherwise cancel the whole capture.
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        onClose();
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: "fixed",
        inset: 0,
        width: "100%",
        height: "100%",
        maxWidth: "none",
        maxHeight: "none",
        margin: 0,
        border: "none",
        boxSizing: "border-box",
        background: "rgba(0,0,0,0.72)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 14,
      }}
    >
      <div style={{ position: "relative", width: "100%" }}>
        {children}
        <div style={{ display: "flex", gap: 10, marginTop: 10, justifyContent: "flex-end" }}>
          {actions}
          <button
            ref={close}
            type="button"
            onClick={onClose}
            className="sp-btn sp-btn-primary sp-btn-sm"
          >
            Close
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** Captured technical context (console/JS errors, failed requests, repro steps),
 *  shown read-only with per-group include toggles. The issue body already embeds
 *  these via composeMarkdown/composeAdf; unchecking filters a group out before submit. */
function CapturedContext({
  ctx,
  include,
  onInclude,
}: {
  ctx: CaptureContext;
  include: IncludeFlags;
  onInclude: (i: IncludeFlags) => void;
}) {
  const [open, setOpen] = useState(false);
  const consoleErrs = ctx.console.filter((c) => c.level === "error" || c.level === "warn");
  const failed = ctx.network.filter((n) => !n.ok);
  const steps = ctx.steps ?? [];
  const errCount = consoleErrs.length + ctx.errors.length;
  if (!errCount && !failed.length && !steps.length) return null;
  const t0 = steps[0]?.at ?? 0;
  const rel = (at: number) => {
    const s = Math.max(0, Math.round((at - t0) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  const chk = (on: boolean, set: (v: boolean) => void, label: string, n: number) => (
    <label
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        fontSize: 14,
        cursor: "pointer",
        padding: "3px 0",
      }}
    >
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
      <span>
        {label} <span style={{ color: "var(--sp-text-4)" }}>({n})</span>
      </span>
    </label>
  );
  return (
    <div
      style={{
        marginBottom: 17,
        border: "1px solid var(--sp-border)",
        borderRadius: 10,
        padding: "10px 12px",
        background: "var(--sp-surface)",
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 7,
          width: "100%",
          background: "none",
          border: "none",
          cursor: "pointer",
          padding: 0,
        }}
      >
        <Icons.Bug size={14} style={{ color: "var(--sp-text-3)" }} />
        <span
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: "var(--sp-text-3)",
            textTransform: "uppercase",
            letterSpacing: "0.04em",
          }}
        >
          Captured context
        </span>
        <Icons.Arrow
          size={14}
          style={{
            color: "var(--sp-text-3)",
            marginLeft: "auto",
            transform: open ? "rotate(90deg)" : "none",
          }}
        />
      </button>
      <div style={{ marginTop: 6 }}>
        {errCount > 0 &&
          chk(
            include.errors,
            (v) => onInclude({ ...include, errors: v }),
            "Console & JS errors",
            errCount,
          )}
        {failed.length > 0 &&
          chk(
            include.network,
            (v) => onInclude({ ...include, network: v }),
            "Failed requests",
            failed.length,
          )}
        {steps.length > 0 &&
          chk(
            include.steps,
            (v) => onInclude({ ...include, steps: v }),
            "Reproduction steps",
            steps.length,
          )}
      </div>
      {open && (
        <div
          style={{
            marginTop: 8,
            fontFamily: "var(--sp-mono)",
            fontSize: 12.5,
            lineHeight: 1.5,
            color: "var(--sp-text-2)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
            maxHeight: 220,
            overflowY: "auto",
          }}
        >
          {include.errors && errCount > 0 && (
            <div>
              {ctx.errors.slice(-8).map((e, i) => (
                <div key={`je${i}`} style={{ color: "var(--sp-danger)" }}>
                  ⚠ {e.message}
                </div>
              ))}
              {consoleErrs.slice(-8).map((c, i) => (
                <div
                  key={`c${i}`}
                  style={{ color: c.level === "error" ? "var(--sp-danger)" : "var(--sp-warn)" }}
                >
                  [{c.level}] {c.message}
                </div>
              ))}
            </div>
          )}
          {include.network && failed.length > 0 && (
            <div>
              {failed.slice(-8).map((n, i) => (
                <div key={`n${i}`}>
                  {n.status} {n.method} {n.url}
                </div>
              ))}
            </div>
          )}
          {include.steps && steps.length > 0 && (
            <ol
              style={{
                margin: 0,
                padding: 0,
                listStyle: "none",
                display: "flex",
                flexDirection: "column",
                gap: 3,
              }}
            >
              {steps.map((s, i) => (
                <li key={`s${i}`} style={{ display: "flex", gap: 8 }}>
                  <span style={{ color: "var(--sp-text-4)", width: 38, flexShrink: 0 }}>
                    {rel(s.at)}
                  </span>
                  <span>{describeStep(s)}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}

export function Review({
  draft,
  onChange,
  onSend,
  onBack,
  onSaveDraft,
  destination,
  attachment,
  recordingUrl,
  videoSupported,
  screenshotSupported,
  includeVideo,
  onIncludeVideo,
  context,
  onScreenshot,
  include,
  onInclude,
  onSettings,
  fromQueue,
  filed,
}: {
  draft: Ticket;
  onChange: (t: Ticket) => void;
  onSend: () => void;
  onBack: () => void;
  onSaveDraft: () => void;
  destination: { kind: TrackerKind; name: string; sub: string } | null;
  attachment?: { label: string; sub: string };
  recordingUrl?: string | null;
  videoSupported?: boolean;
  /** The created issue will carry the screenshot (see attachesScreenshot). */
  screenshotSupported?: boolean;
  includeVideo?: boolean;
  onIncludeVideo?: (v: boolean) => void;
  context?: CaptureContext;
  /** The user drew on the screenshot. */
  onScreenshot: (image: string) => void;
  include: IncludeFlags;
  onInclude: (i: IncludeFlags) => void;
  onSettings?: (section?: string) => void;
  /** Set when the draft was written by the user's agent and opened from the agent queue. */
  fromQueue?: { agent: string | null; onBackToQueue: () => void; onAskAgain: () => void };
  /** The issue this capture was already created as, if any. */
  filed?: FiledIssue | null;
}) {
  const screenshot = context?.screenshot;
  const [labelDraft, setLabelDraft] = useState("");
  const [showVideo, setShowVideo] = useState(false);
  const [showShot, setShowShot] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const videoButton = useRef<HTMLButtonElement>(null);
  const shotButton = useRef<HTMLButtonElement>(null);
  const id = useId();
  const addLabel = () => {
    const v = labelDraft.trim();
    if (v && !draft.labels.includes(v)) onChange({ ...draft, labels: [...draft.labels, v] });
    setLabelDraft("");
  };

  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
        <h1 className="sp-sr-only">Review the issue</h1>
        {fromQueue && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              padding: "12px 19px 0",
            }}
          >
            <button
              type="button"
              onClick={fromQueue.onBackToQueue}
              aria-label="Back to the queue"
              className="sp-btn sp-btn-ghost sp-btn-sm"
            >
              <Icons.Back size={15} /> Queue
            </button>
            <span className="sp-chip sp-chip-indigo" style={{ height: 24, fontSize: 13 }}>
              Written by {fromQueue.agent ?? "your agent"}
            </span>
          </div>
        )}
        {filed && (
          <p
            style={{
              margin: "14px 19px 0",
              padding: "10px 12px",
              borderRadius: 10,
              background: "var(--sp-warn-bg)",
              border: "1px solid #FDE68A",
              color: "var(--sp-warn)",
              fontSize: 14,
              lineHeight: 1.45,
            }}
          >
            This capture is already in your tracker as{" "}
            <a href={filed.url} target="_blank" rel="noreferrer" style={{ fontWeight: 600 }}>
              {filed.key}
            </a>
            . Creating it again makes a second issue.
          </p>
        )}
        {/* attachments */}
        <div style={{ padding: "17px 19px 0", display: "flex", flexDirection: "column", gap: 12 }}>
          {recordingUrl && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <button
                ref={videoButton}
                type="button"
                onClick={() => setShowVideo(true)}
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  padding: 12,
                  background: "var(--sp-surface-2)",
                  borderRadius: 12,
                  border: "1px solid var(--sp-border)",
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                <div
                  style={{
                    width: 67,
                    height: 48,
                    borderRadius: 7,
                    background: "#0E0C0A",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "#fff",
                    flexShrink: 0,
                  }}
                >
                  <Icons.Play size={19} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>Screen recording</div>
                  <div style={{ fontSize: 13, color: "var(--sp-text-3)" }}>Click to replay</div>
                </div>
                <Icons.Play size={17} style={{ color: "var(--sp-text-3)" }} />
              </button>
              {videoSupported ? (
                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    fontSize: 13,
                    color: "var(--sp-text-2)",
                    cursor: "pointer",
                    paddingLeft: 2,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={includeVideo ?? true}
                    onChange={(e) => onIncludeVideo?.(e.target.checked)}
                  />
                  <span>Attach the recording to the issue</span>
                </label>
              ) : (
                <div style={{ fontSize: 13, color: "var(--sp-text-3)", paddingLeft: 2 }}>
                  {destination?.kind === "github"
                    ? "Kept in your local draft. To attach it, turn on attachments for GitHub in Settings → Integrations."
                    : `Kept in your local draft — ${destination?.name ?? "this tracker"} can't host video uploads.`}
                </div>
              )}
            </div>
          )}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              padding: 12,
              background: "var(--sp-surface-2)",
              borderRadius: 12,
              border: "1px solid var(--sp-border)",
            }}
          >
            {screenshot ? (
              <button
                ref={shotButton}
                type="button"
                aria-label="Open the screenshot"
                onClick={() => setShowShot(true)}
                style={{
                  width: 67,
                  height: 48,
                  borderRadius: 7,
                  padding: 0,
                  border: "1px solid var(--sp-border)",
                  overflow: "hidden",
                  flexShrink: 0,
                  cursor: "pointer",
                  background: "linear-gradient(180deg,#FFFFFF,#F5F5F4)",
                }}
              >
                <img
                  src={screenshot}
                  alt=""
                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                />
              </button>
            ) : (
              <div
                aria-hidden="true"
                style={{
                  width: 67,
                  height: 48,
                  borderRadius: 7,
                  border: "1px solid var(--sp-border)",
                  overflow: "hidden",
                  flexShrink: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "linear-gradient(180deg,#FFFFFF,#F5F5F4)",
                }}
              >
                <svg width="44" height="28" viewBox="0 0 100 60">
                  <path
                    d="M0 40 L20 35 L40 38 L60 18 L80 14 L100 36 L100 60 L0 60 Z"
                    fill="#A5B4FC"
                    opacity="0.4"
                  />
                  <path
                    d="M0 40 L20 35 L40 38 L60 18 L80 14 L100 36"
                    stroke="#4F46E5"
                    strokeWidth="1.5"
                    fill="none"
                  />
                </svg>
              </div>
            )}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 600 }}>
                {attachment?.label ?? "Page context"}
              </div>
              <div
                style={{
                  fontSize: 13,
                  color: "var(--sp-text-3)",
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {attachment?.sub ?? "URL, console & network errors"}
              </div>
            </div>
            <span className="sp-chip sp-chip-success" style={{ height: 24, fontSize: 13 }}>
              <Icons.Check size={11} stroke={2.4} /> Included
            </span>
          </div>
          {screenshot && (
            <div style={{ fontSize: 13, color: "var(--sp-text-3)", marginTop: -5, paddingLeft: 2 }}>
              {destination && !screenshotSupported
                ? destination.kind === "github"
                  ? "Screenshot is a local preview. To attach it, turn on attachments for GitHub in Settings → Integrations."
                  : "Screenshot is a local preview."
                : "Screenshot will be attached to the created issue."}
            </div>
          )}
        </div>

        <div
          className="sp-scroll"
          style={{ flex: 1, overflowY: "auto", padding: "17px 19px 19px" }}
        >
          <div style={{ marginBottom: 17 }}>
            <FieldLabel label="Issue type" id={`${id}-type`} />
            <TypePicker
              labelledBy={`${id}-type`}
              value={
                (["bug", "task", "feature", "improvement"].includes(draft.type)
                  ? draft.type
                  : "task") as TicketType
              }
              onChange={(type) => onChange({ ...draft, type })}
            />
          </div>

          <div style={{ marginBottom: 17 }}>
            <FieldLabel label="Title" htmlFor={`${id}-title`} />
            <input
              id={`${id}-title`}
              value={draft.title}
              onChange={(e) => onChange({ ...draft, title: e.target.value })}
              className="sp-input"
              style={{ fontWeight: 600, fontSize: 17 }}
            />
            {destination && <SimilarIssues title={draft.title} />}
          </div>

          <div style={{ marginBottom: 17 }}>
            <FieldLabel
              label="Description"
              hint={fromQueue ? "From your agent" : "AI-drafted"}
              htmlFor={`${id}-desc`}
            />
            <textarea
              id={`${id}-desc`}
              value={draft.description}
              onChange={(e) => onChange({ ...draft, description: e.target.value })}
              className="sp-textarea"
              rows={6}
              style={{ fontSize: 16, lineHeight: 1.5 }}
            />
          </div>

          {context && <CapturedContext ctx={context} include={include} onInclude={onInclude} />}

          <div style={{ marginBottom: 17 }}>
            <FieldLabel label="Priority" hint="Optional" htmlFor={`${id}-priority`} />
            <select
              id={`${id}-priority`}
              className="sp-input"
              style={{ fontSize: 14, height: 38, padding: "0 12px" }}
              value={draft.priority ?? ""}
              onChange={(e) =>
                onChange({ ...draft, priority: (e.target.value as TicketPriority) || null })
              }
            >
              <option value="">Not set</option>
              {PRIORITIES.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div style={{ marginBottom: 5 }}>
            <FieldLabel label="Labels" hint="Optional" htmlFor={`${id}-label`} />
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 7 }}>
              {draft.labels.map((l, i) => (
                <span key={i} className="sp-chip sp-chip-indigo" style={{ paddingRight: 5 }}>
                  {l}
                  <button
                    type="button"
                    aria-label={`Remove label ${l}`}
                    onClick={() =>
                      onChange({ ...draft, labels: draft.labels.filter((_, j) => j !== i) })
                    }
                    style={{
                      background: "none",
                      border: "none",
                      cursor: "pointer",
                      color: "inherit",
                      padding: 0,
                      display: "inline-flex",
                    }}
                  >
                    <Icons.X size={12} />
                  </button>
                </span>
              ))}
            </div>
            <input
              id={`${id}-label`}
              value={labelDraft}
              onChange={(e) => setLabelDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addLabel();
                }
              }}
              placeholder="Add a label, press Enter"
              className="sp-input"
              style={{ fontSize: 14, height: 38, padding: "0 12px" }}
            />
          </div>
        </div>

        {/* footer */}
        <div
          style={{
            borderTop: "1px solid var(--sp-border)",
            padding: "14px 19px",
            background: "var(--sp-surface)",
          }}
        >
          <div
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: "var(--sp-text-3)",
              textTransform: "uppercase",
              letterSpacing: "0.04em",
              marginBottom: 7,
            }}
          >
            Destination
          </div>
          {destination ? (
            (() => {
              const L = LOGO[destination.kind];
              return (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: 12,
                    padding: "12px 14px",
                    borderRadius: 10,
                    background: "var(--sp-surface-2)",
                    border: "1px solid var(--sp-border)",
                  }}
                >
                  <L size={22} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 15, fontWeight: 600 }}>{destination.name}</div>
                    <div style={{ fontSize: 13, color: "var(--sp-text-3)" }}>{destination.sub}</div>
                  </div>
                  <ProjectSwitch draft={draft} onChange={onChange} />
                </div>
              );
            })()
          ) : (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "12px 14px",
                borderRadius: 10,
                background: "var(--sp-warn-bg)",
                border: "1px solid #FDE68A",
                color: "var(--sp-warn)",
                fontSize: 14,
              }}
            >
              <span>
                No tracker connected — add one in{" "}
                <button
                  type="button"
                  onClick={() => onSettings?.("integrations")}
                  style={{
                    background: "none",
                    border: "none",
                    padding: 0,
                    font: "inherit",
                    color: "inherit",
                    fontWeight: 700,
                    textDecoration: "underline",
                    cursor: "pointer",
                  }}
                >
                  Settings
                </button>{" "}
                to create issues.
              </span>
            </div>
          )}
          <button
            onClick={onSend}
            disabled={!destination || !draft.title.trim()}
            className="sp-btn sp-btn-primary"
            style={{ width: "100%", justifyContent: "center", marginTop: 12 }}
          >
            <Icons.Send size={16} /> Create issue
          </button>
          <CopyAgentPrompt draft={draft} context={context} include={include} />
          <div style={{ display: "flex", gap: 10, marginTop: 10 }}>
            <button
              onClick={onBack}
              className="sp-btn sp-btn-ghost sp-btn-sm"
              style={{ flex: 1, justifyContent: "center" }}
            >
              <Icons.Trash size={14} /> Discard
            </button>
            {fromQueue ? (
              <button
                onClick={fromQueue.onAskAgain}
                className="sp-btn sp-btn-secondary sp-btn-sm"
                style={{ flex: 1, justifyContent: "center" }}
              >
                <Icons.Sparkles size={14} /> Ask the agent again
              </button>
            ) : (
              <button
                onClick={onSaveDraft}
                className="sp-btn sp-btn-secondary sp-btn-sm"
                style={{ flex: 1, justifyContent: "center" }}
              >
                <Icons.Edit size={14} /> Save for later
              </button>
            )}
          </div>
        </div>
      </div>

      {showVideo && recordingUrl && (
        <Preview
          label="Screen recording"
          onClose={() => setShowVideo(false)}
          returnFocus={videoButton}
          actions={
            <button
              type="button"
              onClick={() => {
                // Pause the inline preview first — otherwise it keeps playing behind
                // the newly opened tab and two copies play (with audio) at once.
                videoRef.current?.pause();
                window.open(recordingUrl, "_blank");
              }}
              className="sp-btn sp-btn-secondary sp-btn-sm"
            >
              Open large ↗
            </button>
          }
        >
          <video
            ref={videoRef}
            src={recordingUrl}
            controls
            autoPlay
            style={{ width: "100%", maxHeight: "78vh", borderRadius: 12, background: "#000" }}
          />
        </Preview>
      )}

      {showShot && screenshot && (
        <Preview
          label="Screenshot"
          onClose={() => {
            setDrawing(false);
            setShowShot(false);
          }}
          returnFocus={shotButton}
          actions={
            !drawing && (
              <button
                type="button"
                className="sp-btn sp-btn-secondary sp-btn-sm"
                onClick={() => setDrawing(true)}
              >
                <Icons.Edit size={14} /> Mark up
              </button>
            )
          }
        >
          {drawing ? (
            <Markup
              image={screenshot}
              onCancel={() => setDrawing(false)}
              onSave={(image) => {
                onScreenshot(image);
                setDrawing(false);
              }}
            />
          ) : (
            <img
              src={screenshot}
              alt="The captured screenshot"
              style={{
                width: "100%",
                maxHeight: "78vh",
                objectFit: "contain",
                borderRadius: 12,
                background: "#000",
              }}
            />
          )}
        </Preview>
      )}
    </>
  );
}
