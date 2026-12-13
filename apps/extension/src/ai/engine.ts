// Transformers.js engine — the actual model loading + inference. Runs either
// inside the Web Worker (local-worker.ts) or, as a fallback, on the main thread
// (imported dynamically by local.ts). It touches no extension APIs: the ORT path
// is passed in, so the same code works in both contexts.
import * as transformers from "@huggingface/transformers";
import { parsePartialObject } from "@speqify/core";

export type AnyPipeline = ((
  input: unknown,
  options?: Record<string, unknown>,
) => Promise<unknown>) & {
  tokenizer?: unknown;
};

let asr: AnyPipeline | null = null;
let gen: AnyPipeline | null = null;
let loadedTier: string | null = null;
let configured = false;

export interface EngineLoadOpts {
  tier: string;
  models: { stt: string; llm: string };
  /** Absolute URL of the bundled ONNX Runtime Web assets (must be same-origin). */
  ortPath: string;
  /** Load the speech-to-text (Whisper) model. False when Voice uses a remote API. */
  needAsr: boolean;
  /** Load the text-generation (drafting) model. False when Gemini Nano / a remote API drafts. */
  needLlm: boolean;
}

/** What WebGPU offers here: nothing, or a GPU with or without 16-bit float shaders.
 *  `navigator.gpu` alone isn't enough: browsers expose it while returning no adapter
 *  (blocklisted GPU, Linux without WebGPU), and loading a model on "webgpu" then fails instead
 *  of running on the CPU. Many GPUs (and Chrome on Linux) lack "shader-f16"; an fp16 model
 *  then loads but fails on its first run ("requires f16 but the device does not support it"). */
type GpuSupport = "none" | "f32" | "f16";
let gpuSupport: Promise<GpuSupport> | null = null;
function webGpuSupport(): Promise<GpuSupport> {
  gpuSupport ??= (async () => {
    type Adapter = { features: { has(name: string): boolean } };
    type WithGpu = Navigator & { gpu?: { requestAdapter(): Promise<Adapter | null> } };
    const gpu = (globalThis.navigator as WithGpu | undefined)?.gpu;
    if (!gpu) return "none";
    try {
      const adapter = await gpu.requestAdapter();
      if (!adapter) return "none";
      return adapter.features.has("shader-f16") ? "f16" : "f32";
    } catch {
      return "none";
    }
  })();
  return gpuSupport;
}

export async function engineLoad(
  opts: EngineLoadOpts,
  onProgress?: (p: unknown) => void,
): Promise<void> {
  const { pipeline } = transformers;
  if (!configured) {
    // ONNX Runtime Web's wasm/mjs must be served from the extension itself: the MV3
    // CSP (script-src 'self') blocks ORT's default jsDelivr CDN. In v4 `backends.onnx`
    // starts empty and its `wasm` sub-object is filled in lazily, so create it safely.
    const env = transformers.env as unknown as {
      allowRemoteModels: boolean;
      backends: { onnx: { wasm?: { wasmPaths?: string } } };
    };
    env.allowRemoteModels = true;
    (env.backends.onnx.wasm ??= {}).wasmPaths = opts.ortPath;
    configured = true;
  }
  if (loadedTier !== opts.tier) {
    asr = null;
    gen = null;
    loadedTier = opts.tier;
  }
  // Prefer WebGPU (fast); fall back to WASM/CPU so it still runs without a GPU.
  const gpu = await webGpuSupport();
  const device = gpu === "none" ? "wasm" : "webgpu";
  // Whisper has no q4f16 ONNX build (requesting it throws "Unsupported model type:
  // whisper"), so it stays q4 — which runs on GPU and CPU. Qwen3 ships a q4f16 build
  // that's smaller and faster on a GPU with fp16 shaders; q4 runs everywhere else.
  const asrOpts = { dtype: "q4", device, progress_callback: onProgress } as Record<string, unknown>;
  const llmOpts = {
    dtype: gpu === "f16" ? "q4f16" : "q4",
    device,
    progress_callback: onProgress,
  } as Record<string, unknown>;
  if (opts.needAsr && !asr)
    asr = (await pipeline(
      "automatic-speech-recognition",
      opts.models.stt,
      asrOpts,
    )) as unknown as AnyPipeline;
  if (opts.needLlm && !gen) {
    gen = (await pipeline("text-generation", opts.models.llm, llmOpts)) as unknown as AnyPipeline;
  }
}

/** The parts of the Transformers.js speech pipeline that language detection needs. */
interface WhisperParts {
  processor: (audio: Float32Array) => Promise<{ input_features: unknown }>;
  model: ((inputs: Record<string, unknown>) => Promise<{ logits: { data: ArrayLike<number> } }>) & {
    generation_config: { decoder_start_token_id: number; lang_to_id: Record<string, number> };
  };
}

