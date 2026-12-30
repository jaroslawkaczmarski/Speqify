import {
  isLocalEndpoint,
  isSafeEndpoint,
  type CaptureContext,
  type Ticket,
  type TicketType,
} from "@speqify/core";
import { draftEndpoint, type AiConfig, type RemoteEndpoint } from "@/store";
import {
  DRAFT_KEYS,
  PROMPT_LABELS,
  buildDraftSystem,
  buildDraftUser,
  draftSchema,
  draftSoFar,
  promptLabels,
  ticketFromAnswer,
  type DraftOptions,
  type DraftSoFar,
} from "./prompt";
import { LiveTranscript, type Transcript } from "./live";
import { loadLocal, localGenerate, localPrepare } from "./local";
import { localModel, writerDownloaded } from "./models";
import { nanoGenerate, nanoSpeaks, nanoUsable, probeNano } from "./chrome-ai";
import { remoteChat } from "./remote";
import { nameOf, speechLanguage, type SpeechLanguage } from "./speech-packs";
import { RATE, soundOf } from "./sound";

export type { LoadProgress } from "./local";
export type { Transcript } from "./live";
export type { DraftSoFar } from "./prompt";
export { loadLocal, requestPersistentStorage } from "./local";

/** A remote endpoint can run once it has a URL + model and either a key or is localhost. */
function remoteUsable(r: RemoteEndpoint): boolean {
  if (!r.endpoint.trim() || !r.model.trim() || !isSafeEndpoint(r.endpoint)) return false;
  // A key is required unless talking to a local model server (localhost).
  return Boolean(r.apiKey.trim() || isLocalEndpoint(r.endpoint));
}

/** The language the user speaks, when its speech model is on this computer. */
function heardLanguage(ai: AiConfig): SpeechLanguage | null {
  const lang = speechLanguage(ai.voiceLang);
  return lang && ai.speechPacks.includes(lang.pack) ? lang : null;
}

/** Can a voice note be turned into text? */
export const transcribeReady = (ai: AiConfig): boolean => heardLanguage(ai) !== null;

/** Can the configured writer draft an issue? The user's agent drafts on its own, later, so a capture never waits for it. */
export function draftReady(ai: AiConfig): boolean {
  if (ai.draftWriter === "agent") return true;
  const remote = draftEndpoint(ai);
  if (remote) return remoteUsable(remote);
  return writerDownloaded(ai) || (ai.browserWriter !== "qwen" && nanoUsable());
}

/** Which of the two models in the browser writes an issue from a note in `noteLang`. */
function browserWriter(ai: AiConfig, noteLang?: string): "nano" | "qwen" {
  if (!nanoUsable() || ai.browserWriter === "qwen") return "qwen";
  if (ai.browserWriter === "nano" || !writerDownloaded(ai)) return "nano";
  const ticketLang = targetLanguage(ai) ?? noteLang;
  return nanoSpeaks(noteLang) && nanoSpeaks(ticketLang) ? "nano" : "qwen";
}

/** The language the user wants issues in, or undefined for the note's own. */
const targetLanguage = (ai: AiConfig) =>
  ["", "off", "auto"].includes(ai.translateTo) ? undefined : ai.translateTo;

/** Load the downloaded drafting model while the user is still talking, if this capture will need
 *  it, and have it read the part of its prompt that is known already: it takes seconds, which would
 *  otherwise pass after Stop. `labels` are the tracker's, when the draft is to pick from them. */
export function warmUp(ai: AiConfig, labels: Promise<string[] | undefined>): void {
  const spoken = heardLanguage(ai)?.code;
  if (!spoken || ai.draftWriter !== "browser" || !writerDownloaded(ai)) return;
  if (browserWriter(ai, spoken) !== "qwen") return;
  const load = async () => {
    await loadLocal(localModel(ai), undefined, { recording: true });
    const offered = await labels;
    await localPrepare(
      buildDraftSystem({
        translateTo: ai.translateTo,
        noteLang: spoken,
        autoLabels: ai.autoLabels,
        // Out of more labels than this, the note decides which ones the model sees.
        labels: offered && offered.length > PROMPT_LABELS ? [] : offered,
        brief: true,
      }),
    );
  };
  // The same load runs again when it's needed, and says what's wrong then.
  load().catch((e: unknown) => console.warn("[speqify] Couldn't load the drafting model early", e));
}

/** Turns a note into text while it's being recorded, when the speech model is there. */
export function listen(ai: AiConfig): LiveTranscript | null {
  const lang = heardLanguage(ai);
  return lang && new LiveTranscript(lang);
}

/** Both halves ready — drives the "set up AI" banner on the capture screen. */
export function aiReady(ai: AiConfig): boolean {
  return transcribeReady(ai) && draftReady(ai);
}

