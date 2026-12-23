import { browser } from "#imports";
import type { EngineLoadOpts, Transcript } from "./engine";
// `?worker` is Vite's canonical worker import — it bundles local-worker.ts (and
// its transformers/engine deps) into a separate file and gives us a constructor.
import LocalWorker from "./local-worker?worker";
import type { LocalModels } from "./models";
import type { GenerateHooks, GenerateOptions } from "./writer";

export interface LoadProgress {
  status: string;
  file?: string;
  progress?: number;
  loaded?: number;
  total?: number;
}

// ── Worker plumbing ───────────────────────────────────────────────────────
// Inference runs in a Web Worker so it doesn't freeze the panel. If the worker
// can't be created/used, we transparently fall back to the same engine on the
// main thread (older behaviour: works, but stalls the UI).
let worker: Worker | null = null;
let workerUsable = typeof Worker !== "undefined";
let usingWorker = false;
/** A run failed in the worker. Transformers.js starts each run after the one before and doesn't
 *  get over a failed one, so no model runs in this worker any more. */
let broken = false;
/** What the worker (or the main thread) has in memory. */
let asrLoaded: string | null = null;
let llmLoaded: string | null = null;
let seq = 0;

type Pending = {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  onProgress?: (p: LoadProgress) => void;
  onText?: (text: string) => void;
};
const pending = new Map<number, Pending>();
/** The same calls, to wait for. */
const inFlight = new Set<Promise<unknown>>();

/** Stop using this worker. Whatever it had loaded is gone with it: the next loadLocal reloads in a
 *  new one, or on the main thread when workers don't work here. */
function dropWorker(w: Worker, usable: boolean): void {
  w.terminate();
  if (worker === w) worker = null;
  workerUsable = usable;
  usingWorker = false;
  broken = false;
  asrLoaded = null;
  llmLoaded = null;
}

function spawnWorker(): Worker | null {
  try {
    const w = new LocalWorker();
    let answered = false;
    // A worker whose script fails to load posts nothing: fail its pending calls (loadLocal then
    // falls back to the main thread) instead of waiting forever. Once it has answered, an error
    // event is a stray exception in a callback (ONNX Runtime, WebGPU) while the worker still
    // works: keep it, and let the call it belongs to settle by itself.
    w.onerror = (e: ErrorEvent) => {
      if (answered) {
        e.preventDefault();
        console.warn("Speqify: error in the local model worker:", e.message);
        return;
      }
      const err = new Error(`Local model worker failed: ${e.message || "could not start"}`);
      for (const p of pending.values()) p.reject(err);
      pending.clear();
      dropWorker(w, false);
    };
    w.onmessage = (e: MessageEvent) => {
      answered = true;
      const m = e.data as {
        id: number;
        type: string;
        progress?: LoadProgress;
        text?: string;
        result?: unknown;
        error?: string;
      };
      const p = pending.get(m.id);
      if (!p) return;
      if (m.type === "progress") {
        p.onProgress?.(m.progress as LoadProgress);
        return;
      }
      if (m.type === "text") {
        p.onText?.(m.text ?? "");
        return;
      }
      pending.delete(m.id);
      if (m.type === "result") p.resolve(m.result);
      else p.reject(new Error(m.error || "worker error"));
    };
    return w;
  } catch {
    workerUsable = false;
    return null;
  }
}

function callWorker<T>(
  method: string,
  payload: unknown,
  {
    transfer,
    signal,
    ...on
  }: Pick<Pending, "onProgress" | "onText"> & {
    transfer?: Transferable[];
    /** Asks the worker to stop; it still answers, a moment later. */
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const id = ++seq;
  const w = worker!;
  const call = new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, ...on });
    w.postMessage({ id, method, payload }, transfer ?? []);
  });
  const stop = () => w.postMessage({ id, method: "stop" });
  signal?.addEventListener("abort", stop, { once: true });
  const settled = call
    .then(
      () => {},
      () => {},
    )
    .then(() => signal?.removeEventListener("abort", stop));
  inFlight.add(settled);
  void settled.then(() => inFlight.delete(settled));
  return call;
}

/** Have the worker run a model. */
async function runInWorker<T>(...[method, payload, options]: Parameters<typeof callWorker>) {
  const w = worker;
  try {
    return await callWorker<T>(method, payload, options);
  } catch (e) {
    if (worker === w && !options?.signal?.aborted) broken = true;
    throw e;
  }
}

/** Let the worker finish what it can still do, such as transcribing with the model it already has
 *  while the drafting model failed to load. */
async function workerDone(): Promise<void> {
  while (inFlight.size) await Promise.all(inFlight);
}

const engine = () => import("./engine");

// On-device model weights (~0.7 GB) are cached by Transformers.js in the Cache
// API under the extension origin. That storage is "best-effort" by default, so
// the browser may EVICT it under disk pressure — the model then silently
// re-downloads on next use even though chrome.storage still flags it installed
// (that flag lives in durable storage; the weights don't). Requesting persistent
// storage exempts the origin from eviction, so a once-downloaded model survives
// reloads and restarts. Asked when the user downloads a model in Settings, never
// from the panel: Firefox answers persist() only after the user responds to a
// permission prompt, which belongs next to the Download button the user just
// clicked, not in the browser window behind the sidebar. Never awaited before
// loading a model, which must load whatever the answer. Window-only API; idempotent.
let persistenceRequested = false;
export async function requestPersistentStorage(): Promise<void> {
  if (persistenceRequested) return;
  persistenceRequested = true;
  try {
    const sm = navigator.storage;
    if (!sm?.persist || !sm.persisted || (await sm.persisted())) return;
    if (!(await sm.persist())) {
      console.warn(
        "[speqify] Persistent storage denied — the on-device model cache may be evicted by the browser.",
      );
    }
  } catch {
    /* best-effort — never block model loading on this */
  }
}

