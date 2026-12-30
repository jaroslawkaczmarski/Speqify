// Web Worker that turns speech into text (speech-engine.ts), apart from the one that drafts, so a
// note is heard while the drafting model loads. speech.ts talks to it: one answer per request.
import { readFile } from "./speech-cache";
import { SpeechEngine, type Heard, type Note } from "./speech-engine";
import { VOICE_FINDER, packFile, type SpeechLanguage } from "./speech-packs";

export type SpeechRequest =
  /** `folder` is where the WebAssembly is. */
  | { method: "start"; note: number; lang: SpeechLanguage; folder: string }
  | { method: "hear"; note: number; samples: Float32Array<ArrayBuffer>; rate: number }
  | { method: "finish"; note: number }
  | { method: "drop"; note: number };

export interface SpeechAnswer {
  id: number;
  heard?: Heard;
  error?: string;
  /** The error is only that the model isn't here: the worker is fine. */
  missing?: boolean;
}

const ctx = globalThis as unknown as {
  onmessage: ((e: MessageEvent<SpeechRequest & { id: number }>) => void) | null;
  postMessage: (msg: SpeechAnswer) => void;
};

let engine: SpeechEngine | null = null;
const notes = new Map<number, Note>();

async function answer(req: SpeechRequest): Promise<Heard | undefined> {
  switch (req.method) {
    case "start": {
      const { pack } = req.lang;
      if (!engine?.has(pack)) {
        const [asr, vad] = await Promise.all([readFile(packFile(pack)), readFile(VOICE_FINDER)]);
        engine ??= await SpeechEngine.start(req.folder);
        engine.load(pack, asr, vad);
      }
      notes.set(req.note, engine.note(req.lang));
      return;
    }
    case "hear":
      notes.get(req.note)?.hear(req.samples, req.rate);
      return;
    case "finish": {
      const heard = notes.get(req.note)?.finish();
      notes.delete(req.note);
      return heard;
    }
    case "drop":
      notes.get(req.note)?.drop();
      notes.delete(req.note);
  }
}

// One at a time, in the order they came: loading a model takes a moment.
let work: Promise<void> = Promise.resolve();
ctx.onmessage = ({ data }) => {
  work = work.then(async () => {
    try {
      ctx.postMessage({ id: data.id, heard: await answer(data) });
    } catch (e) {
      const { name, message } = e instanceof Error ? e : new Error(String(e));
      ctx.postMessage({ id: data.id, error: message, missing: name === "MissingPack" });
    }
  });
};
