// Building blocks shared by the Settings sections: captions, setting rows, status boxes,
// option tiles, inline confirmations, copyable command blocks and the page's one polite
// announcer for screen readers.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react";
import { Icons } from "@speqify/ui";

// ── Announcements ────────────────────────────────────────────
const AnnounceContext = createContext<(text: string) => void>(() => {});

/** The Settings page's one visually hidden status region (spec 7): copy results, a new
 *  pairing code. Status boxes that are their own `role="status"` aren't repeated here. */
export function Announcer({ children }: { children: ReactNode }) {
  const [text, setText] = useState("");
  const timer = useRef<number | undefined>(undefined);
  const announce = useCallback((t: string) => {
    // Clear first so the same message is read again when it repeats.
    setText("");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setText(t), 100);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <AnnounceContext.Provider value={announce}>
      {children}
      <div role="status" className="sp-sr-only">
        {text}
      </div>
    </AnnounceContext.Provider>
  );
}

export const useAnnounce = () => useContext(AnnounceContext);

// ── Icons the shared set doesn't have ───────────────────────
function Svg({
  size = 16,
  style,
  children,
}: {
  size?: number;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flexShrink: 0, ...style }}
    >
      {children}
    </svg>
  );
}

export const ClockIcon = ({ size, style }: { size?: number; style?: CSSProperties }) => (
  <Svg size={size} style={style}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </Svg>
);

export const WarnIcon = ({ size, style }: { size?: number; style?: CSSProperties }) => (
  <Svg size={size} style={style}>
    <path d="M12 4l9 16H3zM12 10v4M12 17v.5" />
  </Svg>
);

export const SpinnerIcon = ({ size, style }: { size?: number; style?: CSSProperties }) => (
  <Svg size={size} style={{ animation: "sp-spin 1.2s linear infinite", ...style }}>
    <path d="M12 3a9 9 0 109 9" />
  </Svg>
);

// ── Text ─────────────────────────────────────────────────────
export function SectionHeading({
  title,
  sub,
  headingRef,
}: {
  title: string;
  sub: string;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <>
      <h1
        ref={headingRef}
        tabIndex={-1}
        style={{ margin: 0, fontSize: 26, fontWeight: 650, letterSpacing: "-0.01em" }}
      >
        {title}
      </h1>
      <div style={{ fontSize: 16, color: "var(--sp-text-3)", marginTop: 5, lineHeight: 1.45 }}>
        {sub}
      </div>
    </>
  );
}

/** A sub-heading between the cards of a section (Microphone, Behaviour, Agent options…). */
export function SubHeading({ children }: { children: ReactNode }) {
  return <h2 style={{ fontSize: 16, fontWeight: 600, margin: "34px 0 10px" }}>{children}</h2>;
}

const LABEL_STYLE = {
  display: "block",
  fontSize: 13,
  fontWeight: 600,
  color: "var(--sp-text-3)",
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  marginBottom: 10,
} as const;

/** A field's caption; with `htmlFor` it labels that field. */
export function Label({
  children,
  htmlFor,
  id,
}: {
  children: ReactNode;
  htmlFor?: string;
  id?: string;
}) {
  return htmlFor ? (
    <label htmlFor={htmlFor} id={id} style={LABEL_STYLE}>
      {children}
    </label>
  ) : (
    <div id={id} style={LABEL_STYLE}>
      {children}
    </div>
  );
}

export const HINT_STYLE: CSSProperties = {
  fontSize: 13,
  color: "var(--sp-text-3)",
  marginTop: 5,
  lineHeight: 1.45,
};

/** A button that reads as a link inside running text. */
export function LinkButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        background: "none",
        border: "none",
        padding: 0,
        font: "inherit",
        fontWeight: 600,
        color: "var(--sp-indigo-700)",
        textDecoration: "underline",
        cursor: "pointer",
      }}
    >
      {children}
    </button>
  );
}

/** A setting: its title and description, and the control. With `htmlFor`, the title labels
 *  the control with that id and `${htmlFor}-desc` is the description's id. `below` sits under
 *  the description (an inline confirmation, for example). */
export function Row({
  title,
  desc,
  children,
  border,
  htmlFor,
  below,
}: {
  title: string;
  desc?: ReactNode;
  children: ReactNode;
  border?: boolean;
  htmlFor?: string;
  below?: ReactNode;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 19,
        padding: "19px 0",
        borderTop: border ? "1px solid var(--sp-border)" : undefined,
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        {htmlFor ? (
          <label htmlFor={htmlFor} style={{ display: "block", fontSize: 16, fontWeight: 600 }}>
            {title}
          </label>
        ) : (
          <div style={{ fontSize: 16, fontWeight: 600 }}>{title}</div>
        )}
        {desc && (
          <div
            id={htmlFor ? `${htmlFor}-desc` : undefined}
            style={{ fontSize: 14, color: "var(--sp-text-3)", marginTop: 2, lineHeight: 1.4 }}
          >
            {desc}
          </div>
        )}
        {below}
      </div>
      <div style={{ flexShrink: 0 }}>{children}</div>
    </div>
  );
}

