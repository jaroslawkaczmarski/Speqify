import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { browser } from "#imports";
import { Icons, SpeqifyWordmark, Trackers, type TrackerLogoName } from "@speqify/ui";
import { listProjects, type TicketType, type TrackerConfig, type TrackerKind } from "@speqify/core";
import { useSettings } from "@/store";
import { OPEN_HINT, SHORTCUTS } from "@/lib/shortcuts";
import { parseMaskSelectors } from "@/lib/mask";
import { Toggle } from "@/panel/controls";
import { PROJECT_WORDS, ProjectPicker } from "@/panel/ProjectPicker";
import { Announcer, Label, Row, SectionHeading } from "./ui";
import { VoiceSection, type SettingsTarget } from "./voice-ai";
import { GithubConnect } from "./github-connect";

type Section = "integrations" | "voice" | "templates" | "shortcuts" | "privacy" | "about";

const SECTIONS: { id: Section; label: string; icon: ReactNode }[] = [
  { id: "integrations", label: "Integrations", icon: <Icons.Layers size={17} /> },
  { id: "voice", label: "Voice & AI", icon: <Icons.Sparkles size={17} /> },
  { id: "templates", label: "Templates", icon: <Icons.Edit size={17} /> },
  { id: "shortcuts", label: "Shortcuts", icon: <Icons.Bolt size={17} /> },
  { id: "privacy", label: "Privacy & data", icon: <Icons.Lock size={17} /> },
  { id: "about", label: "About", icon: <Icons.Sparkles size={17} /> },
];

/**
 * Map the URL hash to a settings section + optional focus target. The hash is
 * `#<section>` or `#<section>:<focus>` (e.g. `#voice:mic` deep-links to Voice & AI
 * and highlights the microphone control).
 */
