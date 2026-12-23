import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { browser } from "#imports";
import { projectId, type TicketType, type TrackerConfig, type TrackerKind } from "@speqify/core";
import {
  DRAFT_CLOUDS,
  DRAFT_SERVERS,
  VOICE_CLOUDS,
  VOICE_SERVERS,
  startingEndpoint,
  withLivingModel,
} from "@/ai/presets";
import { defaultTemplates, type TemplateMap } from "@/ai/prompt";
import { DEFAULT_PORT, type AgentClient } from "@/agent/constants";

const SETTINGS_KEY = "speqify-settings-v2";

/** Values this page wrote itself, so its own writes don't reload its settings (see the end). */
const ownWrites = new Set<string>();

const chromeStorage: StateStorage = {
  getItem: async (name) => {
    try {
      const result = await browser.storage.local.get(name);
      return (result[name] as string) ?? null;
    } catch {
      return null; // not running as an extension (e.g. static preview)
    }
  },
  setItem: async (name, value) => {
    try {
      ownWrites.add(value);
      await browser.storage.local.set({ [name]: value });
    } catch {
      /* ignore */
    }
  },
  removeItem: async (name) => {
    try {
      await browser.storage.local.remove(name);
    } catch {
      /* ignore */
    }
  },
};

/** Where speech becomes text: Whisper in this browser, a speech server on this computer, or a
 *  cloud API. */
export type VoiceSource = "browser" | "localServer" | "cloud";
/** Who writes the issue from the text and the page: a small model in this browser, a model
 *  server on this computer, a cloud API, or the user's own AI agent (Settings → Voice & AI). */
export type DraftWriter = "browser" | "localServer" | "cloud" | "agent";

/** One OpenAI-compatible API endpoint. `model` means the transcription model for
 *  the Voice config and the chat model for the AI/draft config. */
export interface RemoteEndpoint {
  preset: string;
  endpoint: string;
  apiKey: string;
  model: string;
}

export type LocalTier = "light" | "medium" | "large";

/** Which model writes in the browser. Chrome's Gemini Nano is quicker and better, but knows only
 *  a few languages: "auto" takes it for those and Qwen, once downloaded, for the rest. */
export type BrowserWriter = "auto" | "nano" | "qwen";

/** The link to the user's AI agent through the Speqify connector (src/agent). */
export interface AgentSettings {
  /** "" until "Your AI agent" is first chosen. */
  pairingCode: string;
  port: number;
  /** Which agent's setup instructions Settings shows. */
  client: AgentClient;
  /** Create each issue as soon as the agent sends it, without a review. */
  autoCreate: boolean;
  /** A connector has connected with the current code at least once. */
  paired: boolean;
}

export interface AiConfig {
  /** Voice — speech → text (transcription). */
  voiceSource: VoiceSource;
  voiceLocalServer: RemoteEndpoint;
  voiceCloud: RemoteEndpoint;
  /** AI — text → issue (drafting). */
  draftWriter: DraftWriter;
  browserWriter: BrowserWriter;
  draftLocalServer: RemoteEndpoint;
  draftCloud: RemoteEndpoint;
  agent: AgentSettings;
  /** Quality tier for whichever models run in the browser. Nothing downloads until opt-in. */
  localTier: LocalTier;
  /** True once the tier's Whisper (speech) model is downloaded. */
  speechDownloaded: boolean;
  /** True once the tier's Qwen (drafting) model is downloaded. Irrelevant when Nano drafts. */
  llmDownloaded: boolean;
  /** Write with the 8-bit build of the smallest Qwen model: much quicker without WebGPU, but a
   *  download of its own. */
  quickWriter: boolean;
  /** True once that build, a download of its own, is there. */
  quickDownloaded: boolean;
  /** Send pictures of the page (the screenshot, or moments of the recording) to the model server
   *  or cloud API that writes the issue. Off unless the user asks for it. */
  sendPictures: boolean;
  /** Behaviour */
  detectedLang: string;
  translateTo: string;
  autoLabels: boolean;
}

