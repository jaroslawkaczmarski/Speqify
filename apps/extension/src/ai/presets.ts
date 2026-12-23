import type { RemoteEndpoint } from "@/store";

// The servers and APIs Settings → Voice & AI offers, with the model each starts with: the one
// place model ids are written down. Voice needs an OpenAI-compatible /audio/transcriptions, the
// writer /chat/completions.

export interface Preset {
  id: string;
  name: string;
  url: string;
  model: string;
}

/** Whatever address and model the user types. */
export const OTHER: Preset = { id: "custom", name: "Other", url: "", model: "" };

export const VOICE_SERVERS: Preset[] = [
  {
    id: "speaches",
    name: "Speaches",
    url: "http://localhost:8000/v1",
    model: "Systran/faster-whisper-large-v3",
  },
  { id: "localai", name: "LocalAI", url: "http://localhost:8080/v1", model: "whisper-1" },
  { id: "whispercpp", name: "whisper.cpp", url: "http://127.0.0.1:8080/v1", model: "whisper-1" },
  OTHER,
];

export const VOICE_CLOUDS: Preset[] = [
  { id: "openai", name: "OpenAI", url: "https://api.openai.com/v1", model: "gpt-transcribe" },
  OTHER,
];

export const DRAFT_SERVERS: Preset[] = [
  { id: "ollama", name: "Ollama", url: "http://localhost:11434/v1", model: "llama3.1" },
  // LM Studio's model is whatever the user has loaded.
  { id: "lmstudio", name: "LM Studio", url: "http://localhost:1234/v1", model: "" },
  OTHER,
];

export const DRAFT_CLOUDS: Preset[] = [
  {
    id: "openrouter",
    name: "OpenRouter",
    url: "https://openrouter.ai/api/v1",
    // OpenRouter's alias for the newest Claude Haiku, so it doesn't retire with a version.
    model: "~anthropic/claude-haiku-latest",
  },
  { id: "openai", name: "OpenAI", url: "https://api.openai.com/v1", model: "gpt-6-luna" },
  OTHER,
];

/** The first preset of a list, as the endpoint a new install starts with. */
export function startingEndpoint(presets: Preset[]): RemoteEndpoint {
  const { id, url, model } = presets[0]!;
  return { preset: id, endpoint: url, apiKey: "", model };
}

/** Models Speqify used to suggest that their provider has shut down, or shuts down in January
 *  or February 2027, and what replaces them there. Only at that provider: "whisper-1" is also
 *  what people call the model on their own server. */
const RETIRED: Record<string, Record<string, string>> = {
  "api.openai.com": {
    "gpt-4o-mini": "gpt-6-luna",
    "whisper-1": "gpt-transcribe",
    "gpt-4o-transcribe": "gpt-transcribe",
    "gpt-4o-mini-transcribe": "gpt-transcribe",
  },
  "openrouter.ai": {
    "anthropic/claude-3.5-haiku": "~anthropic/claude-haiku-latest",
  },
};

/** The endpoint with its model replaced if the provider retired it. */
export function withLivingModel(r: RemoteEndpoint): RemoteEndpoint {
  let host: string;
  try {
    host = new URL(r.endpoint.trim()).hostname;
  } catch {
    return r;
  }
  const model = RETIRED[host]?.[r.model.trim()];
  return model ? { ...r, model } : r;
}