export function aiReason(ai: AiConfig): string | null {
  if (aiReady(ai)) return null;
  if (!transcribeReady(ai)) {
    const lang = speechLanguage(ai.voiceLang);
    if (!lang)
      return `Speqify can’t turn ${nameOf(navigator.language.split("-")[0]!)} into text yet. Type your notes, or choose another language you speak in Settings → Voice & AI.`;
    switch (ai.voiceBefore) {
      case "whisper":
        return `Speqify has a new speech model. Check that you speak ${lang.name} and download it in Settings → Voice & AI: your voice notes aren’t transcribed until then.`;
      case "remote":
        return `Speqify now turns your voice into text on this computer, no longer through a server or an API. Check that you speak ${lang.name} and download its model in Settings → Voice & AI: your voice notes aren’t transcribed until then.`;
      default:
        return `Download the ${lang.name} speech model in Settings → Voice & AI so your recording can be transcribed.`;
    }
  }
  // Transcription is set up, drafting isn't.
  switch (ai.draftWriter) {
    case "localServer":
      return "Add your model server's address and model in Settings → Voice & AI.";
    case "cloud":
      return "Add your AI (drafting) API endpoint, key and model in Settings → Voice & AI.";
    default:
      return ai.browserWriter === "qwen"
        ? "Download the local AI drafting model in Settings → Voice & AI."
        : "Set up the AI drafting model in Settings → Voice & AI — enable Chrome's Gemini Nano or download the local model.";
  }
}

/** Settle as soon as `signal` aborts, for work that takes a while to stop or can't be stopped (a
 *  model running on this computer): its result is then ignored. */
async function until<T>(signal: AbortSignal | undefined, work: Promise<T>): Promise<T> {
  signal?.throwIfAborted();
  if (!signal) return work;
  let stop = () => {};
  const aborted = new Promise<never>((_, reject) => {
    stop = () => reject(signal.reason as Error);
    signal.addEventListener("abort", stop, { once: true });
  });
  try {
    return await Promise.race([work, aborted]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

/** Transcribe recorded audio. The text is "" when there's no audio or no speech model. */
export async function transcribeAudio(
  ai: AiConfig,
  audio: Blob | null,
  signal?: AbortSignal,
): Promise<Transcript> {
  // The user downloads the model in Settings; it never downloads here.
  if (!audio || !transcribeReady(ai)) return { text: "" };
  // Let real failures (a sound that can't be read, a model that isn't there) throw so the caller
  // can say so; "" text here means nothing was understood.
  const sound = await soundOf(audio);
  signal?.throwIfAborted();
  const note = listen(ai)!;
  signal?.addEventListener("abort", () => note.cancel(), { once: true });
  for (let at = 0; at < sound.length; at += RATE) note.hear(sound.slice(at, at + RATE), RATE);
  return (await until(signal, note.finish())) ?? { text: "" };
}

/** What to say when the user spoke and the speech model understood nothing. */
export function notUnderstood({ text, spoken, lang }: Transcript): string | null {
  if (text.trim() || !spoken || !lang) return null;
  const expected = speechLanguage(lang)?.name ?? lang;
  return `Speqify heard you, but it expected ${expected} and couldn’t make out any. If you spoke another language, choose it in Settings → Voice & AI`;
}

export interface DraftInput {
  context?: CaptureContext;
  templates?: Partial<Record<TicketType, string>>;
  /** The tracker's own labels; undefined when no tracker is connected. */
  labels?: readonly string[];
  /** Pictures of the page as data URLs, asked for only when the user lets the writer see them. */
  pictures?: () => Promise<string[]>;
  signal?: AbortSignal;
  /** The draft as it's being written, from the downloaded model: on the processor it takes long. */
  onProgress?: (draft: DraftSoFar) => void;
}

/** Turn a transcribed note (+ context) into a structured ticket via the configured AI model. */
export async function draftTicket(
  ai: AiConfig,
  note: Transcript,
  { context, templates, labels, pictures: getPictures, signal, onProgress }: DraftInput = {},
): Promise<Ticket> {
  if (ai.draftWriter === "agent") throw new Error("Your AI agent writes this issue, not Speqify.");
  const transcript = note.text;
  // The labels the model sees are the only ones it may pick, so the answer is checked
  // against the same list.
  const offered = labels && promptLabels(labels, transcript);
  const opts: DraftOptions = {
    translateTo: ai.translateTo,
    noteLang: note.lang,
    autoLabels: ai.autoLabels,
    templates,
    labels: offered,
  };
  const schema = draftSchema(ai.autoLabels ? offered : undefined);
  const system = (o: DraftOptions) => buildDraftSystem(o);
  const user = (o: DraftOptions) => buildDraftUser(transcript, context, o);
  const remote = draftEndpoint(ai);
  let raw: string;
  if (remote) {
    // Without pictures the draft is only less precise, so a recording that can't be read
    // mustn't cost the user the draft.
    const pictures = ai.sendPictures
      ? await (getPictures?.() ?? Promise.resolve([])).catch((e: unknown) => {
          console.warn("[speqify] Couldn't take pictures from the capture", e);
          return [];
        })
      : [];
    const o = { ...opts, pictures: pictures.length > 0 };
    raw = await remoteChat(remote, { system: system(o), user: user(o), schema, pictures, signal });
  } else {
    await probeNano();
    if (browserWriter(ai, note.lang) === "nano") {
      // Chrome's on-device Gemini Nano — fast, off-thread, no Qwen download.
      raw = await nanoGenerate(system(opts), user(opts), {
        schema,
        languages: { note: note.lang, ticket: targetLanguage(ai) ?? note.lang },
        signal,
      });
    } else {
      await until(signal, loadLocal(localModel(ai)));
      const o = { ...opts, brief: true };
      // Stop once the ticket's fields are written instead of letting the model ramble on.
      raw = await until(
        signal,
        localGenerate(
          system(o),
          user(o),
          { stopAfterKeys: DRAFT_KEYS },
          { signal, onText: (text) => onProgress?.(draftSoFar(text)) },
        ),
      );
    }
  }
  return ticketFromAnswer(raw, transcript, opts);
}
