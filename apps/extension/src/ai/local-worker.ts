// Web Worker that runs the local models off the panel's main thread, so heavy
// inference no longer freezes the UI. It speaks a tiny request/response protocol
// with local.ts. All the real work lives in engine.ts (shared with the
// main-thread fallback).
import {
  engineGenerate,
  engineLoad,
  enginePrepare,
  engineTranscribe,
  type EngineLoadOpts,
} from "./engine";
import type { GenerateOptions } from "./writer";

type WorkerReq =
  | { id: number; method: "load"; payload: EngineLoadOpts }
  | { id: number; method: "transcribe"; payload: { pcm: Float32Array; lang?: string } }
  | { id: number; method: "prepare"; payload: { system: string } }
  | {
      id: number;
      method: "generate";
      payload: { system: string; user: string; opts?: GenerateOptions };
    }
  /** Stop the "generate" with this id. */
  | { id: number; method: "stop" };

const ctx = globalThis as unknown as {
  onmessage: ((e: MessageEvent<WorkerReq>) => void) | null;
  postMessage: (msg: unknown) => void;
};

const post = (msg: unknown) => ctx.postMessage(msg);
const generating = new Map<number, AbortController>();

async function answer(req: WorkerReq): Promise<unknown> {
  const { id } = req;
  switch (req.method) {
    case "load":
      await engineLoad(req.payload, (progress) => post({ id, type: "progress", progress }));
      return true;
    case "transcribe":
      return engineTranscribe(req.payload.pcm, req.payload.lang);
    case "prepare":
      return enginePrepare(req.payload.system);
    case "generate": {
      const { system, user, opts } = req.payload;
      const stop = new AbortController();
      generating.set(id, stop);
      try {
        return await engineGenerate(system, user, opts, {
          signal: stop.signal,
          onText: (text) => post({ id, type: "text", text }),
        });
      } finally {
        generating.delete(id);
      }
    }
  }
}

ctx.onmessage = async ({ data: req }) => {
  if (req.method === "stop") return generating.get(req.id)?.abort();
  try {
    post({ id: req.id, type: "result", result: await answer(req) });
  } catch (err) {
    post({ id: req.id, type: "error", error: err instanceof Error ? err.message : String(err) });
  }
};
