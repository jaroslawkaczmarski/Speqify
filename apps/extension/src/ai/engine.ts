// Transformers.js engine — the actual model loading + inference. Runs either
// inside the Web Worker (local-worker.ts) or, as a fallback, on the main thread
// (imported dynamically by local.ts). It touches no extension APIs: the ORT path
// is passed in, so the same code works in both contexts.
import * as transformers from "@huggingface/transformers";
import type { LocalModels } from "./models";
import { webGpuSupport } from "./webgpu";
import { Writer, type GenerateHooks, type GenerateOptions } from "./writer";

type SpeechPipeline = transformers.AutomaticSpeechRecognitionPipeline;

let asr: SpeechPipeline | null = null;
let writer: Writer | null = null;
/** The models those two run. */
let loaded: LocalModels | null = null;
let configured = false;

export interface EngineLoadOpts {
  models: LocalModels;
  /** Absolute URL of the bundled ONNX Runtime Web assets (must be same-origin). */
  ortPath: string;
  /** Load the speech-to-text (Whisper) model. False when Voice uses a remote API. */
  needAsr: boolean;
  /** Load the text-generation (drafting) model. False when Gemini Nano / a remote API drafts. */
  needLlm: boolean;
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
  const { models } = opts;
  if (loaded?.stt !== models.stt) asr = null;
  if (loaded?.llm !== models.llm || loaded.quick !== models.quick) writer = null;
  loaded = models;
  // Prefer WebGPU (fast); fall back to WASM/CPU so it still runs without a GPU.
  const gpu = await webGpuSupport();
  const device = gpu === "none" ? "wasm" : "webgpu";
  // Whisper has no q4f16 ONNX build (requesting it throws "Unsupported model type:
  // whisper"), so it stays q4 — which runs on GPU and CPU.
  if (opts.needAsr && !asr)
    asr = await pipeline("automatic-speech-recognition", models.stt, {
      dtype: "q4",
      device,
      progress_callback: onProgress,
    });
  if (opts.needLlm && !writer) {
    // Qwen3 ships a q4f16 build that's smaller and faster on a GPU with fp16 shaders; q4 runs
    // everywhere else. The 8-bit build is for the processor: WebGPU has no fast path for it.
    const build = models.quick
      ? ({ dtype: "q8", device: "wasm" } as const)
      : ({ dtype: gpu === "f16" ? "q4f16" : "q4", device } as const);
    writer = new Writer(
      await pipeline("text-generation", models.llm, { ...build, progress_callback: onProgress }),
      { gpu: build.device === "webgpu", emptyThinking: models.quick },
    );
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

/** Have the drafting model read the start of the prompt before the note is there. */
export async function enginePrepare(system: string): Promise<void> {
  await writer?.prepare(system);
}

export async function engineGenerate(
  system: string,
  user: string,
  opts?: GenerateOptions,
  hooks?: GenerateHooks,
): Promise<string> {
  if (!writer) throw new Error("Local model is not loaded");
  return writer.write(system, user, opts, hooks);
}
