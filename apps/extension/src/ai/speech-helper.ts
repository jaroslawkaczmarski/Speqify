// A helper thread of the speech engine: the same WebAssembly on the same memory, with a stack and
// thread-local storage of its own. It does its share of every step, and sleeps in between.
import { DONE, SPIN, STEP, doTasks, type Exports, type HelperStart } from "./speech-threads";

const ctx = globalThis as unknown as {
  onmessage: ((e: MessageEvent<HelperStart>) => void) | null;
  postMessage: (msg: unknown) => void;
};

ctx.onmessage = ({ data: { module, memory, control, stack, tls } }) => {
  const parallel_for = () => {
    throw new Error("a step inside a step");
  };
  const { exports } = new WebAssembly.Instance(module, { env: { memory, parallel_for } });
  const x = exports as unknown as Exports;
  x.__stack_pointer.value = stack;
  x.__wasm_init_tls(tls);
  ctx.postMessage("ready");
  for (let seen = 0; ; ) {
    for (let k = 0; Atomics.load(control, STEP) === seen; k++)
      if (k > SPIN) Atomics.wait(control, STEP, seen);
    seen = Atomics.load(control, STEP);
    doTasks(control, x);
    Atomics.add(control, DONE, 1);
    Atomics.notify(control, DONE);
  }
};
