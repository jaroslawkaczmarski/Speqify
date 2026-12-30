// TinyASR (tinyasr/), run by the speech worker: starts the WebAssembly, loads a language's model
// and turns the sound of a note into words. It waits for its helper threads, so it can't run on a
// page's main thread.
import type { SpeechLanguage } from "./speech-packs";
import SpeechHelper from "./speech-helper?worker";
import { RATE, Resampler } from "./sound";
import {
  COUNT,
  DONE,
  FAILED,
  SPIN,
  STEP,
  doTasks,
  type Exports,
  type HelperStart,
} from "./speech-threads";

/** More threads than this make it no faster. */
const MOST_THREADS = 4;
const STACK = 1 << 20;

/** A module with one relaxed SIMD instruction, to see whether the browser knows them. */
const RELAXED = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 1, 253, 15,
  65, 2, 253, 15, 253, 128, 2, 11,
]);

/** The beam search's width: TinyASR's default, the most accurate one that is still quick. */
const BEAM = 4;
/** Silence put before every note. TinyASR can lose the first words of sound that starts in the
 *  middle of speech, which a recording does. */
const LEAD_S = 0.5;
/** With less speech than this, nobody meant to say anything. */
const SPOKEN_S = 0.5;

/** What was heard in a note. */
export interface Heard {
  text: string;
  /** Someone spoke. With no text, they probably spoke another language. */
  spoken: boolean;
}

/** One note, given piece by piece. */
export interface Note {
  hear(samples: Float32Array, rate: number): void;
  finish(): Heard;
  /** It isn't needed any more. */
  drop(): void;
}

export class SpeechEngine {
  private models = new Map<string, number>();
  /** How many notes are using each. */
  private open = new Map<string, number>();
  private vad: Uint8Array = new Uint8Array();

  private constructor(
    private readonly x: Exports,
    private readonly memory: WebAssembly.Memory,
    private readonly threads: number,
  ) {}

  /** `folder` is where the extension keeps the WebAssembly. */
  static async start(folder: string): Promise<SpeechEngine> {
    const compile = async (name: string) =>
      WebAssembly.compile(await (await fetch(`${folder}${name}.wasm`)).arrayBuffer());
    const relaxed = WebAssembly.validate(RELAXED);
    // Half the threads the processor has: the rest are usually second threads of the same cores.
    const threads = Math.min(MOST_THREADS, navigator.hardwareConcurrency >> 1);
    if (relaxed && threads > 1 && globalThis.crossOriginIsolated) {
      try {
        return await SpeechEngine.withThreads(await compile("tinyasr-threads"), threads);
      } catch (e) {
        console.warn("[speqify] The speech model runs on one thread:", e);
      }
    }
    const module = await compile(relaxed ? "tinyasr-relaxed" : "tinyasr");
    const x = (await WebAssembly.instantiate(module, {})).exports as unknown as Exports;
    return new SpeechEngine(x, x.memory, 1);
  }

