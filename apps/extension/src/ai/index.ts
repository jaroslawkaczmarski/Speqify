import {
  isLocalEndpoint,
  isSafeEndpoint,
  type CaptureContext,
  type Ticket,
  type TicketType,
} from "@speqify/core";
import { draftEndpoint, voiceEndpoint, type AiConfig, type RemoteEndpoint } from "@/store";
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
  const remote = voiceEndpoint(ai);
  return remote ? remoteUsable(remote) : ai.speechDownloaded;
}

/** Can the configured writer draft an issue? (In the browser, Chrome's Gemini Nano is preferred.)
 *  The user's agent drafts on its own, later, so a capture never waits for it. */
export function draftReady(ai: AiConfig): boolean {
  if (ai.draftWriter === "agent") return true;
  const remote = draftEndpoint(ai);
  return remote ? remoteUsable(remote) : nanoUsable() || ai.llmDownloaded;
}

/** Both halves ready — drives the "set up AI" banner on the capture screen. */
export function aiReady(ai: AiConfig): boolean {
  return transcribeReady(ai) && draftReady(ai);
}

export function aiReason(ai: AiConfig): string | null {
  if (aiReady(ai)) return null;
  if (!transcribeReady(ai)) {
    switch (ai.voiceSource) {
      case "browser":
        return "Download the local Voice model in Settings → Voice & AI so your recording can be transcribed.";
      case "localServer":
        return "Add your speech server's address and model in Settings → Voice & AI.";
      case "cloud":
        return "Add your Voice (transcription) API endpoint, key and model in Settings → Voice & AI.";
    }
  }
  // Transcription is set up, drafting isn't.
  switch (ai.draftWriter) {
    case "localServer":
      return "Add your model server's address and model in Settings → Voice & AI.";
    case "cloud":
      return "Add your AI (drafting) API endpoint, key and model in Settings → Voice & AI.";
    default:
      return "Set up the AI drafting model in Settings → Voice & AI — enable Chrome's Gemini Nano or download the local model.";
  }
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
  const pcm = await blobToPcm16k(audio);
  const remote = voiceEndpoint(ai);
  if (!remote) {
    // Speech model only — the drafting model loads at draft time, if local.
    await loadLocal(ai.localTier, undefined, { needAsr: true, needLlm: false });
    return await localTranscribe(pcm, ai.detectedLang);
  }
  // Send the sound alone: a recording is a video, and the speech service has no use for the
  // picture (it is also far bigger than the 25 MB OpenAI takes).
  return await remoteTranscribe(remote, wav16k(pcm), ai.detectedLang);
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
  if (ai.draftWriter === "agent") throw new Error("Your AI agent writes this issue, not Speqify.");
  const remote = draftEndpoint(ai);
  if (!remote) {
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
    raw = await remoteChat(remote, ...ask(opts));
  }
  return ticketFromAnswer(raw, transcript, opts);
}

/** 16 kHz mono PCM as a 16-bit WAV file. */
function wav16k(pcm: Float32Array): Blob {
  const rate = 16_000;
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  v.setUint32(4, 36 + pcm.length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, "data");
  v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    const x = Math.max(-1, Math.min(1, pcm[i]!));
    v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}