function parseHash(): { section: Section | null; focus: string | null } {
  if (typeof location === "undefined") return { section: null, focus: null };
  const [h, focus] = location.hash.replace(/^#/, "").split(":");
  return {
    section: SECTIONS.some((s) => s.id === h) ? (h as Section) : null,
    focus: focus || null,
  };
}

function closeSettingsTab() {
  browser.tabs
    .getCurrent()
    .then((t) => {
      if (t?.id != null) void browser.tabs.remove(t.id);
      else window.close();
    })
    .catch(() => window.close());
}

export function SettingsApp() {
  const [section, setSection] = useState<Section>(() => parseHash().section ?? "integrations");
  const [focus, setFocus] = useState<string | null>(() => parseHash().focus);
  const hydrated = useSettings((s) => s.hydrated);
  // A link inside a section ("Open Integrations") moves focus to the new section's heading.
  const [focusHeading, setFocusHeading] = useState(0);
  const go = (target: SettingsTarget) => {
    setSection(target);
    setFocus(null);
    setFocusHeading((n) => n + 1);
  };
  useEffect(() => {
    if (!focusHeading) return;
    window.scrollTo({ top: 0 });
    document.querySelector<HTMLElement>("main h1")?.focus();
  }, [focusHeading]);

  // Honour deep-links like options.html#voice:mic, including when the panel re-points an
  // already-open settings tab (which only changes the hash → fires hashchange).
  useEffect(() => {
    const onHash = () => {
      const { section: s, focus: f } = parseHash();
      if (s) setSection(s);
      setFocus(f);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  return (
    <Announcer>
      <div
        className="sp"
        style={{
          width: "100%",
          minHeight: "100vh",
          background: "var(--sp-bg)",
          display: "flex",
          color: "var(--sp-text)",
        }}
      >
        {/* sidenav */}
        <nav
          aria-label="Settings"
          style={{
            width: 264,
            background: "var(--sp-surface)",
            borderRight: "1px solid var(--sp-border)",
            padding: "24px 14px",
            display: "flex",
            flexDirection: "column",
            position: "sticky",
            top: 0,
            height: "100vh",
          }}
        >
          <div style={{ padding: "0 10px 19px" }}>
            <SpeqifyWordmark height={24} />
          </div>
          <div
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: "var(--sp-text-3)",
              textTransform: "uppercase",
              letterSpacing: "0.06em",
              padding: "10px 12px 5px",
            }}
          >
            Settings
          </div>
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-current={section === s.id ? "page" : undefined}
              onClick={() => {
                setSection(s.id);
                setFocus(null);
              }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "10px 12px",
                borderRadius: 7,
                border: "none",
                background: section === s.id ? "var(--sp-indigo-50)" : "transparent",
                color: section === s.id ? "var(--sp-indigo-700)" : "var(--sp-text-2)",
                fontSize: 16,
                fontWeight: section === s.id ? 600 : 500,
                cursor: "pointer",
                textAlign: "left",
                marginBottom: 2,
              }}
            >
              {s.icon}
              {s.label}
            </button>
          ))}
          <div style={{ flex: 1 }} />
          <div
            style={{
              padding: 14,
              background: "var(--sp-surface-2)",
              borderRadius: 12,
              border: "1px solid var(--sp-border)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 7,
                fontSize: 13,
                fontWeight: 600,
              }}
            >
              <Icons.Lock size={13} style={{ color: "var(--sp-success)" }} /> Local-first
            </div>
            <div style={{ fontSize: 13, color: "var(--sp-text-3)", marginTop: 5, lineHeight: 1.4 }}>
              No Speqify account. Your tracker API keys stay in your browser.
            </div>
          </div>
        </nav>

        {/* content */}
        <main style={{ flex: 1, overflow: "auto", position: "relative" }}>
          <div
            style={{
              position: "sticky",
              top: 0,
              zIndex: 5,
              display: "flex",
              justifyContent: "flex-end",
              gap: 10,
              padding: "14px 29px",
              background: "var(--sp-bg)",
              borderBottom: "1px solid var(--sp-border)",
            }}
          >
            <button
              type="button"
              onClick={closeSettingsTab}
              className="sp-btn sp-btn-secondary sp-btn-sm"
            >
              <Icons.X size={14} /> Close settings
            </button>
          </div>
          <div style={{ padding: "34px 48px 58px" }}>
            {!hydrated ? (
              <div style={{ color: "var(--sp-text-3)", fontSize: 16 }}>Loading…</div>
            ) : section === "integrations" ? (
              <IntegrationsSection />
            ) : section === "voice" ? (
              <VoiceSection focusTarget={focus} onNavigate={go} />
            ) : section === "templates" ? (
              <TemplatesSection />
            ) : (
              <SimpleSection id={section} />
            )}
          </div>
        </main>
      </div>
    </Announcer>
  );
}

const TRACKER_META: Record<TrackerKind, { name: string; logo: TrackerLogoName }> = {
  jira: { name: "Jira", logo: "Jira" },
  github: { name: "GitHub Issues", logo: "GitHub" },
  linear: { name: "Linear", logo: "Linear" },
  gitlab: { name: "GitLab Issues", logo: "GitLab" },
};

function subOf(t: TrackerConfig): string {
  switch (t.kind) {
    case "jira":
      return `${t.site} · ${t.projectKey}`;
    case "github":
      return t.auth === "app" && t.login
        ? `${t.owner}/${t.repo} · signed in as ${t.login}`
        : `${t.owner}/${t.repo}`;
    case "linear":
      return t.teamName ?? t.teamId;
    case "gitlab":
      return t.projectId;
  }
}