  private static async withThreads(module: WebAssembly.Module, threads: number) {
    // The limits the module was built with (tinyasr/build.sh).
    const memory = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true });
    const control = new Int32Array(new SharedArrayBuffer(7 * 4));
    const helpers: Worker[] = [];
    const parallel_for = (n: number, task: number, ctx: number) => {
      control.set([n, 0, 0, task, ctx], COUNT);
      Atomics.add(control, STEP, 1);
      Atomics.notify(control, STEP);
      doTasks(control, x);
      // Every helper reports once per step: `ctx` is gone when this returns.
      for (let k = 0, done; (done = Atomics.load(control, DONE)) < helpers.length; k++)
        if (k > SPIN) Atomics.wait(control, DONE, done, 1);
      if (Atomics.load(control, FAILED)) throw new Error("A thread of the speech model failed");
    };
    const instance = await WebAssembly.instantiate(module, { env: { memory, parallel_for } });
    const x = instance.exports as unknown as Exports;
    try {
      await Promise.all(
        Array.from({ length: threads - 1 }, () => {
          const helper = new SpeechHelper();
          helpers.push(helper);
          return new Promise((resolve, reject) => {
            helper.onmessage = resolve;
            helper.onerror = (e) => reject(new Error(e.message || "a helper didn’t start"));
            setTimeout(() => reject(new Error("a helper didn’t start in time")), 10_000);
            helper.postMessage({
              module,
              memory,
              control,
              stack: x.speqify_alloc(STACK) + STACK,
              tls: x.speqify_alloc(x.__tls_size.value as number),
            } satisfies HelperStart);
          });
        }),
      );
    } catch (e) {
      for (const helper of helpers) helper.terminate();
      throw e;
    }
    return new SpeechEngine(x, memory, threads);
  }

  has(pack: string): boolean {
    return this.models.has(pack);
  }

  /** Load a pack, in place of the ones no note is using. */
  load(pack: string, asr: Uint8Array, vad: Uint8Array): void {
    for (const [id, model] of this.models)
      if (!this.open.get(id)) {
        this.x.tinyasr_free(model);
        this.models.delete(id);
      }
    this.vad = vad;
    const model = this.using([asr, vad], ([a, v]) =>
      this.orFail((err, len) => this.x.tinyasr_load(a!, asr.length, v!, vad.length, err, len)),
    );
    if (this.threads > 1)
      this.x.tinyasr_set_parallel_for(model, this.x.speqify_parallel_for(), 0, this.threads);
    this.models.set(pack, model);
  }

  /** Start a note in a language whose pack is loaded. */
  note({ engine, pack }: SpeechLanguage): Note {
    const { x, vad } = this;
    const file = this.using([new TextEncoder().encode(`${engine}\0`)], ([lang]) =>
      this.orFail((err, len) => x.tinyasr_file_new(this.models.get(pack)!, lang!, BEAM, err, len)),
    );
    const ear = this.using([vad], ([v]) => x.speqify_ear_new(v!, vad.length));
    this.open.set(pack, (this.open.get(pack) ?? 0) + 1);

    let text = "";
    const read = () => {
      for (let at; (at = x.tinyasr_file_next(file)); )
        // `join`: written without a space before it, as Chinese characters are.
        for (const word of JSON.parse(this.text(at)) as { text: string; join?: boolean }[])
          text += (word.join ? "" : " ") + word.text;
    };
    const push = (pcm: Float32Array) => {
      const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
      this.using([bytes], ([at]) => {
        x.tinyasr_file_push(file, at!, pcm.length);
        x.speqify_ear_hear(ear, at!, pcm.length);
      });
      read();
    };
    const drop = () => {
      x.tinyasr_file_free(file);
      this.open.set(pack, this.open.get(pack)! - 1);
      return x.speqify_ear_free(ear);
    };

    let resampler: Resampler | null = null;
    push(new Float32Array(LEAD_S * RATE));
    return {
      hear: (samples, rate) => push((resampler ??= new Resampler(rate)).add(samples)),
      finish: () => {
        if (resampler) push(resampler.end());
        x.tinyasr_file_finish(file);
        read();
        // The Japanese model doesn't know that 。 ends a sentence, so TinyASR adds a full stop to it.
        text = text.replace(/([。？！])\./g, "$1").replace(/\s+/g, " ");
        return { text: text.trim(), spoken: drop() >= SPOKEN_S };
      },
      drop: () => void drop(),
    };
  }

  /** Copy bytes into the WebAssembly's memory for as long as `use` runs. When it throws, they stay:
   *  this engine is over then (speech.ts), and its allocator may be stuck. */
  private using<T>(parts: Uint8Array[], use: (at: number[]) => T): T {
    const at = parts.map((p) => {
      const to = this.x.speqify_alloc(p.length);
      new Uint8Array(this.memory.buffer).set(p, to);
      return to;
    });
    const result = use(at);
    at.forEach((p, i) => this.x.speqify_dealloc(p, parts[i]!.length));
    return result;
  }

  /** Call something that returns 0 and writes why when it fails. */
  private orFail(call: (err: number, len: number) => number): number {
    return this.using([new Uint8Array(256)], ([err]) => {
      const result = call(err!, 256);
      if (!result) throw new Error(`The speech model failed: ${this.text(err!)}`);
      return result;
    });
  }

  private text(at: number): string {
    const memory = new Uint8Array(this.memory.buffer);
    // A copy: TextDecoder doesn't read shared memory.
    return new TextDecoder().decode(memory.slice(at, memory.indexOf(0, at)));
  }
}
