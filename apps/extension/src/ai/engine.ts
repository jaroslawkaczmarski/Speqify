// Transformers.js engine — the actual model loading + inference. Runs either
// inside the Web Worker (local-worker.ts) or, as a fallback, on the main thread
// (imported dynamically by local.ts). It touches no extension APIs: the ORT path
// is passed in, so the same code works in both contexts.
import * as transformers from "@huggingface/transformers";
import type { LocalModel } from "./models";
import { webGpuSupport } from "./webgpu";
import { Writer, type GenerateHooks, type GenerateOptions } from "./writer";

let writer: Writer | null = null;
/** The model it runs. */
let loaded: LocalModel | null = null;
let configured = false;

export interface EngineLoadOpts {
  model: LocalModel;
  /** Absolute URL of the bundled ONNX Runtime Web assets (must be same-origin). */
  ortPath: string;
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
  const { model } = opts;
  if (writer && loaded?.llm === model.llm && loaded.quick === model.quick) return;
  writer = null;
  // Prefer WebGPU (fast); fall back to WASM/CPU so it still runs without a GPU.
  const gpu = await webGpuSupport();
  // Qwen3 ships a q4f16 build that's smaller and faster on a GPU with fp16 shaders; q4 runs
  // everywhere else. The 8-bit build is for the processor: WebGPU has no fast path for it.
  const build = model.quick
    ? ({ dtype: "q8", device: "wasm" } as const)
    : ({
        dtype: gpu === "f16" ? "q4f16" : "q4",
        device: gpu === "none" ? "wasm" : "webgpu",
      } as const);
  writer = new Writer(
    await pipeline("text-generation", model.llm, { ...build, progress_callback: onProgress }),
    { gpu: build.device === "webgpu", emptyThinking: model.quick },
  );
  loaded = model;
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
