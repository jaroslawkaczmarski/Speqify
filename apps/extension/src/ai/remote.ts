import { extFromMime, isSafeEndpoint } from "@speqify/core";
import type { RemoteEndpoint } from "@/store";
import type { Transcript } from "./engine";

function base(cfg: RemoteEndpoint): string {
  const url = cfg.endpoint.trim().replace(/\/$/, "");
  if (!isSafeEndpoint(url)) {
    throw new Error(`Refusing to send your API key to a non-HTTPS endpoint: ${url || "(empty)"}`);
  }
  return url;
}

/** The error for a failed request. A model server on this computer that answers 403 is almost
 *  always Ollama refusing the extension's origin, which it allows only when told to. */
function failure(what: string, res: Response): Error {
  const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(res.url);
  const hint =
    res.status === 403 && local
      ? " The local server turned Speqify away. Ollama only accepts browser extensions when it is started with OLLAMA_ORIGINS=chrome-extension://*,moz-extension://*."
      : "";
  return new Error(`${what}: ${res.status} ${res.statusText}.${hint}`);
}

function authHeaders(cfg: RemoteEndpoint): Record<string, string> {
  return cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {};
}

/** OpenAI-compatible /audio/transcriptions (Whisper). The language is known only when the user
 *  picked one: the plain JSON response, the one every compatible server supports, doesn't say. */
export async function remoteTranscribe(
  cfg: RemoteEndpoint,
  audio: Blob,
  lang?: string,
): Promise<Transcript> {
  const model = cfg.model.trim();
  if (!model) {
    throw new Error(
      "No transcription model set for this endpoint (audio → text not supported here).",
    );
  }
  const ext = extFromMime(audio.type, "webm");
  const form = new FormData();
  form.append("file", audio, `audio.${ext}`);
  form.append("model", model);
  if (lang && lang !== "auto") form.append("language", lang);
  const res = await fetch(`${base(cfg)}/audio/transcriptions`, {
    method: "POST",
    headers: authHeaders(cfg),
    body: form,
  });
  if (!res.ok) throw failure("Transcription failed", res);
  const data = (await res.json()) as { text?: string };
  return { text: data.text ?? "", lang: lang && lang !== "auto" ? lang : undefined };
}

/** OpenAI-compatible /chat/completions. */
export async function remoteChat(
  cfg: RemoteEndpoint,
  system: string,
  user: string,
): Promise<string> {
  const res = await fetch(`${base(cfg)}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", ...authHeaders(cfg) },
    body: JSON.stringify({
      model: cfg.model,
      temperature: 0.3,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      response_format: { type: "json_object" },
    }),
  });
  if (!res.ok) throw failure("AI request failed", res);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return data.choices?.[0]?.message?.content ?? "";
}