/** The endpoint transcription uses, or null when Whisper runs in the browser. */
export function voiceEndpoint(ai: AiConfig): RemoteEndpoint | null {
  return ai.voiceSource === "localServer"
    ? ai.voiceLocalServer
    : ai.voiceSource === "cloud"
      ? ai.voiceCloud
      : null;
}

/** The endpoint drafting uses, or null when the browser's model or the agent writes. */
export function draftEndpoint(ai: AiConfig): RemoteEndpoint | null {
  return ai.draftWriter === "localServer"
    ? ai.draftLocalServer
    : ai.draftWriter === "cloud"
      ? ai.draftCloud
      : null;
}

export interface CaptureDefaults {
  /** Still screenshot vs screen recording — the top-level capture type. */
  mode: "screenshot" | "recording";
  source: "area" | "element" | "tab" | "window";
  mic: boolean;
  cursor: boolean;
  repro: boolean;
  quality: "720" | "1080" | "1440";
  /** Blur personal data on the page while capturing (best-effort; see lib/mask.ts). */
  mask: boolean;
  /** Extra CSS selectors to blur while masking, one per line. */
  maskSelectors: string;
}

/** Per-type description skeletons the model fills from the spoken note. */
interface SettingsState {
  hydrated: boolean;
  onboarded: boolean;
  /** Single active destination tracker (design: one at a time). */
  tracker: TrackerConfig | null;
  ai: AiConfig;
  capture: CaptureDefaults;
  templates: TemplateMap;
  setOnboarded: (v: boolean) => void;
  setTracker: (t: TrackerConfig | null) => void;
  setAi: (patch: Partial<AiConfig>) => void;
  setCapture: (patch: Partial<CaptureDefaults>) => void;
  setTemplate: (type: TicketType, body: string) => void;
  resetTemplates: () => void;
}

export function defaultAiConfig(): AiConfig {
  return {
    voiceSource: "browser",
    voiceLocalServer: startingEndpoint(VOICE_SERVERS),
    voiceCloud: startingEndpoint(VOICE_CLOUDS),
    draftWriter: "browser",
    browserWriter: "auto",
    draftLocalServer: startingEndpoint(DRAFT_SERVERS),
    draftCloud: startingEndpoint(DRAFT_CLOUDS),
    agent: {
      pairingCode: "",
      port: DEFAULT_PORT,
      client: "claude-code",
      autoCreate: false,
      paired: false,
    },
    localTier: "light",
    speechDownloaded: false,
    llmDownloaded: false,
    quickWriter: false,
    quickDownloaded: false,
    sendPictures: false,
    detectedLang: "auto",
    translateTo: "en",
    autoLabels: true,
  };
}

