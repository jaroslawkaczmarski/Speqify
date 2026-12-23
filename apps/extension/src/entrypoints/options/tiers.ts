import { writesQuick } from "@/ai/models";
import type { GpuSupport } from "@/ai/webgpu";
import type { AiConfig, LocalTier } from "@/store";

// Each size bundles a Whisper (speech) and a Qwen (drafting) model that run in the browser. Only
// the half a step uses is downloaded, so the sizes are listed separately.
export const LOCAL_TIERS: {
  id: LocalTier;
  name: string;
  whisper: string;
  qwen: string;
  speechSize: string;
  /** The drafting model comes in a smaller build for GPUs with 16-bit shaders. */
  llmSize: string;
  llmSizeF16: string;
  memory: string;
  desc: string;
}[] = [
  {
    id: "light",
    name: "Fast",
    whisper: "Whisper tiny",
    qwen: "Qwen3 0.6B",
    speechSize: "~0.1 GB",
    llmSize: "~0.9 GB",
    llmSizeF16: "~0.6 GB",
    memory: "~1 GB RAM",
    desc: "Runs on most laptops. Rougher drafts: Accurate is better at issue types and translation.",
  },
  {
    id: "medium",
    name: "Accurate",
    whisper: "Whisper base",
    qwen: "Qwen3 1.7B",
    speechSize: "~0.2 GB",
    llmSize: "~2.1 GB",
    llmSizeF16: "~1.4 GB",
    memory: "~2.5 GB RAM · WebGPU recommended",
    desc: "Sharper drafts & multilingual.",
  },
  {
    id: "large",
    name: "Best speech",
    whisper: "Whisper small",
    qwen: "Qwen3 1.7B",
    speechSize: "~0.3 GB",
    llmSize: "~2.1 GB",
    llmSizeF16: "~1.4 GB",
    memory: "~3 GB RAM · WebGPU recommended",
    desc: "Clearest transcripts, especially outside English. Slower without WebGPU.",
  },
];

/** What the drafting model these settings use is called, and how much of a download it is. */
export function writerInfo(ai: AiConfig, gpu: GpuSupport | null): { name: string; size: string } {
  const { qwen, llmSize, llmSizeF16 } = tierInfo(ai.localTier);
  if (writesQuick(ai)) return { name: `${qwen} (8-bit)`, size: "~0.6 GB" };
  return { name: qwen, size: gpu === "f16" ? llmSizeF16 : llmSize };
}

export function tierInfo(tier: LocalTier) {
  return LOCAL_TIERS.find((t) => t.id === tier) ?? LOCAL_TIERS[0]!;
}