/** The white box that holds a list of rows. */
export function RowsCard({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <div
      style={{
        background: "var(--sp-surface)",
        border: "1px solid var(--sp-border)",
        borderRadius: 12,
        padding: "5px 19px",
        ...style,
      }}
    >
      {children}
    </div>
  );
}

// ── Status box (the LocalStatus look) ───────────────────────
export type Tone = "neutral" | "ok" | "warn";

/** A status line in the model-download box style: icon, title, text and an optional button.
 *  Warning boxes use the banner colours (#7c2d12 on --sp-warn-bg), not --sp-warn, for text. */
export function StatusBox({
  tone,
  icon,
  title,
  text,
  action,
  role,
  boxRef,
  className,
  style,
}: {
  tone: Tone;
  icon: ReactNode;
  title: ReactNode;
  text?: ReactNode;
  action?: ReactNode;
  role?: "status";
  boxRef?: Ref<HTMLDivElement>;
  className?: string;
  style?: CSSProperties;
}) {
  const warn = tone === "warn";
  return (
    <div
      ref={boxRef}
      role={role}
      className={className}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 14,
        padding: "14px 17px",
        background: warn ? "var(--sp-warn-bg)" : "var(--sp-surface-2)",
        border: "1px solid",
        borderColor: warn ? "#fde68a" : "var(--sp-border)",
        borderRadius: 12,
        flexWrap: "wrap",
        scrollMarginTop: 80,
        ...style,
      }}
    >
      <div
        style={{
          width: 41,
          height: 41,
          borderRadius: 10,
          background: warn
            ? "#fff"
            : tone === "ok"
              ? "var(--sp-success-bg)"
              : "var(--sp-surface-3)",
          color: warn ? "var(--sp-warn)" : tone === "ok" ? "var(--sp-success)" : "var(--sp-text-3)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        {icon}
      </div>
      <div style={{ flex: "1 1 240px", minWidth: 0 }}>
        <div style={{ fontSize: 15, fontWeight: 600, color: warn ? "#7c2d12" : undefined }}>
          {title}
        </div>
        {text && (
          <div
            style={{
              fontSize: 13,
              color: warn ? "#7c2d12" : "var(--sp-text-2)",
              marginTop: 2,
              lineHeight: 1.45,
            }}
          >
            {text}
          </div>
        )}
      </div>
      {action}
    </div>
  );
}

// ── Step pill and option tiles ──────────────────────────────
/** "Step 1" / "Step 2" at the right of a card header. Decorative: the h2 names the card. */
export function StepPill({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      style={{
        marginLeft: "auto",
        fontSize: 12,
        fontWeight: 700,
        color: "var(--sp-indigo-700)",
        background: "var(--sp-indigo-50)",
        border: "1px solid var(--sp-indigo-100)",
        borderRadius: 999,
        padding: "2px 9px",
        whiteSpace: "nowrap",
      }}
    >
      {children}
    </span>
  );
}

export interface TileOption<T extends string> {
  id: T;
  icon: ReactNode;
  title: string;
  example: string;
  /** [label, text] pairs: Privacy, Quality, Speed, Cost, Setup. */
  facts: [string, string][];
  /** Usable right now (shown as "Ready" when not selected); null when Speqify can't tell, as
   *  for a server on this computer that may or may not be running (no chip then). */
  ready: boolean | null;
}

/** A labelled group of option tiles (the LocalQuality tile look). In each tile the aria-pressed
 *  button holds only the title and the chip, so its name is what it shows; the example line and
 *  the facts follow as text and describe it. The button's ::after covers the whole tile, so a
 *  click anywhere selects it (style.css: .sp-tile). */
