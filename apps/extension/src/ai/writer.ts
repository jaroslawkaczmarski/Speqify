// The downloaded drafting model (Qwen3) at work: it reads the prompt, the part that doesn't depend
// on the note while the user is still talking, and writes the answer. Used by engine.ts and, in
// Node, by the drafting check (e2e/draft-quality.spec.ts).
import * as transformers from "@huggingface/transformers";
import { parsePartialObject } from "@speqify/core";

export type TextPipeline = transformers.TextGenerationPipeline;

/** The most new tokens a draft may take. With the early stop, drafts in the drafting check take
 *  70–170, Polish and German ones the most. */
export const DRAFT_TOKENS = 300;

/** How many tokens of a prompt are read in one go. On a processor that takes about a second, and
 *  nothing else can use the models meanwhile: neither a Cancel nor the note's transcription. */
const READ_TOKENS = 64;

export interface GenerateOptions {
  /** Stop as soon as the answer is a JSON object holding all of these keys. Small models
   *  write the keys asked for and then keep inventing more until the token budget runs out,
   *  which on a CPU costs minutes and cuts the object off unclosed. */
  stopAfterKeys?: string[];
}

export interface GenerateHooks {
  /** The answer so far, each time it grows. */
  onText?: (text: string) => void;
  /** Stops the model within about a token. */
  signal?: AbortSignal;
}

/** Tokens the model has read, and the state (its key-value cache) they left it in. */
interface Read {
  ids: bigint[];
  state: Record<string, transformers.Tensor>;
}
const NOTHING: Read = { ids: [], state: {} };

/** Let waiting messages in. Between two steps of a model on the processor the worker otherwise
 *  only runs promise callbacks, so a Cancel would be heard once the whole answer is written. */
const nextTask = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });

/** Strip a reasoning block, closed or still being written, so only the answer is left. */
const withoutThinking = (text: string) => text.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim();

