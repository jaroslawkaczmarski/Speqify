import type { AiConfig, LocalTier } from "@/store";

/** HF model ids (transformers.js / ONNX, WebGPU-capable). */
export const TIER_MODELS: Record<LocalTier, { stt: string; llm: string }> = {
  light: { stt: "onnx-community/whisper-tiny", llm: "onnx-community/Qwen3-0.6B-ONNX" },
  medium: { stt: "onnx-community/whisper-base", llm: "onnx-community/Qwen3-1.7B-ONNX" },
  large: { stt: "onnx-community/whisper-small", llm: "onnx-community/Qwen3-1.7B-ONNX" },
};

/** The models that run in the browser with these settings. */
export interface LocalModels {
  /** Speech to text. */
  stt: string;
  /** Text to issue. */
  llm: string;
  /** Use the 8-bit build of `llm`, which always runs on the processor. */
  quick: boolean;
}

/** Whether issues are written by the 8-bit build. Only the smallest model is offered in it. */
export const writesQuick = (ai: Pick<AiConfig, "localTier" | "quickWriter">): boolean =>
  ai.quickWriter && ai.localTier === "light";

export const localModels = (ai: Pick<AiConfig, "localTier" | "quickWriter">): LocalModels => ({
  ...TIER_MODELS[ai.localTier],
  quick: writesQuick(ai),
});

/** Whether the drafting model these settings use is on this computer. */
export const writerDownloaded = (ai: AiConfig): boolean =>
  writesQuick(ai) ? ai.quickDownloaded : ai.llmDownloaded;
