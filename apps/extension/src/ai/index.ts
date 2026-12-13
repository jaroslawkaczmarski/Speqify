import {
  isLocalEndpoint,
  isSafeEndpoint,
  type CaptureContext,
  type Ticket,
  type TicketType,
} from "@speqify/core";
import type { AiConfig, RemoteEndpoint } from "@/store";
import {
  DRAFT_KEYS,
  buildDraftSystem,
  buildDraftUser,
  promptLabels,
  ticketFromAnswer,
  type DraftOptions,
} from "./prompt";
import type { Transcript } from "./engine";
import { blobToPcm16k, loadLocal, localGenerate, localTranscribe } from "./local";
import { nanoGenerate, nanoUsable, probeNano } from "./chrome-ai";
import { remoteChat, remoteTranscribe } from "./remote";

export type { LoadProgress } from "./local";
export type { Transcript } from "./engine";
export { loadLocal, requestPersistentStorage } from "./local";

/** A remote endpoint can run once it has a URL + model and either a key or is localhost. */
function remoteUsable(r: RemoteEndpoint): boolean {
  if (!r.endpoint.trim() || !r.model.trim() || !isSafeEndpoint(r.endpoint)) return false;
  // A key is required unless talking to a local model server (localhost).
  return Boolean(r.apiKey.trim() || isLocalEndpoint(r.endpoint));
}

/** Can the configured Voice model turn the recording into text? */
export function transcribeReady(ai: AiConfig): boolean {
  return ai.voiceMode === "local" ? ai.speechDownloaded : remoteUsable(ai.voiceRemote);
}

/** Can the configured AI model draft a ticket? (Local prefers Chrome's Gemini Nano.) */
export function draftReady(ai: AiConfig): boolean {
  return ai.draftMode === "local" ? nanoUsable() || ai.llmDownloaded : remoteUsable(ai.draftRemote);
}

/** Both halves ready — drives the "set up AI" banner on the capture screen. */
export function aiReady(ai: AiConfig): boolean {
  return transcribeReady(ai) && draftReady(ai);
}

export function aiReason(ai: AiConfig): string | null {
  if (aiReady(ai)) return null;
  if (!transcribeReady(ai)) {
    return ai.voiceMode === "local"
      ? "Download the local Voice model in Settings → Voice & AI so your recording can be transcribed."
      : "Add your Voice (transcription) API endpoint, key and model in Settings → Voice & AI.";
  }
  // Transcription is set up, drafting isn't.
  return ai.draftMode === "local"
    ? "Set up the AI drafting model in Settings → Voice & AI — enable Chrome's Gemini Nano or download the local model."
    : "Add your AI (drafting) API endpoint, key and model in Settings → Voice & AI.";
}

/** Transcribe recorded audio. The text is "" when there's no audio or the Voice model isn't
 *  ready. */
export async function transcribeAudio(ai: AiConfig, audio: Blob | null): Promise<Transcript> {
  if (!audio) return { text: "" };
  // Never trigger a model download here — only transcribe once the user has opted in
  // (local Voice model downloaded, or a remote Voice endpoint configured).
  if (!transcribeReady(ai)) return { text: "" };
  // Let real failures (worker hang, 401, decode error) throw so draftFromAudio's catch
  // can surface "transcription failed"; "" text here means genuinely no speech.
  if (ai.voiceMode === "local") {
    // Speech model only — the drafting model loads at draft time, if local.
    await loadLocal(ai.localTier, undefined, { needAsr: true, needLlm: false });
    const pcm = await blobToPcm16k(audio);
    return await localTranscribe(pcm, ai.detectedLang);
  }
  return await remoteTranscribe(ai.voiceRemote, audio, ai.detectedLang);
}

/** Turn a transcribed note (+ context) into a structured ticket via the configured AI model. */
export async function draftTicket(
  ai: AiConfig,
  note: Transcript,
  context?: CaptureContext,
  templates?: Partial<Record<TicketType, string>>,
  /** The tracker's own labels; undefined when no tracker is connected. */
  labels?: readonly string[],
): Promise<Ticket> {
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
  const ask = (o: DraftOptions) =>
    [buildDraftSystem(o), buildDraftUser(transcript, context, o)] as const;
  let raw: string;
  if (ai.draftMode === "local") {
    if (nanoUsable() || (await probeNano()) === "available") {
      // Chrome's on-device Gemini Nano — fast, off-thread, no Qwen download.
      raw = await nanoGenerate(...ask(opts), offered);
    } else {
      // Drafting model only — don't re-load Whisper here.
      await loadLocal(ai.localTier, undefined, { needAsr: false, needLlm: true });
      // Stop once the ticket's fields are written instead of letting the model ramble on.
      raw = await localGenerate(...ask({ ...opts, brief: true }), { stopAfterKeys: DRAFT_KEYS });
    }
  } else {
    raw = await remoteChat(ai.draftRemote, ...ask(opts));
  }
  return ticketFromAnswer(raw, transcript, opts);
}
