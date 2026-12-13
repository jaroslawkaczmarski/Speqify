import type { LocalTier } from "@/store";

/** HF model ids (transformers.js / ONNX, WebGPU-capable). */
export const TIER_MODELS: Record<LocalTier, { stt: string; llm: string }> = {
  light: { stt: "onnx-community/whisper-tiny", llm: "onnx-community/Qwen3-0.6B-ONNX" },
  medium: { stt: "onnx-community/whisper-base", llm: "onnx-community/Qwen3-1.7B-ONNX" },
  large: { stt: "onnx-community/whisper-small", llm: "onnx-community/Qwen3-1.7B-ONNX" },
};
