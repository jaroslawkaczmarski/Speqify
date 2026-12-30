// Settings → Voice & AI: step 1 (Voice: where speech becomes text) and step 2 (who writes the
// issue), each a set of option tiles with the chosen option's setup under them, then the
// microphone and the behaviour rows. The agent's setup lives in ./agent-setup.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icons } from "@speqify/ui";
import { isLocalEndpoint, isSafeEndpoint } from "@speqify/core";
import {
  useSettings,
  type AiConfig,
  type BrowserWriter,
  type DraftWriter,
  type RemoteEndpoint,
} from "@/store";
import { useLocalDownload, type DownloadKind } from "@/ai/download-store";
import { writerDownloaded, writesQuick } from "@/ai/models";
import { removePack } from "@/ai/speech-cache";
import { SPEECH_LANGUAGES, packFile, speechLanguage, type SpeechLanguage } from "@/ai/speech-packs";
import { webGpuSupport, type GpuSupport } from "@/ai/webgpu";
import { DRAFT_CLOUDS, DRAFT_SERVERS, OTHER, type Preset } from "@/ai/presets";
import { probeNano, type NanoStatus } from "@/ai/chrome-ai";
import { draftReady, transcribeReady } from "@/ai";
import { newPairingCode } from "@/agent/channel";
import { Toggle } from "@/panel/controls";
import { AgentExtras, AgentSetup } from "./agent-setup";
import { LOCAL_TIERS, tierInfo, writerInfo } from "./tiers";
import {
  Disclosure,
  HINT_STYLE,
  Label,
  OptionTiles,
  PresetButtons,
  Row,
  RowsCard,
  SectionHeading,
  StatusBox,
  StepPill,
  SubHeading,
  VOICE_CARD_ID,
  WarnIcon,
  type TileOption,
} from "./ui";

type SetAi = (p: Partial<AiConfig>) => void;
export type SettingsTarget = "integrations" | "privacy";

// ── Setup notes ──────────────────────────────────────────────
// Shown under the presets while that one is selected. Each server's address, model id and note
// was checked against that project's documentation.

/** The endpoint without a trailing slash, as Speqify calls it. */
function baseOf(r: RemoteEndpoint): string {
  return r.endpoint.trim().replace(/\/$/, "");
}

const NOTES: Record<string, (r: RemoteEndpoint) => ReactNode> = {
  ollama: () => (
    <>
      Ollama turns browser extensions away unless it is started with{" "}
      <code>OLLAMA_ORIGINS=chrome-extension://*,moz-extension://*</code>. Use a model you have
      pulled (<code>ollama list</code>).
    </>
  ),
};

// ── The section ──────────────────────────────────────────────
export function VoiceSection({
  focusTarget,
  onNavigate,
}: {
  focusTarget?: string | null;
  onNavigate: (target: SettingsTarget) => void;
}) {
  const { ai, setAi } = useSettings();
  const id = useId();
  const agent = ai.draftWriter === "agent";
  return (
    <div style={{ maxWidth: 864 }}>
      <SectionHeading
        title="Voice & AI"
        sub="A capture becomes an issue in two steps. First Speqify turns your voice into text. Then something writes the issue from that text and the page details. Choose each step below."
      />

      <VoiceCard ai={ai} setAi={setAi} />
      <WriterCard ai={ai} setAi={setAi} highlightAgent={focusTarget === "agent"} />
      {agent && <AgentExtras onNavigate={onNavigate} />}

      {ai.draftWriter === "browser" && (
        <div style={{ marginTop: 17 }}>
          <GpuStatus />
        </div>
      )}

      <SubHeading>Microphone</SubHeading>
      <MicAccess highlight={focusTarget === "mic"} />

      <SubHeading>Behaviour</SubHeading>
      <RowsCard>
        <Row
          htmlFor={`${id}-translate`}
          title="Translate transcript to"
          desc={`The final issue body is rewritten in this language, regardless of what you spoke.${agent ? " Your agent gets this as an instruction." : ""}`}
        >
          <select
            id={`${id}-translate`}
            aria-describedby={`${id}-translate-desc`}
            className="sp-input"
            style={{ width: 192, height: 38, padding: "0 12px" }}
            value={ai.translateTo}
            onChange={(e) => setAi({ translateTo: e.target.value })}
          >
            <option value="off">Don't translate</option>
            <option value="en">English</option>
            <option value="pl">Polish</option>
            <option value="de">German</option>
          </select>
        </Row>
        <Row
          htmlFor={`${id}-labels`}
          title="Auto-suggest labels & type"
          desc="The writer picks the type and labels your tracker already has. Always editable before you create the issue."
          border
        >
          <Toggle
            id={`${id}-labels`}
            label="Auto-suggest labels & type"
            describedBy={`${id}-labels-desc`}
            on={ai.autoLabels}
            onChange={(autoLabels) => setAi({ autoLabels })}
          />
        </Row>
      </RowsCard>
    </div>
  );
}

