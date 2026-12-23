import { browser } from "#imports";
import type { LocalTier } from "@/store";
import type { EngineLoadOpts, GenerateOptions, Transcript } from "./engine";
// `?worker` is Vite's canonical worker import — it bundles local-worker.ts (and
// its transformers/engine deps) into a separate file and gives us a constructor.
import LocalWorker from "./local-worker?worker";
import { TIER_MODELS } from "./models";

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
let loadedTier: LocalTier | null = null;
let asrLoaded = false;
let genLoaded = false;
let seq = 0;

type Pending = {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  onProgress?: (p: LoadProgress) => void;
};
const pending = new Map<number, Pending>();
/** The same calls, to wait for. */
const inFlight = new Set<Promise<unknown>>();

/** Stop using the worker. Whatever it had loaded is gone with it: the next loadLocal reloads on
 *  the main thread. */
function dropWorker(w: Worker): void {
  w.terminate();
  if (worker === w) worker = null;
  workerUsable = false;
  usingWorker = false;
  loadedTier = null;
  asrLoaded = false;
  genLoaded = false;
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
      dropWorker(w);
    };
    w.onmessage = (e: MessageEvent) => {
      answered = true;
      const m = e.data as {
        id: number;
        type: string;
        progress?: LoadProgress;
        result?: unknown;
        error?: string;
      };
      const p = pending.get(m.id);
      if (!p) return;
      if (m.type === "progress") {
        p.onProgress?.(m.progress as LoadProgress);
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
  onProgress?: (p: LoadProgress) => void,
  transfer?: Transferable[],
): Promise<T> {
  const call = new Promise<T>((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
    worker!.postMessage({ id, method, payload }, transfer ?? []);
  });
  const settled = call.then(
    () => {},
    () => {},
  );
  inFlight.add(settled);
  void settled.then(() => inFlight.delete(settled));
  return call;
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
}

export function localLoaded(tier: LocalTier, needAsr: boolean, needLlm: boolean): boolean {
  return loadedTier === tier && (!needAsr || asrLoaded) && (!needLlm || genLoaded);
}

let loading: Promise<void> = Promise.resolve();

/** Load models, one load at a time: a capture that ends while its models are still loading waits
 *  for that load instead of starting a second copy. */
export function loadLocal(
  tier: LocalTier,
  onProgress?: (p: LoadProgress) => void,
  flags: LoadFlags = {},
): Promise<void> {
  const { needAsr = true, needLlm = true } = flags;
  if (localLoaded(tier, needAsr, needLlm)) return Promise.resolve();
  const load = loading.then(() => loadNow(tier, needAsr, needLlm, onProgress));
  // A failed load is its caller's to report; the next one still gets its turn.
  loading = load.catch(() => {});
  return load;
}

async function loadNow(
  tier: LocalTier,
  needAsr: boolean,
  needLlm: boolean,
  onProgress?: (p: LoadProgress) => void,
): Promise<void> {
  if (localLoaded(tier, needAsr, needLlm)) return;
  if (loadedTier !== tier) {
    asrLoaded = false;
    genLoaded = false;
  }
  const ortPath = (browser.runtime.getURL as (p: string) => string)("/ort/");
  const payload: EngineLoadOpts = { tier, models: TIER_MODELS[tier], ortPath, needAsr, needLlm };

  if (workerUsable) {
    if (!worker) worker = spawnWorker();
    if (worker) {
      try {
        await callWorker<boolean>("load", payload, onProgress);
        usingWorker = true;
        loadedTier = tier;
        if (needAsr) asrLoaded = true;
        if (needLlm) genLoaded = true;
        return;
      } catch {
        // Worker failed (bundling/runtime): drop it and use the main thread. But first let it
        // finish what it can still do, such as transcribing with the model it already has while
        // the drafting model failed to load.
        while (inFlight.size) await Promise.all(inFlight);
        if (worker) dropWorker(worker);
      }
    }
  }

  usingWorker = false;
  const eng = await engine();
  await eng.engineLoad(payload, (p) => onProgress?.(p as LoadProgress));
  loadedTier = tier;
  if (needAsr) asrLoaded = true;
  if (needLlm) genLoaded = true;
}

export async function localTranscribe(pcm: Float32Array, lang?: string): Promise<Transcript> {
  if (usingWorker && worker)
    return callWorker<Transcript>("transcribe", { pcm, lang }, undefined, [pcm.buffer]);
  return (await engine()).engineTranscribe(pcm, lang);
}

export async function localGenerate(
  system: string,
  user: string,
  opts?: GenerateOptions,
): Promise<string> {
  if (usingWorker && worker) return callWorker<string>("generate", { system, user, opts });
  return (await engine()).engineGenerate(system, user, opts);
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
  if (decoded.sampleRate === 16000 && decoded.numberOfChannels === 1) {
    return decoded.getChannelData(0).slice();
  }
  // Resample to 16 kHz mono (some browsers ignore a requested AudioContext rate).
  const frames = Math.max(1, Math.ceil(decoded.duration * 16000));
  const offline = new OfflineAudioContext(1, frames, 16000);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();
  return rendered.getChannelData(0).slice();
}
