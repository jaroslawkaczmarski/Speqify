// What the speech engine and its helper threads (speech-helper.ts) share.

/** What tinyasr/src/lib.rs and TinyASR's C API (tinyasr.h) export. Pointers are numbers. */
export interface Exports {
  memory: WebAssembly.Memory;
  speqify_alloc(bytes: number): number;
  speqify_dealloc(at: number, bytes: number): void;
  speqify_task(task: number, ctx: number, i: number): void;
  speqify_parallel_for(): number;
  speqify_ear_new(vad: number, vadLen: number): number;
  speqify_ear_hear(ear: number, pcm: number, samples: number): void;
  speqify_ear_free(ear: number): number;
  tinyasr_load(
    asr: number,
    asrLen: number,
    vad: number,
    vadLen: number,
    err: number,
    errLen: number,
  ): number;
  tinyasr_free(model: number): void;
  tinyasr_set_parallel_for(model: number, fn: number, user: number, threads: number): void;
  tinyasr_file_new(model: number, lang: number, beam: number, err: number, errLen: number): number;
  tinyasr_file_push(file: number, pcm: number, samples: number): void;
  tinyasr_file_next(file: number): number;
  tinyasr_file_finish(file: number): void;
  tinyasr_file_free(file: number): void;
  __stack_pointer: WebAssembly.Global;
  __tls_size: WebAssembly.Global;
  __wasm_init_tls(at: number): void;
}

/** What a helper thread needs to join in. */
export interface HelperStart {
  module: WebAssembly.Module;
  memory: WebAssembly.Memory;
  control: Int32Array;
  /** The top of its stack, and its thread-local storage. */
  stack: number;
  tls: number;
}

/** The numbers the threads share about the step they are working on. */
export const STEP = 0;
export const COUNT = 1;
export const NEXT = 2;
export const DONE = 3;
export const TASK = 4;
export const CTX = 5;
/** Set when a helper couldn't do its share. */
export const FAILED = 6;
/** How many times a thread looks for work before it goes to sleep: the next step usually comes
 *  within microseconds. */
export const SPIN = 2000;

/** Do tasks of the current step until none is left. */
export function doTasks(control: Int32Array, x: Exports): void {
  const [n, task, ctx] = [control[COUNT]!, control[TASK]!, control[CTX]!];
  for (let i; (i = Atomics.add(control, NEXT, 1)) < n; ) x.speqify_task(task, ctx, i);
}
