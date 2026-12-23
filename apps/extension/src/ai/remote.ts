import { extFromMime, isLocalEndpoint, isSafeEndpoint } from "@speqify/core";
import type { RemoteEndpoint } from "@/store";
import type { Transcript } from "./engine";

/** Call an OpenAI-compatible API. An answer that isn't OK is returned, not thrown. */
async function call(
  what: string,
  cfg: RemoteEndpoint,
  path: string,
  init: RequestInit,
): Promise<Response> {
  const url = cfg.endpoint.trim().replace(/\/$/, "");
  if (!isSafeEndpoint(url)) {
    throw new Error(`Refusing to send your API key to a non-HTTPS endpoint: ${url || "(empty)"}`);
  }
  const key = cfg.apiKey.trim();
  try {
    return await fetch(`${url}${path}`, {
      method: "POST",
      ...init,
      headers: { ...init.headers, ...(key ? { authorization: `Bearer ${key}` } : {}) },
    });
  } catch (e) {
    if (init.signal?.aborted) throw e;
    throw new Error(
      `${what}: Speqify couldn't reach ${new URL(url).host}.${isLocalEndpoint(url) ? " Is the server running?" : ""}`,
      { cause: e },
    );
  }
}

/** The error for a refused request, with the server's own reason. */
async function failure(what: string, res: Response): Promise<Error> {
  // A server on this computer that answers 403 is almost always Ollama refusing the extension's
  // origin, which it allows only when told to.
  const hint =
    res.status === 403 && isLocalEndpoint(res.url)
      ? " The local server turned Speqify away. Ollama only accepts browser extensions when it is started with OLLAMA_ORIGINS=chrome-extension://*,moz-extension://*."
      : "";
  const status = `${res.status} ${res.statusText}`.trim();
  const reason = reasonIn(await res.text().catch(() => ""));
  return new Error(`${what} (${status})${reason ? `: ${reason}` : "."}${hint}`);
}

/** What a server says went wrong: OpenAI's `error.message`, or one of the other usual places. */
function reasonIn(body: string): string {
  type Body = { error?: { message?: string } | string; message?: string; detail?: unknown };
  let reason: unknown = body;
  try {
    const { error, message, detail } = JSON.parse(body) as Body;
    reason = (typeof error === "string" ? error : error?.message) ?? message ?? detail ?? body;
  } catch {
    if (/^\s*</.test(body)) return ""; // an HTML error page
  }
  const text = (typeof reason === "string" ? reason : JSON.stringify(reason)).trim();
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

/** OpenAI-compatible /audio/transcriptions. The language is known only when the user picked one:
 *  the plain JSON response, the one every compatible server supports, doesn't say. */
export async function remoteTranscribe(
  cfg: RemoteEndpoint,
  audio: Blob,
  lang?: string,
  signal?: AbortSignal,
): Promise<Transcript> {
  const model = cfg.model.trim();
  const spoken = lang && lang !== "auto" ? lang : undefined;
  const form = new FormData();
  form.append("file", audio, `audio.${extFromMime(audio.type, "webm")}`);
  form.append("model", model);
  // OpenAI's gpt-transcribe takes a list of languages and refuses the single one that every
  // other model and server knows.
  if (spoken) form.append(model.startsWith("gpt-transcribe") ? "languages[]" : "language", spoken);
  const what = "Your voice note wasn't transcribed";
  const res = await call(what, cfg, "/audio/transcriptions", { body: form, signal });
  if (!res.ok) throw await failure(what, res);
  const data = (await res.json()) as { text?: string };
  return { text: data.text ?? "", lang: spoken };
}

export interface ChatRequest {
  system: string;
  user: string;
  /** The JSON the answer must be. */
  schema: object;
  /** Pictures as data URLs. */
  pictures?: string[];
  signal?: AbortSignal;
}

/** OpenAI-compatible /chat/completions. */
export async function remoteChat(cfg: RemoteEndpoint, req: ChatRequest): Promise<string> {
  const what = "The issue wasn't drafted";
  const pictures = req.pictures ?? [];
  const ask = (withSchema: boolean, withPictures: boolean) =>
    call(what, cfg, "/chat/completions", {
      headers: { "content-type": "application/json" },
      signal: req.signal,
      // No temperature: the newer models refuse it.
      body: JSON.stringify({
        model: cfg.model.trim(),
        messages: [
          { role: "system", content: req.system },
          {
            role: "user",
            content: withPictures
              ? [
                  { type: "text", text: req.user },
                  ...pictures.map((url) => ({ type: "image_url", image_url: { url } })),
                ]
              : req.user,
          },
        ],
        ...(withSchema
          ? {
              response_format: {
                type: "json_schema",
                json_schema: { name: "ticket", strict: true, schema: req.schema },
              },
            }
          : {}),
      }),
    });

  // Servers and models that can't be held to a schema refuse the request. The prompt asks for
  // the same JSON, so ask again without it.
  const answer = async (withPictures: boolean) => {
    const res = await ask(true, withPictures);
    return refusesInput(res) ? ask(false, withPictures) : res;
  };
  let res = await answer(pictures.length > 0);
  if (pictures.length && failsOnPictures(res)) {
    console.warn(
      "[speqify] The model may not take pictures; asking without them.",
      await failure(what, res),
    );
    res = await answer(false);
  }
  if (!res.ok) throw await failure(what, res);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return data.choices?.[0]?.message?.content ?? "";
}

/** The server understood the request but not everything in it. (OpenRouter answers 404 when no
 *  provider of the model takes pictures.) */
const refusesInput = (res: Response) => [400, 404, 422].includes(res.status);

/** What servers answer to pictures their model can't see, or that are too big for them. There is
 *  no agreed answer: llama.cpp's is a 500. */
const failsOnPictures = (res: Response) =>
  refusesInput(res) || res.status === 413 || res.status === 415 || res.status >= 500;
