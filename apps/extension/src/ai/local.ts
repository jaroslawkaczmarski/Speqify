import { browser } from "#imports";
import type { EngineLoadOpts } from "./engine";
// `?worker` is Vite's canonical worker import — it bundles local-worker.ts (and
// its transformers/engine deps) into a separate file and gives us a constructor.
import LocalWorker from "./local-worker?worker";
import type { LocalModel } from "./models";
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
/** The model the worker (or the main thread) has in memory. */
let loaded: string | null = null;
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
  loaded = null;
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
    signal,
    ...on
  }: Pick<Pending, "onProgress" | "onText"> & {
    /** Asks the worker to stop; it still answers, a moment later. */
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const id = ++seq;
  const w = worker!;
  const call = new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, ...on });
    w.postMessage({ id, method, payload });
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

/** Let the worker finish what it can still do. */
async function workerDone(): Promise<void> {
  while (inFlight.size) await Promise.all(inFlight);
}

const engine = () => import("./engine");

// The drafting model's weights (~0.7 GB) are cached by Transformers.js in the Cache
// API under the extension origin, like the speech packs (speech-cache.ts). That storage is "best-effort" by default, so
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
  /** The user is recording. Fail rather than use the main thread: that would freeze the panel, and
   *  with it the Stop button and a recording drawn on a canvas. */
  recording?: boolean;
}

/** The build that writes, not only the model: they are separate downloads. */
const keyOf = ({ llm, quick }: LocalModel) => (quick ? `${llm} 8-bit` : llm);

const isLoaded = (model: LocalModel, { recording }: LoadFlags): boolean =>
  !broken && (usingWorker || !recording) && loaded === keyOf(model);

let loading: Promise<void> = Promise.resolve();

/** Load the drafting model, one load at a time: a capture that ends while it is still loading
 *  waits for that load instead of starting a second copy. */
export function loadLocal(
  model: LocalModel,
  onProgress?: (p: LoadProgress) => void,
  flags: LoadFlags = {},
): Promise<void> {
  if (isLoaded(model, flags)) return Promise.resolve();
  const load = loading.then(() => loadNow(model, flags, onProgress));
  // A failed load is its caller's to report; the next one still gets its turn.
  loading = load.catch(() => {});
  return load;
}

async function loadNow(
  model: LocalModel,
  flags: LoadFlags,
  onProgress?: (p: LoadProgress) => void,
): Promise<void> {
  if (isLoaded(model, flags)) return;
  const { recording } = flags;
  const ortPath = (browser.runtime.getURL as (p: string) => string)("/ort/");
  const payload: EngineLoadOpts = { model, ortPath };
  if (broken && worker) {
    await workerDone();
    if (worker) dropWorker(worker, true);
  }
  // The engine starts by letting go of the model it had.
  loaded = null;

  if (workerUsable) {
    if (!worker) worker = spawnWorker();
    if (worker) {
      try {
        await callWorker<boolean>("load", payload, { onProgress });
        usingWorker = true;
        loaded = keyOf(model);
        return broken ? await loadNow(model, flags, onProgress) : undefined;
      } catch (e) {
        // After the recording this is tried again.
        if (recording) throw e;
        // Worker failed (bundling/runtime): drop it and use the main thread.
        await workerDone();
        if (worker) dropWorker(worker, false);
      }
    }
  }
  if (recording) throw new Error("The model can't run in the background here");

  usingWorker = false;
  const eng = await engine();
  await eng.engineLoad(payload, (p) => onProgress?.(p as LoadProgress));
  loaded = keyOf(model);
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
