import { browser } from "#imports";
import { MissingPack } from "./speech-cache";
import type { Heard } from "./speech-engine";
import type { SpeechLanguage } from "./speech-packs";
import type { SpeechAnswer, SpeechRequest } from "./speech-worker";
import SpeechWorker from "./speech-worker?worker";

export type { Heard } from "./speech-engine";

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<
  number,
  { resolve: (heard: Heard | undefined) => void; reject: (e: Error) => void }
>();

/** Stop the worker, with whatever it was doing: after an error nothing in it can be trusted. The
 *  next note starts a new one. */
function giveUp(error: Error): void {
  worker?.terminate();
  worker = null;
  for (const p of pending.values()) p.reject(error);
  pending.clear();
}

function startWorker(): Worker {
  const w = new SpeechWorker();
  w.onmessage = ({ data }: MessageEvent<SpeechAnswer>) => {
    const p = pending.get(data.id);
    pending.delete(data.id);
    if (data.missing) p?.reject(new MissingPack());
    else if (data.error !== undefined) {
      const error = new Error(data.error);
      p?.reject(error);
      giveUp(error);
    } else p?.resolve(data.heard);
  };
  w.onerror = (e) => {
    e.preventDefault();
    giveUp(new Error(`Speech to text couldn’t run: ${e.message || "its worker didn’t start"}`));
  };
  return w;
}

/** Ask the worker that heard the start of the note, or fail: a new one doesn't know it. */
function ask(w: Worker, req: SpeechRequest, transfer: Transferable[] = []) {
  return new Promise<Heard | undefined>((resolve, reject) => {
    if (w !== worker) return reject(new Error("Speech to text stopped"));
    const id = ++seq;
    pending.set(id, { resolve, reject });
    w.postMessage({ id, ...req }, transfer);
  });
}

/** The worker's side of a note. Each call resolves once the worker is done with it. */
export interface OpenNote {
  hear(samples: Float32Array<ArrayBuffer>, rate: number): Promise<void>;
  finish(): Promise<Heard>;
  drop(): void;
}

/** Start turning a note into text. Its model must be on this computer; MissingPack if not. */
export async function openNote(lang: SpeechLanguage): Promise<OpenNote> {
  const w = (worker ??= startWorker());
  const note = ++seq;
  const folder = (browser.runtime.getURL as (p: string) => string)("/tinyasr/");
  await ask(w, { method: "start", note, lang, folder });
  return {
    hear: async (samples, rate) => {
      await ask(w, { method: "hear", note, samples, rate }, [samples.buffer]);
    },
    finish: async () => (await ask(w, { method: "finish", note }))!,
    drop: () => void ask(w, { method: "drop", note }).catch(() => {}),
  };
}