export function OptionTiles<T extends string>({
  label,
  options,
  selected,
  onSelect,
  minWidth,
}: {
  label: string;
  options: TileOption<T>[];
  selected: T;
  onSelect: (id: T) => void;
  /** Narrowest a tile gets before the grid drops a column. */
  minWidth: number;
}) {
  const id = useId();
  return (
    <div
      role="group"
      aria-label={label}
      style={{
        display: "grid",
        gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${minWidth}px), 1fr))`,
        gap: 10,
      }}
    >
      {options.map((o) => {
        const sel = o.id === selected;
        const base = `${id}-${o.id}`;
        return (
          <div
            key={o.id}
            className="sp-tile"
            style={{
              position: "relative",
              display: "flex",
              flexDirection: "column",
              justifyContent: "flex-start",
              padding: 14,
              borderRadius: 10,
              background: sel ? "var(--sp-indigo-50)" : "var(--sp-surface)",
              border: "1px solid",
              borderColor: sel ? "var(--sp-indigo-300)" : "var(--sp-border)",
            }}
          >
            <button
              type="button"
              className="sp-tile-btn"
              aria-pressed={sel}
              aria-describedby={`${base}-ex ${base}-facts`}
              onClick={() => onSelect(o.id)}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                width: "100%",
                padding: 0,
                background: "none",
                border: "none",
                font: "inherit",
                color: "inherit",
                textAlign: "left",
                cursor: "pointer",
              }}
            >
              <span
                aria-hidden="true"
                style={{ color: "var(--sp-indigo-600)", display: "inline-flex" }}
              >
                {o.icon}
              </span>
              <span style={{ fontSize: 15, fontWeight: 650 }}>{o.title}</span>
              {(sel || o.ready !== null) && (
                <span
                  className={`sp-chip${sel ? " sp-chip-indigo" : o.ready ? " sp-chip-success" : ""}`}
                  style={{
                    height: 20,
                    fontSize: 11,
                    padding: "0 7px",
                    marginLeft: "auto",
                    flexShrink: 0,
                  }}
                >
                  <span className="sp-sr-only">, </span>
                  {sel ? "Selected" : o.ready ? "Ready" : "Not set up"}
                </span>
              )}
            </button>
            <div
              id={`${base}-ex`}
              style={{ fontSize: 13, color: "var(--sp-text-3)", marginTop: 3, lineHeight: 1.4 }}
            >
              {o.example}
            </div>
            <dl
              id={`${base}-facts`}
              style={{
                margin: "10px 0 0",
                display: "grid",
                gridTemplateColumns: "58px 1fr",
                gap: "3px 8px",
                fontSize: 13,
                lineHeight: 1.4,
              }}
            >
              {o.facts.map(([k, v]) => (
                <div key={k} style={{ display: "contents" }}>
                  <dt style={{ color: "var(--sp-text-3)" }}>
                    {k}
                    <span className="sp-sr-only">: </span>
                  </dt>
                  <dd style={{ margin: 0, color: "var(--sp-text-2)" }}>{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        );
      })}
    </div>
  );
}

/** Presets or the agent picker: a labelled group of small aria-pressed buttons. */
export function PresetButtons<T extends string>({
  labelledBy,
  label,
  options,
  selected,
  onSelect,
  style,
}: {
  labelledBy?: string;
  label?: string;
  options: { id: T; name: string }[];
  selected: T;
  onSelect: (id: T) => void;
  style?: CSSProperties;
}) {
  return (
    <div
      role="group"
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : label}
      style={{
        display: "grid",
        gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, 120px), 1fr))`,
        gap: 7,
        ...style,
      }}
    >
      {options.map((p) => {
        const sel = selected === p.id;
        return (
          <button
            key={p.id}
            type="button"
            aria-pressed={sel}
            onClick={() => onSelect(p.id)}
            style={{
              padding: "12px 10px",
              cursor: "pointer",
              background: sel ? "var(--sp-indigo-50)" : "var(--sp-surface)",
              border: "1px solid",
              borderColor: sel ? "var(--sp-indigo-200)" : "var(--sp-border)",
              borderRadius: 10,
              fontSize: 14,
              fontWeight: 600,
              color: sel ? "var(--sp-indigo-700)" : "var(--sp-text)",
            }}
          >
            {p.name}
          </button>
        );
      })}
    </div>
  );
}

// ── Disclosure ───────────────────────────────────────────────
/** A native <details> with a chevron. `open` sets the initial state (and opens it again when
 *  it turns true later, e.g. when a preset needs the field inside). */
export function Disclosure({
  summary,
  children,
  open = false,
  border = true,
  style,
}: {
  summary: ReactNode;
  children: ReactNode;
  open?: boolean;
  border?: boolean;
  style?: CSSProperties;
}) {
  const [isOpen, setOpen] = useState(open);
  useEffect(() => {
    if (open) setOpen(true);
  }, [open]);
  return (
    <details
      open={isOpen}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      style={{ borderTop: border ? "1px solid var(--sp-border)" : undefined, ...style }}
    >
      <summary
        style={{
          listStyle: "none",
          cursor: "pointer",
          padding: "14px 0",
          fontSize: 15,
          fontWeight: 600,
          display: "flex",
          alignItems: "center",
          gap: 8,
        }}
      >
        <Icons.ChevronR
          size={14}
          style={{
            color: "var(--sp-text-3)",
            transform: isOpen ? "rotate(90deg)" : undefined,
            transition: "transform .12s",
            flexShrink: 0,
          }}
        />
        {summary}
      </summary>
      <div
        style={{
          padding: "0 0 14px 22px",
          fontSize: 14,
          color: "var(--sp-text-2)",
          lineHeight: 1.55,
        }}
      >
        {children}
      </div>
    </details>
  );
}