// ── Cards ────────────────────────────────────────────────────
function ModelCard({
  id,
  icon,
  title,
  flow,
  step,
  children,
}: {
  id?: string;
  icon: ReactNode;
  title: string;
  flow: string;
  step: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={id ? `${id}-title` : undefined}
      style={{
        background: "var(--sp-surface)",
        border: "1px solid var(--sp-border)",
        borderRadius: 12,
        overflow: "hidden",
        marginTop: 17,
        scrollMarginTop: 80,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          padding: "14px 19px",
          borderBottom: "1px solid var(--sp-border)",
        }}
      >
        <div
          style={{
            width: 34,
            height: 34,
            borderRadius: 9,
            background: "var(--sp-indigo-50)",
            color: "var(--sp-indigo-600)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          {icon}
        </div>
        <div>
          <h2
            id={id ? `${id}-title` : undefined}
            tabIndex={-1}
            style={{ margin: 0, fontSize: 16, fontWeight: 650, outline: "none" }}
          >
            {title}
          </h2>
          <div style={{ fontSize: 13, color: "var(--sp-text-3)" }}>{flow}</div>
        </div>
        <StepPill>{step}</StepPill>
      </div>
      <div style={{ padding: "14px 19px 19px" }}>{children}</div>
    </section>
  );
}

function VoiceCard({ ai, setAi }: { ai: AiConfig; setAi: SetAi }) {
  const id = useId();
  const lang = speechLanguage(ai.voiceLang);
  return (
    <ModelCard
      id={VOICE_CARD_ID}
      icon={<Icons.Wave size={17} />}
      title="Voice"
      flow="speech → text · transcribes your recording"
      step="Step 1"
    >
      <p style={{ fontSize: 14, color: "var(--sp-text-3)", margin: "0 0 14px", lineHeight: 1.5 }}>
        Your voice becomes text inside this browser. No recording is sent anywhere for that, and
        nothing downloads until you click below.
      </p>
      {!transcribeReady(ai) && ai.voiceBefore && (
        <StatusBox
          tone="warn"
          icon={<Icons.Alert size={19} />}
          title="Voice needs a new model"
          text={
            ai.voiceBefore === "remote"
              ? "Speqify no longer sends your voice to a server or an API; the address and key you saved for that are deleted. Choose the language you speak and download its model."
              : "Speqify moved to a better and quicker speech model, and removed the old one. Choose the language you speak and download its model."
          }
          style={{ marginBottom: 14 }}
        />
      )}
      <Label htmlFor={`${id}-lang`}>Language you speak</Label>
      <select
        id={`${id}-lang`}
        aria-describedby={`${id}-lang-hint`}
        className="sp-input"
        style={{ width: "100%", maxWidth: 340, height: 38, padding: "0 12px" }}
        value={lang?.code ?? ""}
        onChange={(e) => setAi({ voiceLang: e.target.value })}
      >
        {!lang && (
          <option value="" disabled>
            Choose a language
          </option>
        )}
        {SPEECH_LANGUAGES.map((l) => (
          <option key={l.code} value={l.code}>
            {l.name}
          </option>
        ))}
      </select>
      <div id={`${id}-lang-hint`} style={HINT_STYLE}>
        Notes are understood only in the language chosen here. One that isn’t in the list isn’t
        supported yet: type your notes instead.
      </div>
      {lang && <SpeechModel ai={ai} setAi={setAi} lang={lang} />}
    </ModelCard>
  );
}

const listOf = new Intl.ListFormat("en", { type: "conjunction" });

/** The model for the chosen language, and the others that were downloaded. */
function SpeechModel({ ai, setAi, lang }: { ai: AiConfig; setAi: SetAi; lang: SpeechLanguage }) {
  const { active, kind, pack: loading } = useLocalDownload();
  const spokenBy = (pack: string) =>
    listOf.format(SPEECH_LANGUAGES.filter((l) => l.pack === pack).map((l) => l.name));
  const remove = async (pack: string) => {
    await removePack(pack);
    setAi({ speechPacks: ai.speechPacks.filter((p) => p !== pack) });
  };
  const others = ai.speechPacks.filter((p) => p !== lang.pack);
  const alone = spokenBy(lang.pack) === lang.name;
  return (
    <>
      <ModelStatus
        kind="speech"
        name={`${lang.name} speech model`}
        downloaded={ai.speechPacks.includes(lang.pack)}
        downloading={active && kind === "speech" && loading === lang.pack}
        about={`${sizeOf(lang.pack)} on this computer${
          alone
            ? ""
            : ` · also knows ${listOf.format(
                SPEECH_LANGUAGES.filter((l) => l.pack === lang.pack && l !== lang).map(
                  (l) => l.name,
                ),
              )}`
        }`}
        offer={`${sizeOf(lang.pack)} download from Hugging Face`}
        onRemove={() => void remove(lang.pack)}
      />
      {others.length > 0 && (
        <ul style={{ listStyle: "none", margin: "10px 0 0", padding: 0 }}>
          {others.map((pack) => (
            <li
              key={pack}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                fontSize: 13,
                padding: "3px 0",
              }}
            >
              <span style={{ color: "var(--sp-text-3)", lineHeight: 1.45 }}>
                Also on this computer: {spokenBy(pack)} ({sizeOf(pack)})
              </span>
              <button
                type="button"
                className="sp-btn sp-btn-ghost sp-btn-sm"
                aria-label={`Remove the model for ${spokenBy(pack)}`}
                style={{ marginLeft: "auto" }}
                onClick={() => void remove(pack)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const sizeOf = (pack: string) => `${Math.round(packFile(pack).bytes / 1e6)} MB`;

function WriterCard({
  ai,
  setAi,
  highlightAgent,
}: {
  ai: AiConfig;
  setAi: SetAi;
  highlightAgent: boolean;
}) {
  const id = useId();
  const [nano, setNano] = useState<NanoStatus | null>(null);
  useEffect(() => {
    void probeNano().then(setNano);
  }, []);

  const select = (draftWriter: DraftWriter) => {
    // The first time the agent is chosen, it gets a pairing code (spec 4.4).
    if (draftWriter === "agent" && !ai.agent.pairingCode) {
      setAi({
        draftWriter,
        agent: { ...ai.agent, pairingCode: newPairingCode(), paired: false },
      });
    } else {
      setAi({ draftWriter });
    }
  };

  const ready = (draftWriter: DraftWriter) => draftReady({ ...ai, draftWriter });
  const options: TileOption<DraftWriter>[] = [
    {
      id: "browser",
      icon: <Icons.Lock size={16} />,
      title: "In your browser",
      example: "A small model that runs inside this browser.",
      facts: [
        ["Privacy", "The issue is written on this computer."],
        ["Quality", "Basic. Can miss the issue type or the translation."],
        ["Speed", "Seconds to a minute, depending on your computer."],
        ["Cost", "Free."],
        ["Setup", "One download, or none with Chrome’s built-in model."],
      ],
      ready: ready("browser"),
    },
    {
      id: "localServer",
      icon: <Icons.Layers size={16} />,
      title: "A model server on this computer",
      example: "Ollama, LM Studio or another server you run yourself.",
      facts: [
        ["Privacy", "The issue is written on this computer."],
        ["Quality", "As good as the model you load."],
        ["Speed", "Depends on the model and your computer."],
        ["Cost", "Free."],
        ["Setup", "Install a server, then paste its address."],
      ],
      // Its default address counts as set up, but nothing says a server runs there.
      ready: null,
    },
    {
      id: "cloud",
      icon: <Icons.Globe size={16} />,
      title: "A cloud AI API",
      example: "OpenAI, OpenRouter or a compatible API, with your own key.",
      facts: [
        ["Privacy", "Your note and page details go to that provider."],
        ["Quality", "High."],
        ["Speed", "A few seconds."],
        ["Cost", "You pay the provider per use."],
        ["Setup", "Paste an API key."],
      ],
      ready: ready("cloud"),
    },
    {
      id: "agent",
      icon: <Icons.Terminal size={16} />,
      title: "Your AI agent",
      example: "Claude Code, Codex, Claude Desktop or another MCP client.",
      facts: [
        ["Privacy", "Your note, screenshot and frames go to your agent’s AI provider."],
        ["Quality", "Highest. Follows your templates closely."],
        ["Speed", "Not instant. Written in batches, when you ask your agent."],
        ["Cost", "Runs on your agent’s own account and plan."],
        ["Setup", "One command. The Speqify panel stays open."],
      ],
      // A connector has paired with the current code at least once.
      ready: ai.agent.paired,
    },
  ];

  return (
    <ModelCard
      icon={<Icons.Sparkles size={17} />}
      title="Who writes the issue?"
      flow="text → issue · writes the title, description, type & labels"
      step="Step 2"
    >
      <OptionTiles
        label="Who writes the issue?"
        options={options}
        selected={ai.draftWriter}
        onSelect={select}
        minWidth={340}
      />
      <div style={{ marginTop: 17 }}>
        {ai.draftWriter === "browser" ? (
          <BrowserWriterSetup ai={ai} setAi={setAi} nano={nano} />
        ) : ai.draftWriter === "localServer" ? (
          <RemoteForm
            remote={ai.draftLocalServer}
            onRemote={(p) => setAi({ draftLocalServer: { ...ai.draftLocalServer, ...p } })}
            presets={DRAFT_SERVERS}
            presetsLabel="Server"
            addressLabel="Server address"
            addressHint="http://localhost:11434/v1"
            modelHint="llama3.1"
            onThisComputer={{ sent: "Your note and page details are" }}
            note={
              <>
                Calls <code>{baseOf(ai.draftLocalServer) || "{endpoint}"}/chat/completions</code>.
              </>
            }
          />
        ) : ai.draftWriter === "cloud" ? (
          <RemoteForm
            remote={ai.draftCloud}
            onRemote={(p) => setAi({ draftCloud: { ...ai.draftCloud, ...p } })}
            presets={DRAFT_CLOUDS}
            presetsLabel="Provider"
            addressLabel="Endpoint URL"
            addressHint="https://api.example.com/v1"
            modelHint="provider/model-name"
            note={
              <>
                Calls <code>{baseOf(ai.draftCloud) || "{endpoint}"}/chat/completions</code>. Works
                with OpenAI, OpenRouter (Claude, Gemini, …) or any OpenAI-compatible API.
              </>
            }
          />
        ) : (
          <AgentSetup highlight={highlightAgent} />
        )}
        {(ai.draftWriter === "localServer" || ai.draftWriter === "cloud") && (
          <div style={{ marginTop: 14 }}>
            <RowsCard>
              <Row
                htmlFor={`${id}-pictures`}
                title="Let the model see the page"
                desc="Sends the screenshot, or up to four moments of the recording, along with your note. Drafts get more precise, but anything visible on the page goes to the address above. Needs a model that takes images."
              >
                <Toggle
                  id={`${id}-pictures`}
                  label="Let the model see the page"
                  describedBy={`${id}-pictures-desc`}
                  on={ai.sendPictures}
                  onChange={(sendPictures) => setAi({ sendPictures })}
                />
              </Row>
            </RowsCard>
          </div>
        )}
      </div>
    </ModelCard>
  );
}

const BROWSER_WRITERS: { id: BrowserWriter; name: string }[] = [
  { id: "auto", name: "Automatic" },
  { id: "nano", name: "Gemini Nano" },
  { id: "qwen", name: "Qwen" },
];

/** "In your browser" as the writer: Chrome's Gemini Nano where there is one, and the Qwen
 *  download for the languages it doesn't know, or everywhere else. */
function BrowserWriterSetup({
  ai,
  setAi,
  nano,
}: {
  ai: AiConfig;
  setAi: SetAi;
  nano: NanoStatus | null;
}) {
  const id = useId();
  const hasNano = nano === "available";
  const qwen = (
    <>
      <LocalQuality ai={ai} setAi={setAi} />
      <QuickWriter ai={ai} setAi={setAi} />
      <WriterModel ai={ai} setAi={setAi} />
    </>
  );
  if (!hasNano) {
    return (
      <>
        <NanoBanner status={nano} />
        <div style={{ fontSize: 14, color: "var(--sp-text-3)", marginBottom: 14, lineHeight: 1.5 }}>
          Qwen writes the issue inside this browser. Nothing downloads until you click below.
        </div>
        {qwen}
      </>
    );
  }
  return (
    <>
      <Label id={`${id}-model`}>Model</Label>
      <PresetButtons
        labelledBy={`${id}-model`}
        options={BROWSER_WRITERS}
        selected={ai.browserWriter}
        onSelect={(browserWriter) => setAi({ browserWriter: browserWriter as BrowserWriter })}
        style={{ marginBottom: 14 }}
      />
      <StatusBox
        tone="ok"
        icon={<Icons.Check size={19} stroke={2.4} />}
        title="Chrome Gemini Nano is ready"
        text={
          ai.browserWriter === "qwen"
            ? "You chose Qwen, so Gemini Nano isn’t used."
            : "Issues are written by Chrome’s built-in model on this computer. It knows English, Japanese, Spanish, German and French."
        }
      />
      {ai.browserWriter !== "nano" && (
        <>
          <div
            style={{ fontSize: 14, color: "var(--sp-text-3)", margin: "14px 0", lineHeight: 1.5 }}
          >
            {ai.browserWriter === "auto"
              ? "For notes or issues in any other language, such as Polish, download Qwen too: Automatic uses it for those. Without it, Gemini Nano does what it can."
              : "Qwen writes the issue inside this browser. Nothing downloads until you click below."}
          </div>
          {qwen}
        </>
      )}
    </>
  );
}

// ── Server and API forms ─────────────────────────────────────
/** The host an address points at when it is not this computer, else null. */
function hostElsewhere(endpoint: string): string | null {
  try {
    const u = new URL(endpoint.trim());
    return isLocalEndpoint(u.href) ? null : u.host;
  } catch {
    return null;
  }
}

function RemoteForm({
  remote,
  onRemote,
  presets,
  presetsLabel,
  addressLabel,
  addressHint,
  modelHint,
  onThisComputer,
  note,
}: {
  remote: RemoteEndpoint;
  onRemote: (p: Partial<RemoteEndpoint>) => void;
  presets: Preset[];
  presetsLabel: string;
  addressLabel: string;
  addressHint: string;
  modelHint: string;
  /** A server on this computer: its key is optional and sits behind a disclosure, and an
   *  address elsewhere gets a warning saying what goes there ("Your note … is"). */
  onThisComputer?: { sent: string };
  note: ReactNode;
}) {
  const id = useId();
  // A preset id this option doesn't offer (moved over from older settings) shows as Other.
  const current = presets.find((p) => p.id === remote.preset) ?? OTHER;
  const elsewhere = onThisComputer ? hostElsewhere(remote.endpoint) : null;
  const choose = (pid: string) => {
    const p = presets.find((x) => x.id === pid) ?? OTHER;
    // Other keeps what is typed; a named preset sets its own address and model, even an empty
    // model (LM Studio's is whatever the user loaded).
    onRemote(
      p.id === OTHER.id ? { preset: p.id } : { preset: p.id, endpoint: p.url, model: p.model },
    );
  };

  const keyField = (
    <div>
      <Label htmlFor={`${id}-key`}>API key</Label>
      <input
        id={`${id}-key`}
        aria-describedby={`${id}-key-hint`}
        className="sp-input"
        value={remote.apiKey}
        type="password"
        placeholder="sk-…"
        autoComplete="off"
        style={{ fontFamily: "var(--sp-mono)", fontSize: 14 }}
        onChange={(e) => onRemote({ apiKey: e.target.value })}
      />
      <div id={`${id}-key-hint`} style={HINT_STYLE}>
        Stored only in your browser. Sent only to this endpoint.
      </div>
    </div>
  );

  return (
    <div>
      <Label id={`${id}-presets`}>{presetsLabel}</Label>
      <PresetButtons
        labelledBy={`${id}-presets`}
        options={presets}
        selected={current.id}
        onSelect={choose}
        style={{ marginBottom: 17 }}
      />
      {NOTES[current.id] && (
        <div style={{ ...HINT_STYLE, margin: "-7px 0 17px" }}>{NOTES[current.id]!(remote)}</div>
      )}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))",
          gap: 14,
        }}
      >
        <div>
          <Label htmlFor={`${id}-endpoint`}>{addressLabel}</Label>
          <input
            id={`${id}-endpoint`}
            aria-describedby={onThisComputer ? `${id}-where` : undefined}
            className="sp-input"
            value={remote.endpoint}
            placeholder={addressHint}
            spellCheck={false}
            style={{ fontFamily: "var(--sp-mono)", fontSize: 14 }}
            onChange={(e) => onRemote({ endpoint: e.target.value })}
          />
          {onThisComputer && (
            <div
              id={`${id}-where`}
              role="status"
              // Always rendered, so the warning is announced when it appears.
              style={{
                display: "flex",
                gap: 7,
                alignItems: "flex-start",
                fontSize: 13,
                lineHeight: 1.45,
                color: "#7c2d12",
                marginTop: elsewhere ? 7 : 0,
              }}
            >
              {elsewhere && (
                <>
                  <WarnIcon size={14} style={{ color: "var(--sp-warn)", marginTop: 2 }} />
                  <span>
                    This address is not on this computer. {onThisComputer.sent} sent to {elsewhere}.
                    {!isSafeEndpoint(remote.endpoint.trim()) &&
                      " Speqify only sends to another computer over https."}
                  </span>
                </>
              )}
            </div>
          )}
        </div>
        <div>
          <Label htmlFor={`${id}-model`}>Model</Label>
          <input
            id={`${id}-model`}
            className="sp-input"
            value={remote.model}
            placeholder={modelHint}
            spellCheck={false}
            style={{ fontFamily: "var(--sp-mono)", fontSize: 14 }}
            onChange={(e) => onRemote({ model: e.target.value })}
          />
        </div>
        {!onThisComputer && <div style={{ gridColumn: "1 / -1" }}>{keyField}</div>}
      </div>
      {onThisComputer && (
        <Disclosure
          summary="My server needs an API key"
          open={Boolean(remote.apiKey)}
          style={{ marginTop: 14 }}
        >
          {keyField}
        </Disclosure>
      )}
      <div style={{ ...HINT_STYLE, marginTop: 12 }}>{note}</div>
    </div>
  );
}

// ── Models in the browser ────────────────────────────────────
function LocalQuality({ ai, setAi }: { ai: AiConfig; setAi: SetAi }) {
  const id = useId();
  return (
    <div style={{ marginBottom: 14 }}>
      <Label id={`${id}-label`}>Model size</Label>
      <div
        role="group"
        aria-labelledby={`${id}-label`}
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))",
          gap: 10,
        }}
      >
        {LOCAL_TIERS.map((t) => {
          const sel = ai.localTier === t.id;
          return (
            <button
              key={t.id}
              type="button"
              aria-pressed={sel}
              // Each size is a download of its own.
              onClick={() => setAi({ localTier: t.id, llmDownloaded: sel && ai.llmDownloaded })}
              style={{
                textAlign: "left",
                cursor: "pointer",
                padding: 14,
                borderRadius: 10,
                font: "inherit",
                color: "inherit",
                background: sel ? "var(--sp-indigo-50)" : "var(--sp-surface)",
                border: "1px solid",
                borderColor: sel ? "var(--sp-indigo-300)" : "var(--sp-border)",
              }}
            >
              <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
                <span style={{ fontSize: 15, fontWeight: 650 }}>{t.name}</span>
                {sel && (
                  <span className="sp-chip sp-chip-indigo" style={{ height: 20, fontSize: 11 }}>
                    Selected
                  </span>
                )}
              </span>
              <span
                style={{
                  display: "block",
                  fontSize: 13,
                  color: "var(--sp-text-3)",
                  marginTop: 4,
                  lineHeight: 1.4,
                }}
              >
                {t.desc} · {t.qwen}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The 8-bit build of the drafting model. It's for computers where models run on the processor;
 *  with WebGPU the usual build is quicker, so there it only shows for whoever turned it on. */
function QuickWriter({ ai, setAi }: { ai: AiConfig; setAi: SetAi }) {
  const id = useId();
  const gpu = useWebGpu();
  if (ai.localTier !== "light" || (gpu !== "none" && !ai.quickWriter)) return null;
  return (
    <RowsCard>
      <Row
        htmlFor={id}
        title="Quicker drafts"
        desc={
          gpu !== null && gpu !== "none"
            ? "Writes with an 8-bit build of the model on the processor. This browser has WebGPU, where the usual build is quicker: turn this off."
            : "Writes with an 8-bit build of the model, a separate download. Drafts take about a third of the time and can come out a little different."
        }
      >
        <Toggle
          id={id}
          label="Quicker drafts"
          describedBy={`${id}-desc`}
          on={ai.quickWriter}
          onChange={(quickWriter) => setAi({ quickWriter })}
        />
      </Row>
    </RowsCard>
  );
}

/** The drafting model that runs in the browser. */
function WriterModel({ ai, setAi }: { ai: AiConfig; setAi: SetAi }) {
  const { active, kind } = useLocalDownload();
  const gpu = useWebGpu();
  const { name, size } = writerInfo(ai, gpu);
  return (
    <ModelStatus
      kind="llm"
      name={name}
      downloaded={writerDownloaded(ai)}
      downloading={active && kind === "llm"}
      about={`${size} on-device · drafting model`}
      offer={`${size} download · ${tierInfo(ai.localTier).memory}`}
      onRemove={() =>
        setAi(writesQuick(ai) ? { quickDownloaded: false } : { llmDownloaded: false })
      }
    />
  );
}

/** Whether a model is on this computer, with its download or a way to remove it. */
function ModelStatus({
  kind,
  name,
  downloaded,
  downloading,
  about,
  offer,
  onRemove,
}: {
  kind: DownloadKind;
  name: string;
  downloaded: boolean;
  downloading: boolean;
  /** Shown once it's here, and before that. */
  about: string;
  offer: string;
  onRemove: () => void;
}) {
  // Download state lives in a standalone store so it survives switching sections.
  const { active, progress, error, start, clearError } = useLocalDownload();

  // Warn before the tab is closed mid-download (closing would abort it).
  useEffect(() => {
    if (!downloading) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [downloading]);

  return (
    <div style={{ marginTop: 14 }}>
      <StatusBox
        tone={downloaded ? "ok" : "neutral"}
        icon={downloaded ? <Icons.Check size={19} stroke={2.4} /> : <Icons.Layers size={19} />}
        title={
          downloading
            ? `Downloading ${name}… ${progress}%`
            : `${name} ${downloaded ? "installed" : "not downloaded"}`
        }
        text={downloaded ? about : offer}
        action={
          downloaded ? (
            <button type="button" className="sp-btn sp-btn-ghost sp-btn-sm" onClick={onRemove}>
              Remove
            </button>
          ) : (
            <button
              type="button"
              className="sp-btn sp-btn-secondary sp-btn-sm"
              disabled={active}
              onClick={() => {
                clearError();
                void start(kind);
              }}
            >
              <Icons.Arrow size={13} style={{ transform: "rotate(90deg)" }} />{" "}
              {downloading ? "Downloading…" : `Download ${name}`}
            </button>
          )
        }
      />
      {downloading && (
        <>
          <div
            style={{
              height: 5,
              background: "var(--sp-surface-3)",
              borderRadius: 1199,
              marginTop: 10,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${progress}%`,
                height: "100%",
                background: "var(--sp-indigo-600)",
                transition: "width .2s",
              }}
            />
          </div>
          <div style={{ fontSize: 13, color: "var(--sp-text-3)", marginTop: 7 }}>
            Downloading in the background — you can switch sections, but keep this tab open until it
            finishes.
          </div>
        </>
      )}
      {error?.kind === kind && (
        <div role="alert" style={{ fontSize: 13, color: "var(--sp-danger)", marginTop: 10 }}>
          {error.text}
        </div>
      )}
    </div>
  );
}

function NanoBanner({ status }: { status: NanoStatus | null }) {
  if (status !== "downloadable" && status !== "downloading") return null;
  return (
    <div
      style={{
        marginBottom: 14,
        padding: "10px 12px",
        borderRadius: 10,
        background: "var(--sp-indigo-50)",
        border: "1px solid var(--sp-indigo-100)",
        color: "var(--sp-indigo-700)",
        fontSize: 14,
        lineHeight: 1.5,
      }}
    >
      <b>Chrome Gemini Nano can be enabled</b> on this computer — Chrome fetches it on first use,
      then writing an issue won't need the download below.
    </div>
  );
}

function browserKind(): "chrome" | "edge" | "firefox" | "safari" | "other" {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return "edge";
  if (/Firefox\//.test(ua)) return "firefox";
  if (/Chrome\//.test(ua)) return "chrome";
  if (/Safari\//.test(ua)) return "safari";
  return "other";
}

const GPU_TIPS: Record<ReturnType<typeof browserKind>, ReactNode> = {
  chrome: (
    <>
      Open <code>chrome://flags/#enable-unsafe-webgpu</code> → Enabled (on Linux also{" "}
      <code>#enable-vulkan</code>), then restart Chrome. Verify at <code>chrome://gpu</code> — it
      should say “WebGPU: Hardware accelerated”. Needs Chrome 113+.
    </>
  ),
  edge: (
    <>
      Open <code>edge://flags/#enable-unsafe-webgpu</code> → Enabled, then restart Edge. Verify at{" "}
      <code>edge://gpu</code>.
    </>
  ),
  firefox: (
    <>
      WebGPU ships in Firefox 141+ on Windows. Elsewhere set <code>dom.webgpu.enabled = true</code>{" "}
      in <code>about:config</code> (Nightly recommended).
    </>
  ),
  safari: (
    <>Safari 18+ / Technology Preview: Settings → Advanced → Feature Flags → enable WebGPU.</>
  ),
  other: (
    <>Use a Chromium-based browser (Chrome/Edge 113+) for WebGPU, or pick a server or API above.</>
  ),
};

/** What WebGPU offers here, or null while asking. */
function useWebGpu(): GpuSupport | null {
  const [gpu, setGpu] = useState<GpuSupport | null>(null);
  useEffect(() => void webGpuSupport().then(setGpu), []);
  return gpu;
}

function GpuStatus() {
  const gpu = useWebGpu();
  if (gpu === null) return null;
  if (gpu !== "none") {
    return (
      <div
        style={{
          marginBottom: 14,
          padding: "10px 12px",
          borderRadius: 10,
          background: "var(--sp-success-bg)",
          border: "1px solid #BBF7D0",
          color: "var(--sp-success)",
          fontSize: 14,
          display: "flex",
          alignItems: "center",
          gap: 7,
        }}
      >
        <Icons.Check size={14} stroke={2.4} />{" "}
        <span>
          <b>GPU acceleration active</b> (WebGPU) — the model in your browser runs fast.
        </span>
      </div>
    );
  }
  return (
    <div
      style={{
        marginBottom: 14,
        padding: "10px 12px",
        borderRadius: 10,
        background: "var(--sp-warn-bg)",
        border: "1px solid #FDE68A",
        color: "#7c2d12",
        fontSize: 14,
        lineHeight: 1.5,
      }}
    >
      <b>No GPU acceleration (WebGPU off)</b> — the model in your browser runs on the CPU and can be
      slow. Fastest fix: pick a server or API above. To enable WebGPU: {GPU_TIPS[browserKind()]}
    </div>
  );
}

function MicAccess({ highlight }: { highlight?: boolean }) {
  const [state, setState] = useState<string>("unknown");
  const [err, setErr] = useState<string | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [pulse, setPulse] = useState(false);

  useEffect(() => {
    const perms = (
      navigator as Navigator & {
        permissions?: { query?: (d: { name: PermissionName }) => Promise<PermissionStatus> };
      }
    ).permissions;
    perms
      ?.query?.({ name: "microphone" as PermissionName })
      .then((p) => {
        setState(p.state);
        p.onchange = () => setState(p.state);
      })
      .catch(() => setState("unknown"));
  }, []);

  // Deep-linked from onboarding (#voice:mic): scroll the card into view and pulse a
  // ring around the Allow button so the user sees exactly what to click. The button
  // also stays tinted (primary colour) the whole time the deep-link is active.
  useEffect(() => {
    if (!highlight) return;
    cardRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    setPulse(true);
    const id = setTimeout(() => setPulse(false), 8600);
    return () => clearTimeout(id);
  }, [highlight]);

  const allow = async () => {
    setErr(null);
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
      setState("granted");
    } catch (e) {
      setState("denied");
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const granted = state === "granted";
  const blocked = state === "denied";
  return (
    <div
      ref={cardRef}
      style={{
        background: "var(--sp-surface)",
        border: "1px solid var(--sp-border)",
        borderRadius: 12,
        padding: "14px 19px",
        scrollMarginTop: 80,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <div
          style={{
            width: 41,
            height: 41,
            borderRadius: 10,
            background: granted ? "var(--sp-success-bg)" : "var(--sp-surface-2)",
            color: granted ? "var(--sp-success)" : "var(--sp-text-3)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <Icons.Mic size={19} />
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 16, fontWeight: 600 }}>Microphone access</div>
          <div style={{ fontSize: 14, color: "var(--sp-text-3)", marginTop: 2, lineHeight: 1.45 }}>
            {granted
              ? "Allowed — your voice note will be transcribed."
              : "Needed to record a voice note. Chrome won't prompt from the side panel, so grant it here once."}
          </div>
        </div>
        {granted ? (
          <span className="sp-chip sp-chip-success" style={{ flexShrink: 0 }}>
            <Icons.Check size={12} stroke={2.4} /> Allowed
          </span>
        ) : (
          <button
            type="button"
            className={`sp-btn sp-btn-sm ${highlight ? "sp-btn-primary" : "sp-btn-secondary"}${pulse ? " sp-attn" : ""}`}
            onClick={allow}
            style={{ flexShrink: 0 }}
          >
            <Icons.Mic size={14} /> Allow microphone
          </button>
        )}
      </div>
      {blocked && (
        <div style={{ fontSize: 13, color: "var(--sp-danger)", marginTop: 10, lineHeight: 1.45 }}>
          Blocked. Click the camera/lock icon in the address bar of this Settings tab → allow
          Microphone, then retry.
          {err ? ` (${err})` : ""}
        </div>
      )}
    </div>
  );
}