function IntegrationsSection() {
  const { tracker, setTracker: replaceTracker } = useSettings();
  const [connecting, setConnecting] = useState<TrackerKind | null>(null);

  const others = (Object.keys(TRACKER_META) as TrackerKind[]).filter((k) => k !== tracker?.kind);

  return (
    <div style={{ maxWidth: 864 }}>
      <SectionHeading
        title="Integration"
        sub="One active tracker at a time. Every new ticket goes here."
      />

      {tracker && (
        <div style={{ marginTop: 29 }}>
          <Label>Active tracker</Label>
          {(() => {
            const meta = TRACKER_META[tracker.kind];
            const L = Trackers[meta.logo];
            return (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 17,
                  padding: "19px 22px",
                  background: "var(--sp-surface)",
                  border: "1px solid var(--sp-indigo-100)",
                  borderRadius: 12,
                  boxShadow: "0 0 0 2px var(--sp-indigo-50)",
                }}
              >
                <div
                  style={{
                    width: 53,
                    height: 53,
                    borderRadius: 12,
                    background: "var(--sp-surface-2)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <L size={29} />
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <span style={{ fontSize: 17, fontWeight: 650 }}>{meta.name}</span>
                    <span className="sp-chip sp-chip-success">
                      <Icons.Check size={12} stroke={2.4} /> Connected
                    </span>
                  </div>
                  <div style={{ fontSize: 14, color: "var(--sp-text-3)", marginTop: 2 }}>
                    {subOf(tracker)}
                  </div>
                </div>
                <button
                  className="sp-btn sp-btn-secondary sp-btn-sm"
                  onClick={() => setConnecting(tracker.kind)}
                >
                  Configure
                </button>
                <button
                  className="sp-btn sp-btn-ghost sp-btn-sm"
                  onClick={() => replaceTracker(null)}
                >
                  Disconnect
                </button>
              </div>
            );
          })()}
        </div>
      )}

      <div style={{ marginTop: 34 }}>
        <Label>{tracker ? "Switch to another tracker" : "Connect a tracker"}</Label>
        <div style={{ fontSize: 14, color: "var(--sp-text-3)", marginBottom: 12, lineHeight: 1.4 }}>
          {tracker
            ? "Connecting another tracker replaces the current active destination. Switch any time."
            : "Pick where Speqify should create your issues. Credentials stay in your browser."}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
          {others.map((k) => {
            const meta = TRACKER_META[k];
            const L = Trackers[meta.logo];
            return (
              <button
                key={k}
                onClick={() => setConnecting(k)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  padding: "14px 17px",
                  cursor: "pointer",
                  textAlign: "left",
                  background: "var(--sp-surface)",
                  border: "1px solid var(--sp-border)",
                  borderRadius: 12,
                }}
              >
                <L size={24} />
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 16, fontWeight: 600 }}>{meta.name}</div>
                  <div style={{ fontSize: 13, color: "var(--sp-text-3)" }}>Connect…</div>
                </div>
                <Icons.Plus size={14} style={{ color: "var(--sp-text-3)" }} />
              </button>
            );
          })}
        </div>
      </div>

      {connecting === "github" && (
        <GithubConnect
          initial={tracker?.kind === "github" ? tracker : undefined}
          onCancel={() => setConnecting(null)}
          onSave={(cfg) => {
            replaceTracker(cfg);
            setConnecting(null);
          }}
        />
      )}
      {connecting && connecting !== "github" && (
        <ConnectForm
          kind={connecting}
          initial={tracker?.kind === connecting ? tracker : undefined}
          onCancel={() => setConnecting(null)}
          onSave={(cfg) => {
            replaceTracker(cfg);
            setConnecting(null);
          }}
        />
      )}
    </div>
  );
}

function field(f: Record<string, string>, k: string) {
  return (f[k] ?? "").trim();
}

/** Trackers connected with the plain form; GitHub has its own (github-connect.tsx). */
type FormKind = Exclude<TrackerKind, "github">;

function buildConfig(kind: FormKind, f: Record<string, string>): TrackerConfig | null {
  const v = (k: string) => field(f, k);
  switch (kind) {
    case "jira":
      return v("site") && v("email") && v("token") && v("projectKey")
        ? {
            kind,
            site: v("site"),
            email: v("email"),
            token: v("token"),
            projectKey: v("projectKey"),
            issueType: v("issueType"),
          }
        : null;
    case "linear":
      return v("apiKey") && v("teamId")
        ? {
            kind,
            apiKey: v("apiKey"),
            teamId: v("teamId"),
            teamName: v("teamName") || undefined,
          }
        : null;
    case "gitlab":
      return v("projectId") && v("token")
        ? { kind, baseUrl: v("baseUrl") || undefined, projectId: v("projectId"), token: v("token") }
        : null;
  }
}