export class Writer {
  /** The start of the prompt, read in advance. Kept for the next capture too. */
  private ahead = NOTHING;
  /** The first run on the GPU is over, and with it the slow one. */
  private compiled = false;
  private preparing: AbortController | null = null;
  /** One piece of work at a time: a cancelled draft ends before the next begins. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly pipe: TextPipeline,
    private readonly how: {
      /** Runs on WebGPU, where reading takes no time but the first run compiles the shaders. */
      gpu?: boolean;
      /** The 8-bit build ignores "/no_think": it needs an empty reasoning block to go on from. */
      emptyThinking?: boolean;
    } = {},
  ) {
    const { model } = pipe;
    const forward = model.forward.bind(model);
    model.forward = async (inputs) => {
      await nextTask();
      return forward(inputs);
    };
  }

  /** Get ready to write with (roughly) this system prompt, for as long as nobody needs the model.
   *  What turns out different in the real prompt is read again then. */
  async prepare(system: string): Promise<void> {
    if (this.preparing) return;
    const { signal } = (this.preparing = new AbortController());
    await this.inTurn(async () => {
      try {
        if (!this.how.gpu) {
          const ids = this.promptIds(system, "a");
          const known = ids.slice(0, sameStart(ids, this.promptIds(system, "b")));
          await this.read(known, startOf(this.ahead, known), signal, (r) => (this.ahead = r));
        } else if (!this.compiled) {
          await this.generate(this.promptIds(system, ""), NOTHING, 2);
          this.compiled = true;
        }
      } finally {
        this.preparing = null;
      }
    });
  }

  /** Write the answer to a prompt. */
  async write(
    system: string,
    user: string,
    { stopAfterKeys: keys = [] }: GenerateOptions = {},
    { onText, signal }: GenerateHooks = {},
  ): Promise<string> {
    this.preparing?.abort();
    return this.inTurn(async () => {
      signal?.throwIfAborted();
      const ids = this.promptIds(system, user);
      const read = this.how.gpu ? NOTHING : await this.read(ids, startOf(this.ahead, ids), signal);
      signal?.throwIfAborted();
      const stop = new transformers.InterruptableStoppingCriteria();
      const interrupt = () => stop.interrupt();
      signal?.addEventListener("abort", interrupt, { once: true });
      let answer = "";
      const streamer = new transformers.TextStreamer(this.pipe.tokenizer, {
        skip_prompt: true,
        callback_function: (text: string) => {
          answer += text;
          onText?.(withoutThinking(answer));
          const obj = keys.length ? parsePartialObject(answer) : null;
          if (obj && keys.every((k) => k in obj)) stop.interrupt();
        },
      });
      try {
        const { sequences } = await this.generate(ids, read, DRAFT_TOKENS, { streamer, stop });
        signal?.throwIfAborted();
        const written = sequences.slice(null, [ids.length, sequences.dims[1]!]);
        return withoutThinking(
          this.pipe.tokenizer.batch_decode(written, { skip_special_tokens: true })[0] ?? "",
        );
      } finally {
        signal?.removeEventListener("abort", interrupt);
      }
    });
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const done = this.queue.then(work);
    this.queue = done.catch(() => {});
    return done;
  }

  private promptIds(system: string, user: string): bigint[] {
    const { tokenizer } = this.pipe;
    const text = tokenizer.apply_chat_template(
      [
        { role: "system", content: system },
        // "/no_think" keeps Qwen3 out of its default-on reasoning mode, which would
        // otherwise spend the token budget emitting <think> tokens instead of the ticket.
        { role: "user", content: `${user}\n/no_think` },
      ],
      {
        tokenize: false,
        add_generation_prompt: true,
        ...(this.how.emptyThinking ? { enable_thinking: false } : {}),
      },
    ) as string;
    const { input_ids } = tokenizer(text, { add_special_tokens: false }) as {
      input_ids: transformers.Tensor;
    };
    return Array.from(input_ids.data as BigInt64Array);
  }

  /** Read `ids`, all but the last one, on top of what's already read of them. */
  private async read(
    ids: bigint[],
    from: Read,
    signal?: AbortSignal,
    keep?: (read: Read) => void,
  ): Promise<Read> {
    let read = from;
    // The last token is left for whoever goes on from here: `generate` needs one to start from.
    while (read.ids.length < ids.length - 1) {
      await nextTask();
      if (signal?.aborted) break;
      const upTo = ids.slice(0, Math.min(ids.length - 1, read.ids.length + READ_TOKENS));
      read = { ids: upTo, state: (await this.generate(upTo, read, 1)).state };
      keep?.(read);
    }
    return read;
  }

  private async generate(
    ids: bigint[],
    read: Read,
    max_new_tokens: number,
    { streamer, stop }: { streamer?: unknown; stop?: transformers.StoppingCriteria } = {},
  ) {
    const row = (data: bigint[]) =>
      new transformers.Tensor("int64", BigInt64Array.from(data), [1, data.length]);
    const { sequences, past_key_values } = (await this.pipe.model.generate({
      input_ids: row(ids),
      attention_mask: row(ids.map(() => 1n)),
      // `generate` adds to the cache it's given, so it gets one of its own.
      ...(read.ids.length ? { past_key_values: new transformers.DynamicCache(read.state) } : {}),
      max_new_tokens,
      do_sample: false, // the same note gives the same draft
      return_dict_in_generate: true,
      streamer,
      stopping_criteria: stop,
    } as never)) as unknown as {
      sequences: transformers.Tensor;
      past_key_values: transformers.DynamicCache;
    };
    // Nothing goes on from a state on the GPU, whose memory isn't freed by itself.
    if (this.how.gpu) await past_key_values.dispose();
    return { sequences, state: { ...past_key_values } as Read["state"] };
  }
}

/** How many tokens two prompts have in common at the start. */
function sameStart(a: bigint[], b: bigint[]): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/** The part of what's been read that `ids` starts with too. */
function startOf({ ids: read, state }: Read, ids: bigint[]): Read {
  const same = Math.min(sameStart(read, ids), ids.length - 1); // see `read`
  if (same === read.length) return { ids: read, state };
  if (!same) return NOTHING;
  // The state after a token depends only on the tokens before it, so cutting off the rest gives
  // what reading just this part would have.
  const cut = Object.entries(state).map(([name, tensor]) => {
    const [batch, heads, length, size] = tensor.dims as [number, number, number, number];
    const from = tensor.data as Float32Array;
    const to = new Float32Array(batch * heads * same * size);
    for (let h = 0; h < batch * heads; h++)
      to.set(from.subarray(h * length * size, (h * length + same) * size), h * same * size);
    return [name, new transformers.Tensor(tensor.type, to, [batch, heads, same, size])] as const;
  });
  return { ids: read.slice(0, same), state: Object.fromEntries(cut) };
}
