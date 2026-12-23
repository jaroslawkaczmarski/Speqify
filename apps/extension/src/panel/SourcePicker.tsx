import { useEffect, useId, useState, type CSSProperties, type ReactNode } from "react";
import { Icons } from "@speqify/ui";
import { useSettings, type CaptureDefaults } from "@/store";
import { Toggle } from "./controls";

type Source = CaptureDefaults["source"];

/** Live microphone-permission state. "unknown" when the Permissions API is absent
 *  (don't lock the toggle then — recording falls back to video-only gracefully). */
function useMicPermission(): string {
  const [state, setState] = useState<string>("unknown");
  useEffect(() => {
    const perms = (
      navigator as Navigator & {
        permissions?: { query?: (d: { name: PermissionName }) => Promise<PermissionStatus> };
      }
    ).permissions;
    let status: PermissionStatus | undefined;
    perms
      ?.query?.({ name: "microphone" as PermissionName })
      .then((p) => {
        status = p;
        setState(p.state);
        p.onchange = () => setState(p.state);
      })
      .catch(() => setState("unknown"));
    return () => {
      if (status) status.onchange = null;
    };
  }, []);
  return state;
}

function SourceOption({
  icon,
  label,
  desc,
  sel,
  onClick,
  badge,
}: {
  icon: ReactNode;
  label: string;
  desc: string;
  sel: boolean;
  onClick: () => void;
  badge?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={sel}
      onClick={onClick}
      style={{
        width: "100%",
        display: "flex",
        alignItems: "center",
        gap: 14,
        padding: 14,
        borderRadius: 12,
        cursor: "pointer",
        textAlign: "left",
        background: sel ? "var(--sp-indigo-50)" : "var(--sp-surface)",
        border: `1px solid ${sel ? "var(--sp-indigo-300)" : "var(--sp-border)"}`,
        boxShadow: sel ? "0 0 0 3px var(--sp-indigo-100)" : "none",
        transition: "all .12s",
      }}
    >
      <div
        style={{
          width: 43,
          height: 43,
          borderRadius: 10,
          background: sel ? "var(--sp-indigo-100)" : "var(--sp-surface-2)",
          color: sel ? "var(--sp-indigo-700)" : "var(--sp-text-2)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        {icon}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
          <span style={{ fontSize: 16, fontWeight: 600 }}>{label}</span>
          {badge && (
            <span
              className="sp-chip sp-chip-indigo"
              style={{ height: 19, fontSize: 11, padding: "0 6px" }}
            >
              {badge}
            </span>
          )}
        </div>
        <div style={{ fontSize: 14, color: "var(--sp-text-3)", marginTop: 2 }}>{desc}</div>
      </div>
      <div
        style={{
          width: 19,
          height: 19,
          borderRadius: 1199,
          border: `2px solid ${sel ? "var(--sp-indigo-600)" : "var(--sp-border-2)"}`,
          background: sel ? "var(--sp-indigo-600)" : "#fff",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        {sel && <div style={{ width: 7, height: 7, borderRadius: 1199, background: "#fff" }} />}
      </div>
    </button>
  );
}

/** An amber warning that opens the place to fix it (the same look as "set up AI"). */
export function Notice({
  text,
  link,
  onClick,
}: {
  text: string;
  link: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        width: "100%",
        textAlign: "left",
        marginBottom: 14,
        padding: "12px 14px",
        borderRadius: 10,
        background: "#FEF3C7",
        border: "1px solid #F59E0B",
        color: "#7C2D12",
        fontSize: 14,
        lineHeight: 1.45,
        cursor: "pointer",
        display: "flex",
        gap: 10,
        alignItems: "flex-start",
      }}
    >
      <Icons.Alert size={17} style={{ flexShrink: 0, marginTop: 1, color: "#B45309" }} />
      <span>
        {text} <u style={{ fontWeight: 700, whiteSpace: "nowrap" }}>{link}</u>
      </span>
    </button>
  );
}

const rowS: CSSProperties = { display: "flex", alignItems: "center", gap: 12, padding: "14px 0" };

const navBtnS: CSSProperties = {
  width: 43,
  height: 43,
  borderRadius: 10,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  background: "var(--sp-surface)",
  border: "1px solid var(--sp-border)",
  cursor: "pointer",
  color: "var(--sp-text-2)",
  flexShrink: 0,
};

function TypeBtn({
  icon,
  label,
  desc,
  sel,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  desc: string;
  sel: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={sel}
      onClick={onClick}
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 5,
        padding: "12px 14px",
        borderRadius: 12,
        cursor: "pointer",
        textAlign: "left",
        background: sel ? "var(--sp-indigo-50)" : "var(--sp-surface)",
        border: `1px solid ${sel ? "var(--sp-indigo-300)" : "var(--sp-border)"}`,
        boxShadow: sel ? "0 0 0 3px var(--sp-indigo-100)" : "none",
        transition: "all .12s",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span
          style={{
            color: sel ? "var(--sp-indigo-700)" : "var(--sp-text-2)",
            display: "inline-flex",
          }}
        >
          {icon}
        </span>
        <span style={{ fontSize: 15, fontWeight: 650 }}>{label}</span>
      </div>
      <span style={{ fontSize: 13, color: "var(--sp-text-3)" }}>{desc}</span>
    </button>
  );
}

export function SourcePicker({
  onStart,
  onCancel,
  onDrafts,
  onSettings,
  draftsCount = 0,
  error,
  notice,
  aiNotReady,
  agent,
}: {
  onStart: () => void;
  onCancel: () => void;
  onDrafts: () => void;
  onSettings: (section?: string) => void;
  draftsCount?: number;
  error?: string | null;
  /** What happened to the last capture ("The capture is in Drafts."). */
  notice?: string | null;
  aiNotReady?: string | null;
  /** In agent mode: the queue replaces Drafts, the connection line shows under the heading and
   *  the warning (if any) is the agent's. */
  agent?: {
    /** Items that need the user (ready to review, failed), and the button's accessible name. */
    badge: number;
    label: string;
    connection: ReactNode;
    notice: { text: string; link: string; onOpen: () => void } | null;
  };
}) {
  const { capture, setCapture } = useSettings();
  const setSource = (source: Source) => setCapture({ source });
  const isRec = capture.mode === "recording";
  const setMode = (mode: CaptureDefaults["mode"]) => {
    // Screenshots target the current tab/area/element, never a desktop window.
    if (mode === "screenshot" && capture.source === "window") setCapture({ mode, source: "tab" });
    else setCapture({ mode });
  };
  const micPerm = useMicPermission();
  const ids = { mic: useId(), cursor: useId(), mask: useId(), repro: useId(), quality: useId() };
  // Chrome can't prompt for the mic from the side panel, so "prompt"/"denied" both
  // mean unusable here. "unknown" (no Permissions API) → don't lock, let it try.
  const micUsable = micPerm === "granted" || micPerm === "unknown";

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div className="sp-scroll" style={{ flex: 1, overflowY: "auto", padding: 19 }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 10, marginBottom: 17 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 style={{ margin: 0, fontSize: 19, fontWeight: 650, letterSpacing: "-0.01em" }}>
              What do you want to capture?
            </h1>
            <div style={{ fontSize: 15, color: "var(--sp-text-3)", marginTop: 5 }}>
              {isRec
                ? "Pick a source, choose your options, then start the recording."
                : "Snap a screenshot, then describe the issue — or dictate it."}
            </div>
          </div>
          <button
            type="button"
            onClick={onDrafts}
            title={agent ? "Agent queue" : "Drafts"}
            aria-label={
              agent ? agent.label : draftsCount > 0 ? `Drafts (${draftsCount})` : "Drafts"
            }
            style={{ ...navBtnS, position: "relative" }}
          >
            {agent ? <Icons.List size={22} /> : <Icons.Edit size={22} />}
            {(agent ? agent.badge : draftsCount) > 0 && (
              <span
                aria-hidden="true"
                style={{
                  position: "absolute",
                  top: -6,
                  right: -6,
                  background: "var(--sp-indigo-600)",
                  color: "#fff",
                  fontSize: 11,
                  fontWeight: 700,
                  lineHeight: 1,
                  padding: "2px 5px",
                  minWidth: 18,
                  height: 18,
                  borderRadius: 1199,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  border: "1.5px solid var(--sp-bg)",
                }}
              >
                {agent ? agent.badge : draftsCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => onSettings()}
            title="Settings"
            aria-label="Settings"
            style={navBtnS}
          >
            <Icons.Cog size={22} />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            style={{
              marginBottom: 14,
              padding: "10px 12px",
              borderRadius: 10,
              background: "var(--sp-danger-bg)",
              border: "1px solid #FECACA",
              color: "var(--sp-danger)",
              fontSize: 14,
            }}
          >
            {error}
          </div>
        )}
        {notice && (
          <div
            role="status"
            style={{
              marginBottom: 14,
              padding: "10px 12px",
              borderRadius: 10,
              background: "var(--sp-surface-2)",
              border: "1px solid var(--sp-border)",
              color: "var(--sp-text-2)",
              fontSize: 14,
            }}
          >
            {notice}
          </div>
        )}

        {agent?.connection}

        {agent?.notice && (
          <Notice text={agent.notice.text} link={agent.notice.link} onClick={agent.notice.onOpen} />
        )}

        {!agent && aiNotReady && (
          <button
            onClick={() => onSettings("voice")}
            style={{
              width: "100%",
              textAlign: "left",
              marginBottom: 14,
              padding: "12px 14px",
              borderRadius: 10,
              background: "#FEF3C7",
              border: "1px solid #F59E0B",
              color: "#7C2D12",
              fontSize: 14,
              lineHeight: 1.45,
              cursor: "pointer",
              display: "flex",
              gap: 10,
              alignItems: "flex-start",
            }}
          >
            <Icons.Cog size={17} style={{ flexShrink: 0, marginTop: 1, color: "#B45309" }} />
            <span>
              {aiNotReady}{" "}
              <u style={{ fontWeight: 700, whiteSpace: "nowrap" }}>
                Open Voice &amp; AI settings →
              </u>
            </span>
          </button>
        )}

        <div style={{ display: "flex", gap: 10 }}>
          <TypeBtn
            sel={!isRec}
            onClick={() => setMode("screenshot")}
            icon={<Icons.Image size={18} />}
            label="Screenshot"
            desc="One still frame"
          />
          <TypeBtn
            sel={isRec}
            onClick={() => setMode("recording")}
            icon={
              <div style={{ width: 12, height: 12, borderRadius: 1199, background: "#DC2626" }} />
            }
            label="Recording"
            desc="Screen video + steps"
          />
        </div>

        <SectionLabel>{isRec ? "Record from" : "Screenshot of"}</SectionLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <SourceOption
            sel={capture.source === "area"}
            onClick={() => setSource("area")}
            icon={<Icons.Crop size={22} />}
            label="Custom area"
            desc={
              isRec
                ? "Drag a region of this tab; the recording is cropped to it."
                : "Drag a region of this tab to crop the screenshot."
            }
            badge="recommended"
          />
          <SourceOption
            sel={capture.source === "element"}
            onClick={() => setSource("element")}
            icon={<Icons.Crosshair size={22} />}
            label="Element"
            desc={
              isRec
                ? "Click a DOM element to crop the recording to it."
                : "Click a DOM element to crop the screenshot to it."
            }
          />
          <SourceOption
            sel={capture.source === "tab"}
            onClick={() => setSource("tab")}
            icon={<Icons.Image size={22} />}
            label="Current tab"
            desc={
              isRec
                ? "The whole browser tab. Click rings drawn when cursor highlight is on."
                : "The whole visible browser tab."
            }
          />
          {isRec && (
            <SourceOption
              sel={capture.source === "window"}
              onClick={() => setSource("window")}
              icon={<Icons.Layers size={22} />}
              label="Window or screen"
              desc="Anything on your desktop — for cross-app bug demos."
            />
          )}
        </div>

        {isRec && (capture.source === "area" || capture.source === "element") && (
          <div
            style={{
              marginTop: 10,
              padding: "10px 12px",
              borderRadius: 10,
              background: "var(--sp-indigo-50)",
              border: "1px solid var(--sp-indigo-100)",
              color: "var(--sp-indigo-700)",
              fontSize: 14,
              lineHeight: 1.45,
            }}
          >
            In the share prompt, choose <b>This tab</b> — the crop lines up with the page you're on.
          </div>
        )}

        <SectionLabel>Options</SectionLabel>
        <div
          style={{
            background: "var(--sp-surface)",
            border: "1px solid var(--sp-border)",
            borderRadius: 12,
            padding: "5px 14px",
          }}
        >
          <div style={rowS}>
            <Icons.Mic
              size={17}
              style={{ color: micUsable ? "var(--sp-text-3)" : "var(--sp-text-4)" }}
            />
            <div style={{ flex: 1 }}>
              <label
                htmlFor={ids.mic}
                style={{
                  display: "block",
                  fontSize: 15,
                  fontWeight: 600,
                  color: micUsable ? undefined : "var(--sp-text-3)",
                }}
              >
                {isRec ? "Record voice over" : "Dictate the description"}
              </label>
              {micUsable ? (
                <div id={`${ids.mic}-desc`} style={{ fontSize: 13, color: "var(--sp-text-3)" }}>
                  {isRec
                    ? "Narrate while you reproduce. Transcribed automatically."
                    : "Off: you fill the form. On: record a voice note → AI drafts it."}
                </div>
              ) : (
                <div id={`${ids.mic}-desc`} style={{ fontSize: 13, color: "#B45309" }}>
                  Microphone access not granted.{" "}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      onSettings("voice");
                    }}
                    style={{
                      background: "none",
                      border: "none",
                      padding: 0,
                      cursor: "pointer",
                      color: "var(--sp-indigo-600)",
                      fontWeight: 600,
                      textDecoration: "underline",
                      font: "inherit",
                    }}
                  >
                    Allow in Settings
                  </button>
                </div>
              )}
            </div>
            <Toggle
              id={ids.mic}
              label={isRec ? "Record voice over" : "Dictate the description"}
              describedBy={`${ids.mic}-desc`}
              on={micUsable && capture.mic}
              onChange={(mic) => setCapture({ mic })}
              disabled={!micUsable}
            />
          </div>
          {isRec && (
            <div style={{ ...rowS, borderTop: "1px solid var(--sp-border)" }}>
              <Icons.Crosshair size={17} style={{ color: "var(--sp-text-3)" }} />
              <div style={{ flex: 1 }}>
                <label
                  htmlFor={ids.cursor}
                  style={{ display: "block", fontSize: 15, fontWeight: 600 }}
                >
                  Highlight cursor
                </label>
                <div id={`${ids.cursor}-desc`} style={{ fontSize: 13, color: "var(--sp-text-3)" }}>
                  Adds a ring around clicks for clarity.
                </div>
              </div>
              <Toggle
                id={ids.cursor}
                label="Highlight cursor"
                describedBy={`${ids.cursor}-desc`}
                on={capture.cursor}
                onChange={(cursor) => setCapture({ cursor })}
              />
            </div>
          )}
          {isRec && (
            <div style={{ ...rowS, borderTop: "1px solid var(--sp-border)" }}>
              <Icons.Globe size={17} style={{ color: "var(--sp-text-3)" }} />
              <div style={{ flex: 1 }}>
                <label
                  htmlFor={ids.quality}
                  style={{ display: "block", fontSize: 15, fontWeight: 600 }}
                >
                  Quality
                </label>
                <div style={{ fontSize: 13, color: "var(--sp-text-3)" }}>
                  1080p, 30 fps · ~3 MB per minute
                </div>
              </div>
              <select
                id={ids.quality}
                className="sp-input"
                style={{ width: 115, height: 34, padding: "0 7px", fontSize: 13 }}
                value={capture.quality}
                onChange={(e) =>
                  setCapture({ quality: e.target.value as CaptureDefaults["quality"] })
                }
              >
                <option value="720">720p</option>
                <option value="1080">1080p</option>
                <option value="1440">1440p</option>
              </select>
            </div>
          )}
          <div style={{ ...rowS, borderTop: "1px solid var(--sp-border)" }}>
            <Icons.Lock
              size={17}
              style={{ color: capture.mask ? "var(--sp-indigo-600)" : "var(--sp-text-3)" }}
            />
            <div style={{ flex: 1 }}>
              <label htmlFor={ids.mask} style={{ display: "block", fontSize: 15, fontWeight: 600 }}>
                Blur personal data
              </label>
              <div id={`${ids.mask}-desc`} style={{ fontSize: 13, color: "var(--sp-text-3)" }}>
                Best-effort: blurs emails, phone numbers and personal form fields on this page while
                capturing.{" "}
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    onSettings("privacy");
                  }}
                  style={{
                    background: "none",
                    border: "none",
                    padding: 0,
                    cursor: "pointer",
                    color: "var(--sp-indigo-600)",
                    fontWeight: 600,
                    textDecoration: "underline",
                    font: "inherit",
                  }}
                >
                  More
                </button>
              </div>
            </div>
            <Toggle
              id={ids.mask}
              label="Blur personal data"
              describedBy={`${ids.mask}-desc`}
              on={capture.mask}
              onChange={(mask) => setCapture({ mask })}
            />
          </div>
        </div>

        {isRec && (
          <>
            <SectionLabel>Add-ons</SectionLabel>
            <div
              style={{
                background: "var(--sp-surface)",
                border: "1px solid var(--sp-border)",
                borderRadius: 12,
                padding: "5px 14px",
              }}
            >
              <div style={rowS}>
                <Icons.Bolt
                  size={17}
                  style={{ color: capture.repro ? "#7C3AED" : "var(--sp-text-3)" }}
                />
                <div style={{ flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                    <label htmlFor={ids.repro} style={{ fontSize: 15, fontWeight: 600 }}>
                      Record reproduction steps
                    </label>
                    <span
                      className="sp-chip"
                      style={{ height: 19, fontSize: 11, padding: "0 6px" }}
                    >
                      Default on
                    </span>
                  </div>
                  <div id={`${ids.repro}-desc`} style={{ fontSize: 13, color: "var(--sp-text-3)" }}>
                    Captures every click, input & URL change as a replayable timeline.
                  </div>
                </div>
                <Toggle
                  id={ids.repro}
                  label="Record reproduction steps"
                  describedBy={`${ids.repro}-desc`}
                  on={capture.repro}
                  onChange={(repro) => setCapture({ repro })}
                />
              </div>
            </div>
          </>
        )}
      </div>

      <div
        style={{
          padding: 14,
          borderTop: "1px solid var(--sp-border)",
          display: "flex",
          gap: 10,
          background: "var(--sp-surface)",
        }}
      >
        <button
          onClick={onCancel}
          className="sp-btn sp-btn-secondary"
          style={{ flex: 1, justifyContent: "center" }}
        >
          Cancel
        </button>
        <button
          onClick={onStart}
          className="sp-btn sp-btn-primary"
          style={{ flex: 2, justifyContent: "center" }}
        >
          {isRec ? (
            <>
              <div style={{ width: 10, height: 10, borderRadius: 1199, background: "#fff" }} />{" "}
              Start recording
            </>
          ) : (
            <>
              <Icons.Image size={16} /> Take screenshot
            </>
          )}
        </button>
      </div>
    </div>
  );
}

function SectionLabel({ children }: { children: string }) {
  return (
    <div
      style={{
        fontSize: 13,
        fontWeight: 600,
        color: "var(--sp-text-3)",
        textTransform: "uppercase",
        letterSpacing: "0.05em",
        marginTop: 22,
        marginBottom: 10,
      }}
    >
      {children}
    </div>
  );
}