function toFields(t: TrackerConfig | undefined): Record<string, string> {
  if (!t) return {};
  switch (t.kind) {
    case "github":
      return {};
    case "jira":
      return {
        site: t.site,
        email: t.email,
        token: t.token,
        projectKey: t.projectKey,
        issueType: t.issueType,
      };
    case "linear":
      return { apiKey: t.apiKey, teamId: t.teamId, teamName: t.teamName ?? "" };
    case "gitlab":
      return { baseUrl: t.baseUrl ?? "", projectId: t.projectId, token: t.token };
  }
}

/** The rest of the connection; the project comes from a list read with it. */
const FIELDS: Record<
  FormKind,
  { key: string; label: string; hint?: string; example?: string; password?: boolean }[]
> = {
  jira: [
    { key: "site", label: "Site", hint: "your-team (→ your-team.atlassian.net)" },
    { key: "email", label: "Email" },
    { key: "token", label: "API token", password: true },
    {
      key: "issueType",
      label: "Issue type (optional)",
      hint: "One type for every issue. Leave empty to match the ticket: Bug, Story, Task…",
      example: "Bug",
    },
  ],
  linear: [{ key: "apiKey", label: "API key", hint: "Personal API key", password: true }],
  gitlab: [
    { key: "baseUrl", label: "Base URL", hint: "Leave blank for gitlab.com" },
    { key: "token", label: "Access token", hint: "Scope: api", password: true },
  ],
};

/** The form field that holds the project. */
const PROJECT_FIELD: Record<FormKind, string> = {
  jira: "projectKey",
  linear: "teamId",
  gitlab: "projectId",
};

function ConnectForm({
  kind,
  initial,
  onSave,
  onCancel,
}: {
  kind: FormKind;
  initial?: TrackerConfig;
  onSave: (cfg: TrackerConfig) => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState<Record<string, string>>(() => toFields(initial));
  /** The connection the list of projects was asked for with; typing in the form closes it. */
  const [listed, setListed] = useState<TrackerConfig | null>(null);
  const formId = useId();
  const meta = TRACKER_META[kind];
  const L = Trackers[meta.logo];
  const cfg = buildConfig(kind, f);
  const words = PROJECT_WORDS[kind];
  const projectField = PROJECT_FIELD[kind];
  const chosen = f[projectField] || null;
  /** The connection without a project yet, once everything else is filled in. */
  const connection = buildConfig(kind, { ...f, [projectField]: chosen ?? "-" });
  const load = useCallback(async () => (listed ? listProjects(listed) : []), [listed]);
  const set = (key: string, value: string) => {
    setListed(null);
    setF((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <div
      style={{
        marginTop: 24,
        padding: 22,
        background: "var(--sp-surface)",
        border: "1px solid var(--sp-border)",
        borderRadius: 14,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 17 }}>
        <L size={26} />
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 650 }}>Connect {meta.name}</h2>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
        {FIELDS[kind].map((fd) => (
          <div
            key={fd.key}
            style={{
              gridColumn: fd.key === "token" || fd.key === "apiKey" ? "1 / -1" : undefined,
            }}
          >
            <Label htmlFor={`${formId}-${fd.key}`}>{fd.label}</Label>
            <input
              id={`${formId}-${fd.key}`}
              aria-describedby={fd.hint ? `${formId}-${fd.key}-hint` : undefined}
              className="sp-input"
              type={fd.password ? "password" : "text"}
              value={f[fd.key] ?? ""}
              placeholder={fd.example ?? fd.hint}
              onChange={(e) => set(fd.key, e.target.value)}
            />
            {fd.hint && (
              <div
                id={`${formId}-${fd.key}-hint`}
                style={{ fontSize: 13, color: "var(--sp-text-4)", marginTop: 5 }}
              >
                {fd.hint}
              </div>
            )}
          </div>
        ))}
      </div>
      <div style={{ marginTop: 16 }}>
        <Label id={`${formId}-project`}>{words.one[0]!.toUpperCase() + words.one.slice(1)}</Label>
        <div style={{ fontSize: 13, color: "var(--sp-text-3)", marginBottom: 8, lineHeight: 1.4 }}>
          New issues go here. You can switch to another {words.one} on the panel's review screen
          too.
        </div>
        {listed ? (
          <ProjectPicker
            kind={kind}
            load={load}
            value={chosen ? { id: chosen, name: f.teamName || chosen } : null}
            onPick={(p) =>
              setF((prev) => ({
                ...prev,
                [projectField]: p.id,
                ...(kind === "linear" ? { teamName: p.name } : {}),
              }))
            }
          />
        ) : (
          <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14 }}>
            {chosen && <span style={{ fontWeight: 600 }}>{f.teamName || chosen}</span>}
            <button
              type="button"
              className="sp-btn sp-btn-secondary sp-btn-sm"
              disabled={!connection}
              onClick={() => setListed(connection)}
            >
              {chosen ? `Change the ${words.one}` : `Choose the ${words.one}`}
            </button>
          </div>
        )}
      </div>
      <div style={{ display: "flex", gap: 10, marginTop: 19 }}>
        <button className="sp-btn sp-btn-secondary" onClick={onCancel}>
          Cancel
        </button>
        <button
          className="sp-btn sp-btn-primary"
          disabled={!cfg}
          onClick={() => cfg && onSave(cfg)}
        >
          <Icons.Check size={16} /> Save &amp; connect
        </button>
      </div>
    </div>
  );
}

