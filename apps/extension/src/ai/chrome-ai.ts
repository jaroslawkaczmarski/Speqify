// Chrome's built-in on-device model (Gemini Nano) via the Prompt API.
// When present we use it for DRAFTING — it's GPU-accelerated by Chrome, runs off
// our main thread, and needs no ~0.7 GB download of our own. Speech-to-text still
// uses Whisper (Nano can't transcribe).

interface LanguageModelApi {
  availability(): Promise<"available" | "downloadable" | "downloading" | "unavailable">;
  create(options?: {
    initialPrompts?: { role: "system" | "user" | "assistant"; content: string }[];
    temperature?: number;
    topK?: number;
  }): Promise<{
    prompt(input: string, options?: { responseConstraint?: unknown }): Promise<string>;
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

// Mirrors buildDraftSystem's JSON contract. Passed as the Prompt API's
// `responseConstraint` so Gemini Nano returns schema-valid JSON instead of prose —
// closing its one weak spot for this task. Chrome builds without structured-output
// support ignore the option and fall back to prompt-guided JSON.
const DRAFT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["type", "title", "description", "labels"],
  properties: {
    type: { type: "string", enum: ["bug", "feature", "task", "improvement"] },
    title: { type: "string" },
    description: { type: "string" },
    labels: { type: "array", items: { type: "string" } },
  },
};

/** The draft schema; with the tracker's labels, `labels` may only hold the ones in the prompt. */
function draftSchema(labels?: readonly string[]) {
  if (!labels?.length) return DRAFT_SCHEMA;
  const allowed = { type: "string", enum: [...labels] };
  return {
    ...DRAFT_SCHEMA,
    properties: { ...DRAFT_SCHEMA.properties, labels: { type: "array", items: allowed } },
  };
}

export async function nanoGenerate(
  system: string,
  user: string,
  labels?: readonly string[],
): Promise<string> {
  const api = lm();
  if (!api) throw new Error("Chrome built-in AI is not available");
  const session = await api.create({
    initialPrompts: [{ role: "system", content: system }],
    temperature: 0.3,
    topK: 3,
  });
  try {
    return await session.prompt(user, { responseConstraint: draftSchema(labels) });
  } finally {
    session.destroy?.();
  }
}