const isLoopback = (url: string) => {
  try {
    return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
};

/** Bring any stored AI config to today's shape. Runs on every load, so it leaves the current
 *  shape alone apart from filling in fields added since. Older shapes:
 *  - v0.1: one `mode` + `remote` for both voice and drafting;
 *  - v0.2–0.5: `voiceMode`/`voiceRemote` and `draftMode`/`draftRemote`, "local" or "remote".
 *  A remote endpoint on this computer becomes the "server on this computer" option, any other
 *  the cloud one, so nobody's setup changes and the label says where data goes. */
function migrateAi(ai: Record<string, unknown> | undefined): AiConfig {
  const base = defaultAiConfig();
  if (!ai) return base;
  if (ai.voiceSource !== undefined && ai.draftWriter !== undefined) {
    const a = ai as Partial<AiConfig>;
    return {
      ...base,
      ...a,
      voiceLocalServer: { ...base.voiceLocalServer, ...(a.voiceLocalServer ?? {}) },
      voiceCloud: { ...base.voiceCloud, ...(a.voiceCloud ?? {}) },
      draftLocalServer: { ...base.draftLocalServer, ...(a.draftLocalServer ?? {}) },
      draftCloud: { ...base.draftCloud, ...(a.draftCloud ?? {}) },
      agent: { ...base.agent, ...(a.agent ?? {}) },
    };
  }

  // v0.1 → the v0.2 split shape.
  let split = ai;
  if (ai.voiceMode === undefined || ai.draftMode === undefined) {
    const oldRemote = (ai.remote ?? {}) as Record<string, string>;
    const draftMode = ai.mode === "remote" ? "remote" : "local";
    split = {
      ...ai,
      // Keep voice remote only if it had a transcription model; else local Whisper.
      voiceMode: draftMode === "remote" && (oldRemote.sttModel ?? "").trim() ? "remote" : "local",
      voiceRemote: {
        preset: "custom",
        endpoint: oldRemote.endpoint || base.voiceCloud.endpoint,
        apiKey: oldRemote.apiKey ?? "",
        model: oldRemote.sttModel || base.voiceCloud.model,
      },
      draftMode,
      draftRemote: {
        preset: oldRemote.preset || base.draftCloud.preset,
        endpoint: oldRemote.endpoint || base.draftCloud.endpoint,
        apiKey: oldRemote.apiKey ?? "",
        model: oldRemote.model || base.draftCloud.model,
      },
      localTier: ai.localTier === "medium" ? "medium" : "light",
      speechDownloaded: ai.localDownloaded === true,
      llmDownloaded: ai.localDownloaded === true,
    };
  }

  // The split shape → today's.
  const voiceRemote = (split.voiceRemote ?? {}) as Partial<RemoteEndpoint>;
  const draftRemote = (split.draftRemote ?? {}) as Partial<RemoteEndpoint>;
  const voiceHere = isLoopback(voiceRemote.endpoint ?? "");
  const draftHere = isLoopback(draftRemote.endpoint ?? "");
  const voiceSaved = { ...base.voiceCloud, ...voiceRemote };
  const draftSaved = { ...base.draftCloud, ...draftRemote };
  return {
    ...base,
    voiceSource: split.voiceMode === "remote" ? (voiceHere ? "localServer" : "cloud") : "browser",
    voiceLocalServer: voiceHere ? voiceSaved : base.voiceLocalServer,
    voiceCloud: voiceHere ? base.voiceCloud : voiceSaved,
    draftWriter: split.draftMode === "remote" ? (draftHere ? "localServer" : "cloud") : "browser",
    draftLocalServer: draftHere ? draftSaved : base.draftLocalServer,
    draftCloud: draftHere ? base.draftCloud : draftSaved,
    localTier:
      split.localTier === "medium" || split.localTier === "large" ? split.localTier : "light",
    speechDownloaded: split.speechDownloaded === true,
    llmDownloaded: split.llmDownloaded === true,
    detectedLang: typeof split.detectedLang === "string" ? split.detectedLang : base.detectedLang,
    translateTo: typeof split.translateTo === "string" ? split.translateTo : base.translateTo,
    autoLabels: split.autoLabels !== false,
  };
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      hydrated: false,
      onboarded: false,
      tracker: null,
      ai: defaultAiConfig(),
      capture: {
        mode: "recording",
        source: "area",
        mic: true,
        cursor: true,
        repro: true,
        quality: "1080",
        mask: false,
        maskSelectors: "",
      },
      templates: defaultTemplates(),
      setOnboarded: (onboarded) => set({ onboarded }),
      // "Create issues without asking me" was confirmed for one destination, so removing the
      // tracker or switching to another one (another repository included) turns it off (agent
      // mode spec 4.5). A renewed token keeps the destination and the setting.
      setTracker: (tracker) =>
        set((s) =>
          s.ai.agent.autoCreate && !sameDestination(s.tracker, tracker)
            ? { tracker, ai: { ...s.ai, agent: { ...s.ai.agent, autoCreate: false } } }
            : { tracker },
        ),
      setAi: (patch) => set((s) => ({ ai: { ...s.ai, ...patch } })),
      setCapture: (patch) => set((s) => ({ capture: { ...s.capture, ...patch } })),
      setTemplate: (type, body) => set((s) => ({ templates: { ...s.templates, [type]: body } })),
      resetTemplates: () => set({ templates: defaultTemplates() }),
    }),
    {
      name: SETTINGS_KEY,
      version: 2,
      storage: createJSONStorage(() => chromeStorage),
      partialize: ({ onboarded, tracker, ai, capture, templates }) => ({
        onboarded,
        tracker,
        ai,
        capture,
        templates,
      }),
      migrate: (persisted, version) => {
        const p = (persisted ?? {}) as Partial<SettingsState> & { ai?: Record<string, unknown> };
        // v0→v1: the on-device drafting model changed (Qwen2.5 → Qwen3), so a stored
        // "downloaded" flag no longer matches a cached model — clear it so Settings
        // prompts a fresh download instead of silently re-fetching at first draft.
        if (version < 1 && p.ai) p.ai.llmDownloaded = false;
        // v1→v2: cloud models that were shut down get their replacement, and Jira issues get the
        // type that matches the ticket instead of the old default for all of them.
        if (version < 2) {
          const ai = migrateAi(p.ai);
          ai.voiceCloud = withLivingModel(ai.voiceCloud);
          ai.draftCloud = withLivingModel(ai.draftCloud);
          p.ai = ai as AiConfig & Record<string, unknown>;
          if (p.tracker?.kind === "jira" && p.tracker.issueType === "Task")
            p.tracker = { ...p.tracker, issueType: "" };
        }
        return p as SettingsState;
      },
      // New keys (e.g. templates) added after a user first persisted v2 won't be in
      // their stored blob; merge defaults underneath so they're never undefined.
      // `ai` is run through migrateAi so an older single-mode blob is reshaped into
      // the split Voice/AI config rather than overwriting the new defaults wholesale.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<SettingsState> & { ai?: Record<string, unknown> };
        // Underlay capture defaults so a field added after a user first persisted
        // (e.g. `mode`) is never undefined.
        return {
          ...current,
          ...p,
          ai: migrateAi(p.ai),
          capture: { ...current.capture, ...(p.capture ?? {}) },
        };
      },
      onRehydrateStorage: () => () => useSettings.setState({ hydrated: true }),
    },
  ),
);