/** The Voice card's id: "Set up Voice" in the agent setup moves focus there. */
export const VOICE_CARD_ID = "speqify-voice-card";

// ── Inline confirmation ──────────────────────────────────────
/** A confirmation that opens in place of a dialog (spec 4.4, 4.5). It takes focus on its first
 *  button; the caller returns focus to the control that opened it. Escape cancels. */
export function InlineConfirm({
  title,
  text,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
}: {
  title: string;
  text: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  return (
    <div
      role="group"
      aria-label={title}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onCancel();
        }
      }}
      style={{
        marginTop: 10,
        padding: "12px 14px",
        borderRadius: 10,
        background: "var(--sp-warn-bg)",
        border: "1px solid #fde68a",
        color: "#7c2d12",
        fontSize: 14,
        lineHeight: 1.45,
      }}
    >
      <b>{title}</b> {text}
      <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
        <button
          ref={first}
          type="button"
          className="sp-btn sp-btn-primary sp-btn-sm"
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
        <button type="button" className="sp-btn sp-btn-secondary sp-btn-sm" onClick={onCancel}>
          {cancelLabel}
        </button>
      </div>
    </div>
  );
}

/** Focus an element after React has re-rendered (e.g. once an inline confirmation closed). */
export function focusSoon(el: { current: HTMLElement | null }) {
  window.setTimeout(() => el.current?.focus(), 0);
}

// ── Command blocks ───────────────────────────────────────────
/** Dark, wrapping, selectable text with a Copy button beside it. `emphasis` is shown in bold
 *  wherever it appears (the pairing code). */
export function CommandBlock({
  text,
  emphasis,
  copyLabel,
  copied: copiedMessage,
}: {
  text: string;
  emphasis?: string;
  /** The Copy button's accessible name, e.g. "Copy the command for Claude Code". */
  copyLabel: string;
  /** What the announcer says after a successful copy. */
  copied: string;
}) {
  const announce = useAnnounce();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // A new command (another agent, a new code) starts with a fresh button.
  useEffect(() => setState("idle"), [text]);

  const copy = () => {
    window.clearTimeout(timer.current);
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setState("copied");
        announce(copiedMessage);
        timer.current = window.setTimeout(() => setState("idle"), 2500);
      })
      .catch(() => {
        setState("failed");
        announce("Couldn’t copy. Select the text and copy it yourself.");
      });
  };

  const parts = emphasis ? text.split(emphasis) : [text];
  return (
    <>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "flex-start",
          gap: 8,
          marginTop: 10,
        }}
      >
        <pre
          style={{
            // Narrower than this, the Copy button moves under the block.
            flex: "1 1 260px",
            minWidth: 0,
            margin: 0,
            padding: "11px 14px",
            background: "#1c1917",
            color: "#f5f5f4",
            borderRadius: 10,
            fontFamily: "var(--sp-mono)",
            fontSize: 13.5,
            lineHeight: 1.5,
            whiteSpace: "pre-wrap",
            wordBreak: "break-all",
            // A command is copied character by character: show "--" as two hyphens.
            fontVariantLigatures: "none",
          }}
        >
          {parts.map((p, i) => (
            <span key={i}>
              {p}
              {i < parts.length - 1 && (
                <b style={{ color: "#c7d2fe", fontWeight: 600 }}>{emphasis}</b>
              )}
            </span>
          ))}
        </pre>
        <button
          type="button"
          className="sp-btn sp-btn-secondary sp-btn-sm"
          // While it shows "Copied" its name is that text (the announcer says it too).
          aria-label={state === "copied" ? undefined : copyLabel}
          title={copyLabel}
          onClick={copy}
          // As tall as one line of the block beside it.
          style={{ height: 42 }}
        >
          {state === "copied" ? (
            <>
              <Icons.Check size={14} stroke={2.4} /> Copied
            </>
          ) : (
            <>
              <Icons.Copy size={14} /> Copy
            </>
          )}
        </button>
      </div>
      {state === "failed" && (
        <div style={{ ...HINT_STYLE, color: "var(--sp-danger)" }}>
          Couldn’t copy. Select the text and copy it yourself.
        </div>
      )}
    </>
  );
}
