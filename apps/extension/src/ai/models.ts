import type { AiConfig, LocalTier } from "@/store";

/** The drafting models that run in the browser: HF ids (transformers.js / ONNX, WebGPU-capable). */
export const TIER_MODELS: Record<LocalTier, string> = {
  light: "onnx-community/Qwen3-0.6B-ONNX",
  medium: "onnx-community/Qwen3-1.7B-ONNX",
};

/** The drafting model that runs in the browser with these settings. */
export interface LocalModel {
  llm: string;
  /** Use its 8-bit build, which always runs on the processor. */
  quick: boolean;
}

/** Whether issues are written by the 8-bit build. Only the smallest model is offered in it. */
export const writesQuick = (ai: Pick<AiConfig, "localTier" | "quickWriter">): boolean =>
  ai.quickWriter && ai.localTier === "light";

export const localModel = (ai: Pick<AiConfig, "localTier" | "quickWriter">): LocalModel => ({
  llm: TIER_MODELS[ai.localTier],
  quick: writesQuick(ai),
});

/** Whether the drafting model these settings use is on this computer. */
export const writerDownloaded = (ai: AiConfig): boolean =>
  writesQuick(ai) ? ai.quickDownloaded : ai.llmDownloaded;