// Settings change in another page (the Settings tab while the panel is open): reload them, so
// the panel never creates an issue with an old tracker connection or AI setup.
try {
  browser.storage.onChanged.addListener((changes, area) => {
    const change = changes[SETTINGS_KEY];
    if (area !== "local" || !change) return;
    const value = change.newValue as string | undefined;
    if (value !== undefined && ownWrites.delete(value)) return;
    void useSettings.persist.rehydrate();
  });
} catch {
  /* not running as an extension */
}

/** Whether issues would still go to the same place: names shown to the user can repeat. */
function sameDestination(a: TrackerConfig | null, b: TrackerConfig | null): boolean {
  const place = (t: TrackerConfig | null) =>
    t && [
      t.kind,
      projectId(t),
      t.kind === "jira" ? t.site : t.kind === "gitlab" ? (t.baseUrl ?? "") : "",
    ];
  return JSON.stringify(place(a)) === JSON.stringify(place(b));
}

/** Friendly name + sub-label for a configured tracker, used in Review destination. */
export function trackerDisplay(
  tracker: TrackerConfig | null,
): { name: string; sub: string; kind: TrackerKind } | null {
  if (!tracker) return null;
  switch (tracker.kind) {
    case "github":
      return { name: "GitHub Issues", sub: `${tracker.owner}/${tracker.repo}`, kind: "github" };
    case "jira":
      return {
        name: "Jira",
        sub: [tracker.projectKey, tracker.issueType].filter(Boolean).join(" · "),
        kind: "jira",
      };
    case "linear":
      return { name: "Linear", sub: tracker.teamName ?? tracker.teamId, kind: "linear" };
    case "gitlab":
      return { name: "GitLab Issues", sub: tracker.projectId, kind: "gitlab" };
  }
}
