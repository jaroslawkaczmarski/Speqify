import { create } from "zustand";
import { loadLocal, requestPersistentStorage, type LoadProgress } from "@/ai";
import { useSettings } from "@/store";
import { localModels, TIER_MODELS } from "./models";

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
  active: boolean;
  progress: number;
  error: string | null;
  start: (kind: DownloadKind) => Promise<void>;
  clearError: () => void;
}

export const useLocalDownload = create<DownloadState>((set, get) => ({
  kind: null,
  active: false,
  progress: 0,
  error: null,
  clearError: () => set({ error: null }),
  start: async (kind) => {
    if (get().active) return; // already downloading — ignore duplicate clicks
    set({ active: true, kind, progress: 0, error: null });
    const models = localModels(useSettings.getState().ai);
    // Keep the downloaded model from being cleared with other site data; don't wait for the answer.
    void requestPersistentStorage();
    try {
      await loadLocal(
        models,
        (p: LoadProgress) => {
          if (typeof p.progress === "number") set({ progress: Math.min(100, Math.round(p.progress)) });
        },
        kind === "speech" ? { needAsr: true, needLlm: false } : { needAsr: false, needLlm: true },
      );
      // Another size may have been picked meanwhile, whose model isn't there yet.
      const { ai, setAi } = useSettings.getState();
      const wanted = TIER_MODELS[ai.localTier];
      if (kind === "speech") setAi({ speechDownloaded: ai.speechDownloaded || wanted.stt === models.stt });
      else if (models.quick) setAi({ quickDownloaded: true });
      else setAi({ llmDownloaded: ai.llmDownloaded || wanted.llm === models.llm });
      set({ active: false, progress: 100, kind: null });
    } catch (e) {
      set({ active: false, kind: null, error: e instanceof Error ? e.message : String(e) });
    }
  },
}));
