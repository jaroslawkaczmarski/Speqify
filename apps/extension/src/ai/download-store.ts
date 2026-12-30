import { create } from "zustand";
import { loadLocal, requestPersistentStorage, type LoadProgress } from "@/ai";
import { useSettings } from "@/store";
import { localModel, TIER_MODELS } from "./models";
import { downloadPack, packsHere } from "./speech-cache";
import { speechLanguage } from "./speech-packs";

/** Which local model a download is fetching. */
export type DownloadKind = "speech" | "llm";

/**
 * Tracks an in-flight local-model download independently of any component, so
 * switching Settings sections (which unmounts the download UI) doesn't lose the
 * progress or let a second download start. Not persisted — it's runtime-only.
 */
interface DownloadState {
  /** Which model is currently downloading (null when idle). */
  kind: DownloadKind | null;
  /** The speech pack, when it's one of those. */
  pack: string | null;
  active: boolean;
  progress: number;
  error: { kind: DownloadKind; text: string } | null;
  start: (kind: DownloadKind) => Promise<void>;
  clearError: () => void;
}

export const useLocalDownload = create<DownloadState>((set, get) => ({
  kind: null,
  pack: null,
  active: false,
  progress: 0,
  error: null,
  clearError: () => set({ error: null }),
  start: async (kind) => {
    if (get().active) return; // already downloading — ignore duplicate clicks
    const { ai } = useSettings.getState();
    const pack = kind === "speech" ? (speechLanguage(ai.voiceLang)?.pack ?? null) : null;
    set({ active: true, kind, pack, progress: 0, error: null });
    const progress = (percent: number) => set({ progress: Math.min(100, Math.round(percent)) });
    // Keep the downloaded model from being cleared with other site data; don't wait for the answer.
    void requestPersistentStorage();
    try {
      if (kind === "llm") await downloadWriter(progress);
      else if (pack) await downloadSpeech(pack, progress);
      set({ active: false, progress: 100, kind: null, pack: null });
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      set({ active: false, kind: null, pack: null, error: { kind, text } });
    }
  },
}));

async function downloadSpeech(pack: string, onProgress: (percent: number) => void) {
  await downloadPack(pack, (done) => onProgress(done * 100));
  const { setAi } = useSettings.getState();
  setAi({ speechPacks: await packsHere(), voiceBefore: "" });
}

async function downloadWriter(onProgress: (percent: number) => void) {
  const model = localModel(useSettings.getState().ai);
  await loadLocal(model, (p: LoadProgress) => {
    if (typeof p.progress === "number") onProgress(p.progress);
  });
  // Another size may have been picked meanwhile, whose model isn't there yet.
  const { ai, setAi } = useSettings.getState();
  if (model.quick) setAi({ quickDownloaded: true });
  else setAi({ llmDownloaded: ai.llmDownloaded || TIER_MODELS[ai.localTier] === model.llm });
}
