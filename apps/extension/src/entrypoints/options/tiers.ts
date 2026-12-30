import { writesQuick } from "@/ai/models";
import type { GpuSupport } from "@/ai/webgpu";
import type { AiConfig, LocalTier } from "@/store";

// The sizes of the Qwen model that drafts in the browser.
export const LOCAL_TIERS: {
  id: LocalTier;
  name: string;
  qwen: string;
  /** The drafting model comes in a smaller build for GPUs with 16-bit shaders. */
  llmSize: string;
  llmSizeF16: string;
  memory: string;
  desc: string;
}[] = [
  {
    id: "light",
    name: "Fast",
    qwen: "Qwen3 0.6B",
    llmSize: "~0.9 GB",
    llmSizeF16: "~0.6 GB",
    memory: "~1 GB RAM",
    desc: "Runs on most laptops. Rougher drafts: Accurate is better at issue types and translation.",
  },
  {
    id: "medium",
    name: "Accurate",
    qwen: "Qwen3 1.7B",
    llmSize: "~2.1 GB",
    llmSizeF16: "~1.4 GB",
    memory: "~2.5 GB RAM · WebGPU recommended",
    desc: "Sharper drafts & multilingual.",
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