/**
 * Whisper's spoken language, from the first 30 s of audio. Transformers.js doesn't detect it:
 * with no language it assumes English, which turns any other language into a poor English
 * translation. So run Whisper's own language-ID step: the most likely language token after
 * <|startoftranscript|>.
 */
async function detectLanguage(pcm: Float32Array): Promise<string | undefined> {
  try {
    return await whisperLanguage(pcm);
  } catch (err) {
    // Relies on pipeline internals; if they change, transcribe as before rather than fail.
    console.warn("[speqify] Whisper language detection failed; assuming English.", err);
    return undefined;
  }
}

async function whisperLanguage(pcm: Float32Array): Promise<string> {
  const { processor, model } = asr as unknown as WhisperParts;
  const { input_features } = await processor(pcm.subarray(0, 30 * 16000));
  const config = model.generation_config;
  const decoder_input_ids = new transformers.Tensor(
    "int64",
    BigInt64Array.from([BigInt(config.decoder_start_token_id)]),
    [1, 1],
  );
  const scores = (await model({ input_features, decoder_input_ids })).logits.data;
  let best = "en";
  let bestScore = -Infinity;
  for (const [token, id] of Object.entries(config.lang_to_id)) {
    const score = scores[id] ?? -Infinity;
    if (score > bestScore) {
      bestScore = score;
      best = token.slice(2, -2); // "<|pl|>" → "pl"
    }
  }
  return best;
}

/** A transcribed note and the language it was spoken in, when known (a code such as "pl"). */
export interface Transcript {
  text: string;
  lang?: string;
}

export async function engineTranscribe(pcm: Float32Array, lang?: string): Promise<Transcript> {
  if (!asr) throw new Error("Local STT model is not loaded");
  const spoken = lang && lang !== "auto" ? lang : await detectLanguage(pcm);
  const out = (await asr(pcm, {
    language: spoken,
    task: "transcribe",
    chunk_length_s: 30,
  })) as { text?: string } | { text?: string }[];
  return { text: (Array.isArray(out) ? out[0]?.text : out.text) ?? "", lang: spoken };
}

export interface GenerateOptions {
  /** Stop as soon as the answer is a JSON object holding all of these keys. Small models
   *  write the keys asked for and then keep inventing more until the token budget runs out,
   *  which on a CPU costs minutes and cuts the object off unclosed. */
  stopAfterKeys?: string[];
}

export async function engineGenerate(
  system: string,
  user: string,
  opts: GenerateOptions = {},
): Promise<string> {
  if (!gen) throw new Error("Local model is not loaded");
  return generateWith(gen, system, user, opts);
}

/** The most new tokens a draft may take. With the early stop, drafts in the drafting check
 *  (e2e/draft-quality.spec.ts) take 70–170, Polish and German ones the most. */
export const DRAFT_TOKENS = 300;

/** Run a text-generation pipeline on one prompt the way Speqify drafts. Exported for the
 *  drafting check (e2e/draft-quality.spec.ts), which loads the pipeline in Node. */
export async function generateWith(
  pipe: AnyPipeline,
  system: string,
  user: string,
  opts: GenerateOptions = {},
): Promise<string> {
  const keys = opts.stopAfterKeys ?? [];
  const stop = new transformers.InterruptableStoppingCriteria();
  let answer = "";
  const streamer = keys.length
    ? new transformers.TextStreamer(
        pipe.tokenizer as ConstructorParameters<typeof transformers.TextStreamer>[0],
        {
          skip_prompt: true,
          callback_function: (text: string) => {
            answer += text;
            const obj = parsePartialObject(answer);
            if (obj && keys.every((k) => k in obj)) stop.interrupt();
          },
        },
      )
    : undefined;
  const out = (await pipe(
    [
      { role: "system", content: system },
      // "/no_think" keeps Qwen3 out of its default-on reasoning mode, which would
      // otherwise spend the token budget emitting <think> tokens instead of the ticket.
      { role: "user", content: `${user}\n/no_think` },
    ],
    // Greedy + a tight token budget: a ticket JSON is short, and fewer tokens
    // means a proportionally shorter compute (and shorter stall).
    { max_new_tokens: DRAFT_TOKENS, do_sample: false, streamer, stopping_criteria: stop },
  )) as { generated_text?: unknown }[];
  const g = out[0]?.generated_text;
  let text: string;
  if (Array.isArray(g)) {
    const last = g[g.length - 1] as { content?: string } | undefined;
    text = last?.content ?? "";
  } else {
    text = typeof g === "string" ? g : "";
  }
  // Strip any residual reasoning block so JSON extraction sees only the answer.
  return text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}