export interface LoadFlags {
  /** Load Whisper (speech → text). */
  needAsr?: boolean;
  /** Load Qwen (text → ticket). */
  needLlm?: boolean;
  /** The user is recording. Fail rather than use the main thread: that would freeze the panel, and
   *  with it the Stop button and a recording drawn on a canvas. */
  recording?: boolean;
}

/** The build that writes, not only the model: they are separate downloads. */
const llmKey = ({ llm, quick }: LocalModels) => (quick ? `${llm} 8-bit` : llm);

const isLoaded = (
  models: LocalModels,
  { needAsr, needLlm, recording }: Required<LoadFlags>,
): boolean =>
  !broken &&
  (usingWorker || !recording) &&
  (!needAsr || asrLoaded === models.stt) &&
  (!needLlm || llmLoaded === llmKey(models));

let loading: Promise<void> = Promise.resolve();

/** Load models, one load at a time: a capture that ends while its models are still loading waits
 *  for that load instead of starting a second copy. */
export function loadLocal(
  models: LocalModels,
  onProgress?: (p: LoadProgress) => void,
  flags: LoadFlags = {},
): Promise<void> {
  const wanted = { needAsr: true, needLlm: true, recording: false, ...flags };
  if (isLoaded(models, wanted)) return Promise.resolve();
  const load = loading.then(() => loadNow(models, wanted, onProgress));
  // A failed load is its caller's to report; the next one still gets its turn.
  loading = load.catch(() => {});
  return load;
}

async function loadNow(
  models: LocalModels,
  flags: Required<LoadFlags>,
  onProgress?: (p: LoadProgress) => void,
): Promise<void> {
  if (isLoaded(models, flags)) return;
  const { needAsr, needLlm, recording } = flags;
  const ortPath = (browser.runtime.getURL as (p: string) => string)("/ort/");
  const payload: EngineLoadOpts = { models, ortPath, needAsr, needLlm };
  if (broken && worker) {
    await workerDone();
    if (worker) dropWorker(worker, true);
  }
  // The engine starts by letting go of a model that isn't one of these.
  if (asrLoaded !== models.stt) asrLoaded = null;
  if (llmLoaded !== llmKey(models)) llmLoaded = null;
  const done = () => {
    if (needAsr) asrLoaded = models.stt;
    if (needLlm) llmLoaded = llmKey(models);
  };

  if (workerUsable) {
    if (!worker) worker = spawnWorker();
    if (worker) {
      try {
        await callWorker<boolean>("load", payload, { onProgress });
        usingWorker = true;
        done();
        return broken ? await loadNow(models, flags, onProgress) : undefined;
      } catch (e) {
        // After the recording this is tried again.
        if (recording) throw e;
        // Worker failed (bundling/runtime): drop it and use the main thread.
        await workerDone();
        if (worker) dropWorker(worker, false);
      }
    }
  }
  if (recording) throw new Error("The models can't run in the background here");

  usingWorker = false;
  const eng = await engine();
  await eng.engineLoad(payload, (p) => onProgress?.(p as LoadProgress));
  done();
}

export async function localTranscribe(pcm: Float32Array, lang?: string): Promise<Transcript> {
  if (usingWorker && worker)
    return runInWorker<Transcript>("transcribe", { pcm, lang }, { transfer: [pcm.buffer] });
  return (await engine()).engineTranscribe(pcm, lang);
}

/** Get the drafting model ready while the user is still talking. */
export async function localPrepare(system: string): Promise<void> {
  // On the main thread it would freeze the panel in the middle of a recording.
  if (usingWorker && worker) await runInWorker<void>("prepare", { system });
}

export async function localGenerate(
  system: string,
  user: string,
  opts?: GenerateOptions,
  hooks: GenerateHooks = {},
): Promise<string> {
  if (usingWorker && worker) return runInWorker<string>("generate", { system, user, opts }, hooks);
  return (await engine()).engineGenerate(system, user, opts, hooks);
}

/** Decode an audio Blob into mono Float32 PCM at 16 kHz (Whisper's expected rate).
 *  Stays on the main thread — AudioContext isn't available inside a worker. */
export async function blobToPcm16k(blob: Blob): Promise<Float32Array> {
  const arrayBuffer = await blob.arrayBuffer();
  const AC: typeof AudioContext =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AC();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(arrayBuffer);
  } finally {
    void ctx.close();
  }
  return toPcm16k(decoded);
}

/** Sound as mono Float32 PCM at 16 kHz. */
export async function toPcm16k(sound: AudioBuffer): Promise<Float32Array> {
  if (sound.sampleRate === 16000 && sound.numberOfChannels === 1) {
    return sound.getChannelData(0).slice();
  }
  // Resample to 16 kHz mono (some browsers ignore a requested AudioContext rate).
  const frames = Math.max(1, Math.ceil(sound.duration * 16000));
  const offline = new OfflineAudioContext(1, frames, 16000);
  const source = offline.createBufferSource();
  source.buffer = sound;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();
  return rendered.getChannelData(0).slice();
}