const TEMPLATE_TYPES: { type: TicketType; name: string }[] = [
  { type: "bug", name: "Bug report" },
  { type: "feature", name: "Feature / user story" },
  { type: "task", name: "Task" },
  { type: "improvement", name: "Improvement" },
];

function TemplatesSection() {
  const { templates, setTemplate, resetTemplates } = useSettings();
  return (
    <div style={{ maxWidth: 864 }}>
      <SectionHeading
        title="Ticket templates"
        sub="The Markdown structure Speqify asks the model to fill for each issue type. Keep the headings; the model writes each section from your voice note and the page context. Gemini Nano and remote models use them; the downloaded on-device models are too small to follow them, so they write a short description instead."
      />
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
        <button className="sp-btn sp-btn-ghost sp-btn-sm" onClick={resetTemplates}>
          <Icons.Trash size={14} /> Reset to defaults
        </button>
      </div>
      <div style={{ marginTop: 5, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
        {TEMPLATE_TYPES.map((t) => (
          <div
            key={t.type}
            style={{
              background: "var(--sp-surface)",
              border: "1px solid var(--sp-border)",
              borderRadius: 12,
              padding: 17,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
              <span style={{ fontSize: 16, fontWeight: 600 }}>{t.name}</span>
              <span className="sp-chip">{t.type}</span>
            </div>
            <textarea
              className="sp-textarea"
              rows={5}
              value={templates[t.type]}
              onChange={(e) => setTemplate(t.type, e.target.value)}
              placeholder="Leave blank to let the model structure it freely"
              style={{ fontFamily: "var(--sp-mono)", fontSize: 14, lineHeight: 1.6 }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function MaskSettings() {
  const { capture, setCapture } = useSettings();
  const id = useId();
  const lines = capture.maskSelectors.split("\n").filter((l) => l.trim());
  const invalid = lines.length - parseMaskSelectors(capture.maskSelectors).length;
  return (
    <div
      style={{
        marginTop: 24,
        background: "var(--sp-surface)",
        border: "1px solid var(--sp-border)",
        borderRadius: 12,
        padding: "5px 19px 19px",
      }}
    >
      <Row
        htmlFor={`${id}-mask`}
        title="Blur personal data while capturing"
        desc="Blurs email, phone, password, name, address and card fields, and paints over emails and phone numbers in page text, on the captured tab. Recorded steps hide the same values. Off by default; also switchable in the capture panel."
      >
        <Toggle
          id={`${id}-mask`}
          label="Blur personal data while capturing"
          describedBy={`${id}-mask-desc`}
          on={capture.mask}
          onChange={(mask) => setCapture({ mask })}
        />
      </Row>
      <Label htmlFor={`${id}-selectors`}>
        Also blur these elements · one CSS selector per line
      </Label>
      <textarea
        id={`${id}-selectors`}
        className="sp-textarea"
        rows={4}
        value={capture.maskSelectors}
        onChange={(e) => setCapture({ maskSelectors: e.target.value })}
        placeholder={".customer-name\n[data-pii]\n#account-panel"}
        style={{ fontFamily: "var(--sp-mono)", fontSize: 14, lineHeight: 1.6 }}
      />
      {invalid > 0 && (
        <div style={{ fontSize: 13, color: "var(--sp-danger)", marginTop: 7 }}>
          {invalid === 1 ? "1 line isn't" : `${invalid} lines aren't`} a valid CSS selector and will
          be ignored.
        </div>
      )}
      <div style={{ fontSize: 14, color: "var(--sp-text-3)", marginTop: 12, lineHeight: 1.5 }}>
        Best-effort, so check the capture before you send it. Not covered: content inside iframes,
        shadow DOM, canvas and images, other windows in a whole-screen recording, emails typed into
        plain text fields, and pages Speqify can't run on, such as browser pages and the extension
        store. After the page navigates, the new page can show for a moment before it is blurred
        again.
      </div>
    </div>
  );
}

function SimpleSection({ id }: { id: Section }) {
  const copy: Record<string, { title: string; sub: string; body: ReactNode }> = {
    shortcuts: {
      title: "Keyboard shortcuts",
      sub: `Shown for your operating system. ${OPEN_HINT}`,
      body: (
        <div
          style={{
            marginTop: 24,
            background: "var(--sp-surface)",
            border: "1px solid var(--sp-border)",
            borderRadius: 12,
            padding: "5px 19px",
          }}
        >
          {Object.values(SHORTCUTS).map((s, i) => (
            <Row key={s.label} title={s.label} border={i > 0}>
              <span style={{ display: "inline-flex", gap: 5 }}>
                {s.keys.map((k, j) => (
                  <span key={j} className="sp-kbd">
                    {k}
                  </span>
                ))}
              </span>
            </Row>
          ))}
        </div>
      ),
    },
    privacy: {
      title: "Privacy & data",
      sub: "Speqify is local-first by design.",
      body: (
        <>
          <MaskSettings />
          <ul
            style={{
              marginTop: 19,
              color: "var(--sp-text-2)",
              fontSize: 16,
              lineHeight: 1.7,
              paddingLeft: 22,
            }}
          >
            <li>No Speqify account and no Speqify server — there is nothing to sign in to.</li>
            <li>Tracker tokens and AI keys are stored only in your browser's local storage.</li>
            <li>
              Your voice becomes text on this computer. Its sound leaves only inside a screen
              recording that you attach to an issue.
            </li>
            <li>
              Who writes the issue decides where your note goes: “In your browser” and “A model
              server on this computer” write the issue on this computer; “A cloud AI API” sends your
              note and page details to that API; “Your AI agent” sends your note, screenshots and
              page details to your agent’s AI provider.
            </li>
          </ul>
        </>
      ),
    },
    about: {
      title: "About Speqify",
      sub: "Talk to your tracker — Speqify writes the ticket.",
      body: (
        <div style={{ marginTop: 19, color: "var(--sp-text-2)", fontSize: 16, lineHeight: 1.7 }}>
          A cross-browser sidebar that turns a voice note + page context into a structured issue in
          Jira, GitHub, Linear, or GitLab. Version {browser.runtime.getManifest().version}.
        </div>
      ),
    },
  };
  const c = copy[id];
  if (!c) return null;
  return (
    <div style={{ maxWidth: 864 }}>
      <SectionHeading title={c.title} sub={c.sub} />
      {c.body}
    </div>
  );
}
