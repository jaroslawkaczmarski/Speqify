import type { LocalTier } from "@/store";

// Each size bundles a Whisper (speech) and a Qwen (drafting) model that run in the browser. Only
// the half a step uses is downloaded, so the sizes are listed separately.
export const LOCAL_TIERS: {
  id: LocalTier;
  name: string;
  whisper: string;
  qwen: string;
  speechSize: string;
  llmSize: string;
  memory: string;
  desc: string;
}[] = [
  {
    id: "light",
    name: "Fast",
    whisper: "Whisper tiny",
    qwen: "Qwen3 0.6B",
    speechSize: "~0.1 GB",
    llmSize: "~0.5 GB",
    memory: "~1 GB RAM",
    desc: "Runs on most laptops. Rougher drafts: Accurate is better at issue types and translation.",
  },
  {
    id: "medium",
    name: "Accurate",
    whisper: "Whisper base",
    qwen: "Qwen3 1.7B",
    speechSize: "~0.2 GB",
    llmSize: "~1.3 GB",
    memory: "~2.5 GB RAM · WebGPU recommended",
    desc: "Sharper drafts & multilingual.",
  },
  {
    id: "large",
    name: "Best speech",
    whisper: "Whisper small",
    qwen: "Qwen3 1.7B",
    speechSize: "~0.3 GB",
    llmSize: "~1.3 GB",
    memory: "~3 GB RAM · WebGPU recommended",
    desc: "Clearest transcripts, especially outside English. Slower without WebGPU.",
  },
];

export function tierInfo(tier: LocalTier) {
  return LOCAL_TIERS.find((t) => t.id === tier) ?? LOCAL_TIERS[0]!;
}
