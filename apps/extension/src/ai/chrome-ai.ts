// Chrome's built-in on-device model (Gemini Nano) via the Prompt API.
// When present we use it for DRAFTING — it's GPU-accelerated by Chrome, runs off
// our main thread, and needs no ~0.7 GB download of our own. Speech-to-text still
// uses Whisper (Nano can't transcribe).

interface Expected {
  type: "text";
  languages: string[];
}

interface LanguageModelApi {
  availability(): Promise<"available" | "downloadable" | "downloading" | "unavailable">;
  create(options?: {
    initialPrompts?: { role: "system" | "user" | "assistant"; content: string }[];
    expectedInputs?: Expected[];
    expectedOutputs?: Expected[];
    signal?: AbortSignal;
  }): Promise<{
    prompt(
      input: string,
      options?: { responseConstraint?: unknown; signal?: AbortSignal },
    ): Promise<string>;
    destroy?: () => void;
  }>;
}

function lm(): LanguageModelApi | undefined {
  return (globalThis as unknown as { LanguageModel?: LanguageModelApi }).LanguageModel;
}

export type NanoStatus =
  | "available"
  | "downloadable"
  | "downloading"
  | "unavailable"
  | "unsupported";

let cached: NanoStatus | null = null;

/** Probe availability once and cache it. */
export async function probeNano(): Promise<NanoStatus> {
  const api = lm();
  if (!api?.availability) {
    cached = "unsupported";
    return cached;
  }
  try {
    cached = (await api.availability()) as NanoStatus;
  } catch {
    cached = "unsupported";
  }
  return cached;
}

/** Ready to draft right now (no further download needed). */
export function nanoUsable(): boolean {
  return cached === "available";
}

/** The languages Gemini Nano reads and writes (Chrome's Prompt API). */
const LANGUAGES = ["en", "ja", "es", "de", "fr"];

/** Whether Gemini Nano knows a language; one Speqify couldn't tell gets the benefit of doubt. */
export function nanoSpeaks(lang?: string): boolean {
  return !lang || LANGUAGES.includes(lang.toLowerCase().split("-")[0]!);
}

/** Ask Gemini Nano. `schema` holds it to that JSON, which closes its one weak spot for this
 *  task; Chrome versions without structured output ignore it and follow the prompt. */
export async function nanoGenerate(
  system: string,
  user: string,
  opts: {
    schema: object;
    /** The languages of the note and of the ticket, when known. */
    languages: { note?: string; ticket?: string };
    signal?: AbortSignal;
  },
): Promise<string> {
  const api = lm();
  if (!api) throw new Error("Chrome built-in AI is not available");
  const { note, ticket } = opts.languages;
  // Chrome refuses a session for a language the model doesn't know, so name only those it does.
  const known = (lang?: string) => (lang && nanoSpeaks(lang) ? lang : null);
  const text = (...langs: (string | null)[]): Expected[] => [
    { type: "text", languages: [...new Set(langs.filter((l) => l !== null))] },
  ];
  const session = await api.create({
    initialPrompts: [{ role: "system", content: system }],
    expectedInputs: text("en", known(note)),
    expectedOutputs: text(known(ticket) ?? known(note) ?? "en"),
    signal: opts.signal,
  });
  try {
    return await session.prompt(user, {
      responseConstraint: opts.schema,
      signal: opts.signal,
    });
  } finally {
    session.destroy?.();
  }
}
