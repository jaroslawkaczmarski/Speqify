import { useEffect, useRef, useState } from "react";
import { browser } from "#imports";
import {
  attachesRecording,
  attachesScreenshot,
  emptyTicket,
  submitTicket,
  type CaptureContext,
  type ElementInfo,
  type SubmitResult,
  type Ticket,
} from "@speqify/core";
import { trackerDisplay, useSettings } from "@/store";
import {
  captureScreenshot,
  getContext,
  MaskUnavailable,
  onLiveClick,
  pickArea,
  pickElement,
  startSession,
  type CaptureSession,
} from "@/capture-client";
import { parseMaskSelectors } from "@/lib/mask";
import { aiReady, aiReason, draftReady, draftTicket, transcribeAudio } from "@/ai";
import { freshTracker } from "@/lib/github-app";
import { trackerLabels } from "@/lib/tracker-labels";
import { probeNano } from "@/ai/chrome-ai";
import {
  startRecording,
  recordVoiceNote,
  CaptureCancelled,
  type ActiveRecorder,
  type CropRegion,
  type VoiceNote as VoiceNoteHandle,
} from "@/panel/recorder";
import {
  deleteDraft,
  listDrafts,
  newDraftId,
  saveDraft,
  type DraftRecord,
} from "@/panel/drafts-db";
import { Shell, type PanelView } from "@/panel/Shell";
import { Onboarding } from "@/panel/Onboarding";
import { Notice, SourcePicker } from "@/panel/SourcePicker";
import { Recording } from "@/panel/Recording";
import { applyInclude, Review } from "@/panel/Review";
import { Drafts } from "@/panel/Drafts";
import { ArmedConfirm } from "@/panel/ArmedConfirm";
import { AgentQueue, ConnectionLine, Queued } from "@/panel/AgentScreens";
import { useAgentMode } from "@/agent/useAgent";
import {
  Sending,
  Success,
  Transcribing,
  VoiceNote,
  type TranscribePhase,
} from "@/panel/FlowStates";

type FlowState =
  | "idle"
  | "armed"
  | "recording"
  | "voicenote"
  | "transcribing"
  | "review"
  | "sending"
  | "success"
  /** Agent mode: the capture was added to the agent's queue. */
  | "queued";

/** Apply a change to a saved capture, if it still exists. */
async function patchDraft(id: string, fn: (d: DraftRecord) => DraftRecord): Promise<void> {
  const d = (await listDrafts()).find((x) => x.id === id);
  if (d) await saveDraft(fn(d));
}

function hostOf(url: string | undefined): string {
  if (!url) return "the page";
  try {
    return new URL(url).hostname;
  } catch {
    return "the page";
  }
}

function stubDraft(ctx?: CaptureContext, transcript?: string): Ticket {
  const note = transcript?.trim();
  return {
    ...emptyTicket(),
    type: "bug",
    title: note ? note.slice(0, 80) : `Issue on ${hostOf(ctx?.page.url)}`,
    // With no voice note there's nothing to draft from — leave the description empty
    // for the user to fill rather than injecting placeholder/marketing copy.
    description: note ?? "",
    labels: [],
  };
}

/** Crop a captured screenshot data URL to a picked region (CSS px → image px). */
async function cropDataUrl(dataUrl: string, crop: CropRegion): Promise<string> {
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("screenshot failed to load"));
    img.src = dataUrl;
  });
  const sx = img.naturalWidth / Math.max(1, crop.viewport.w);
  const sy = img.naturalHeight / Math.max(1, crop.viewport.h);
  const x = Math.max(0, Math.round(crop.rect.x * sx));
  const y = Math.max(0, Math.round(crop.rect.y * sy));
  const w = Math.min(img.naturalWidth - x, Math.round(crop.rect.w * sx));
  const h = Math.min(img.naturalHeight - y, Math.round(crop.rect.h * sy));
  if (w <= 0 || h <= 0) return dataUrl;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext("2d");
  if (!c) return dataUrl;
  c.drawImage(img, x, y, w, h, 0, 0, w, h);
  return canvas.toDataURL("image/jpeg", 0.85);
}

export function App() {
  const hydrated = useSettings((s) => s.hydrated);
  const onboarded = useSettings((s) => s.onboarded);
  const setOnboarded = useSettings((s) => s.setOnboarded);
  const tracker = useSettings((s) => s.tracker);
  const ai = useSettings((s) => s.ai);
  const capture = useSettings((s) => s.capture);
  const templates = useSettings((s) => s.templates);

  const [view, setView] = useState<PanelView>("home");
  const [state, setState] = useState<FlowState>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [phase, setPhase] = useState<TranscribePhase>("transcribe");
  const [context, setContext] = useState<CaptureContext>();
  const [draft, setDraft] = useState<Ticket>(emptyTicket());
  const [result, setResult] = useState<SubmitResult | null>(null);
  /** Whether an attachment failure left the capture in Drafts. */
  const [keptAsDraft, setKeptAsDraft] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [displayStream, setDisplayStream] = useState<MediaStream | null>(null);
  const [micAvailable, setMicAvailable] = useState(false);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<DraftRecord[]>([]);
  const [armedCrop, setArmedCrop] = useState<CropRegion | null>(null);
  const [include, setInclude] = useState({ errors: true, network: true, steps: true });
  const [includeVideo, setIncludeVideo] = useState(true);
  const sendCancelled = useRef(false);
  const flowCancelled = useRef(false);
  const recorderRef = useRef<ActiveRecorder | null>(null);
  const videoUrlRef = useRef<string | null>(null);
  const videoBlobRef = useRef<Blob | null>(null);
  const shotRef = useRef<string | null>(null);
  const transcriptRef = useRef("");
  const draftIdRef = useRef<string | null>(null);
  const pickedElementRef = useRef<ElementInfo | null>(null);
  const voiceNoteRef = useRef<VoiceNoteHandle | null>(null);
  const recordedAudioRef = useRef(false);
  const sessionRef = useRef<CaptureSession | null>(null);
  /** A page opened during the recording couldn't be blurred: the recording must stop. */
  const maskFailedRef = useRef(false);
  /** From the start of a recording until it is stopped (or fails to start). */
  const recordingRef = useRef(false);
  /** Agent mode: the capture just added to the queue (end-of-capture screen). */
  const [queuedId, setQueuedId] = useState<string | null>(null);
  /** Agent mode: the queue item open in Review (written by the agent), if any. */
  const queueItemRef = useRef<DraftRecord | null>(null);
  /** Agent mode: "Write it myself" waits for this capture's transcription to finish. */
  const [writeMyselfId, setWriteMyselfId] = useState<string | null>(null);

  const dest = trackerDisplay(tracker);
  const inFlow = state !== "idle";
  const agentMode = ai.draftWriter === "agent";

  const refreshDrafts = () =>
    void listDrafts()
      .then(setDrafts)
      .catch(() => {});
  useEffect(() => refreshDrafts(), []);

  /** Keep what a created issue's row shows; the recording and page context go, unless the
   *  recording couldn't be attached (then it's the only copy). */
  const keepCreated = (rec: DraftRecord, res: SubmitResult, hadVideo: boolean) => {
    const warn = hadVideo && res.attachmentWarnings?.length ? res.attachmentWarnings.join(" ") : "";
    return saveDraft({
      ...rec,
      title: rec.ticket.title,
      context: warn ? rec.context : undefined,
      video: warn ? rec.video : null,
      audio: null,
      queue: {
        state: "created",
        agent: rec.queue?.agent,
        issueKey: res.key ?? res.id,
        issueUrl: res.url,
        reason: warn || undefined,
      },
    }).then(() => Boolean(warn));
  };

  /** Create the issue for a queued capture as Review would with its defaults (agent mode,
   *  "Create issues without asking me"). */
  const fileQueued = async (rec: DraftRecord): Promise<{ url: string; key: string }> => {
    if (!tracker) throw new Error("No tracker is connected");
    const video = attachesRecording(tracker) ? rec.video : null;
    const res = await submitTicket(await freshTracker(tracker), {
      ticket: rec.ticket,
      context: rec.context,
      video,
    });
    await keepCreated(rec, res, Boolean(video));
    return { url: res.url, key: res.key ?? res.id };
  };

  const agent = useAgentMode({
    enabled: hydrated && agentMode,
    drafts,
    refresh: refreshDrafts,
    create: fileQueued,
  });
  // Probe Chrome's built-in Gemini Nano so drafting can prefer it when present.
  // Re-render once it resolves so the "AI not ready" banner reflects Nano readiness
  // (nanoUsable() is a cached, non-reactive flag otherwise).
  const [, bumpNano] = useState(0);
  useEffect(() => void probeNano().then(() => bumpNano((n) => n + 1)), []);

  // Each screen replaces the one whose button was just pressed, which drops keyboard focus to
  // the page: move it to the new screen's heading, so keyboard and screen-reader users land on
  // it. The first screen keeps the browser's own focus.
  const shownScreen = useRef<string | null>(null);
  useEffect(() => {
    const screen = `${view}:${state}`;
    if (shownScreen.current !== null && shownScreen.current !== screen) {
      const heading = document.querySelector<HTMLElement>("main h1");
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
    }
    shownScreen.current = screen;
  }, [view, state]);

  // recording timer
  useEffect(() => {
    if (state !== "recording" && state !== "voicenote") return;
    setElapsed(0);
    const id = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(id);
  }, [state]);

  /** Start recording what happens on the page (and blur personal data when the user asked
   *  for it). Throws MaskUnavailable when the page can't be masked: never capture it unmasked
   *  behind the user's back. */
  const startCaptureSession = async (
    trackSteps: boolean,
    onMaskFailed?: () => void,
  ): Promise<void> => {
    sessionRef.current = await startSession({
      trackSteps,
      mask: capture.mask ? parseMaskSelectors(capture.maskSelectors) : null,
      onMaskFailed,
    });
  };
  const maskError = (e: unknown) =>
    e instanceof MaskUnavailable
      ? "Speqify can't blur personal data on this page. Turn off \u201cBlur personal data\u201d to capture it anyway."
      : null;

  /** Everything the session recorded; outside a session, the page's own context. */
  const sessionContext = (): Promise<CaptureContext> =>
    sessionRef.current?.context() ?? getContext();

  const stopSession = () => {
    sessionRef.current?.stop();
    sessionRef.current = null;
  };

  const stopMedia = () => {
    recordingRef.current = false;
    stopSession();
    recorderRef.current?.cancel();
    recorderRef.current = null;
    voiceNoteRef.current?.cancel();
    voiceNoteRef.current = null;
    setAnalyser(null);
    setDisplayStream(null);
  };

  const setRecording = (blob: Blob | null) => {
    if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
    const url = blob ? URL.createObjectURL(blob) : null;
    videoUrlRef.current = url;
    videoBlobRef.current = blob;
    setVideoUrl(url);
  };

  // Transcribe (if there's audio) → AI-draft (if there's speech) → review. The model
  // never sees the video — only the transcript + page context — so with no speech we
  // fall back to an editable stub rather than letting it hallucinate.
  const draftFromAudio = async (blob: Blob | null, ctx: CaptureContext | undefined) => {
    setPhase("transcribe");
    setState("transcribing");
    // Read the tracker's labels while transcribing, so the draft picks from them.
    const labels = ai.autoLabels && tracker ? trackerLabels(tracker) : Promise.resolve(undefined);
    try {
      const note = await transcribeAudio(ai, blob);
      transcriptRef.current = note.text;
      if (flowCancelled.current) return;
      setPhase("draft");
      const hasSpeech = note.text.trim().length > 0;
      const d =
        draftReady(ai) && hasSpeech
          ? await draftTicket(ai, note, ctx, templates, await labels)
          : stubDraft(ctx, note.text);
      if (flowCancelled.current) return;
      setDraft(d);
      setState("review");
    } catch (e) {
      if (flowCancelled.current) return;
      setError(e instanceof Error ? e.message : String(e));
      setDraft(stubDraft(ctx, transcriptRef.current));
      setState("review");
    }
  };

  /** Agent mode: put a finished capture in the agent's queue and show the end-of-capture
   *  screen. A capture without a voice note is held there until the user leaves the screen, so a
   *  half-typed note is never sent. */
  const enqueue = async (
    ctx: CaptureContext,
    media: {
      video: Blob | null;
      audio: Blob | null;
      hasAudio: boolean;
      recordedAt?: number;
      durationMs?: number;
    },
  ) => {
    const id = newDraftId();
    const rec: DraftRecord = {
      id,
      createdAt: Date.now(),
      title: "",
      ticket: stubDraft(ctx),
      context: ctx,
      transcript: "",
      video: media.video,
      audio: media.audio,
      recordedAt: media.recordedAt,
      durationMs: media.durationMs,
      queue: media.hasAudio ? { state: "transcribing" } : { state: "waiting", held: true },
    };
    try {
      await saveDraft(rec);
    } catch (e) {
      // Couldn't store it (quota): don't lose the capture, finish it by hand.
      setError(e instanceof Error ? e.message : String(e));
      setDraft(stubDraft(ctx));
      setState("review");
      return;
    }
    refreshDrafts();
    setQueuedId(id);
    setState("queued");
  };

  const onStop = async () => {
    // Null the ref synchronously so a manual Stop racing the track-"ended" handler
    // can't pass the guard twice and run the whole draft flow twice.
    const rec = recorderRef.current;
    recorderRef.current = null;
    if (!rec) return;
    recordingRef.current = false;
    flowCancelled.current = false;
    const durationMs = Date.now() - rec.startedAt;
    const blob = await rec.stop();
    setAnalyser(null);
    setDisplayStream(null);
    setRecording(blob);
    // Pull context now (steps/console/network accumulated over the recording, across every page
    // it covered); merge any picked element + the start-of-recording screenshot (if any).
    const ctx: CaptureContext = {
      ...(await sessionContext()),
      element: pickedElementRef.current ?? undefined,
      screenshot: shotRef.current ?? undefined,
    };
    stopSession();
    setContext(ctx);
    if (agentMode) {
      await enqueue(ctx, {
        video: blob,
        audio: null,
        hasAudio: recordedAudioRef.current && Boolean(blob),
        recordedAt: rec.startedAt,
        durationMs,
      });
      return;
    }
    // No voiceover (mic off/denied) → skip transcription, straight to the form.
    if (!recordedAudioRef.current) {
      setDraft(stubDraft(ctx));
      setState("review");
      return;
    }
    await draftFromAudio(blob, ctx);
  };

  /** Screenshot flow: capture a still (+ optional crop) + context, then either the
   *  editable form (mic off) or a voice note → AI draft (mic on). */
  const captureStill = async (crop: CropRegion | null) => {
    setError(null);
    flowCancelled.current = false;
    recordedAudioRef.current = false;
    try {
      try {
        await startCaptureSession(false); // no steps for a still
      } catch (e) {
        setError(maskError(e) ?? (e instanceof Error ? e.message : String(e)));
        return;
      }
      const shot = await captureScreenshot();
      const pageContext = await sessionContext();
      stopSession();
      const cropped = shot && crop ? await cropDataUrl(shot, crop) : shot;
      shotRef.current = cropped;
      const ctx: CaptureContext = {
        ...pageContext,
        element: pickedElementRef.current ?? undefined,
        screenshot: cropped ?? undefined,
      };
      setContext(ctx);
      if (capture.mic) {
        try {
          const vn = await recordVoiceNote();
          voiceNoteRef.current = vn;
          recordedAudioRef.current = true;
          setAnalyser(vn.analyser);
          setState("voicenote");
          return;
        } catch {
          /* mic denied/unavailable — fall through to the editable form */
        }
      }
      if (agentMode) {
        await enqueue(ctx, { video: null, audio: null, hasAudio: false });
        return;
      }
      setDraft(stubDraft(ctx));
      setState("review");
    } catch (e) {
      stopSession();
      setError(e instanceof Error ? e.message : String(e));
      setDraft(stubDraft());
      setState("review");
    }
  };

  const onVoiceNoteStop = async () => {
    flowCancelled.current = false;
    const vn = voiceNoteRef.current;
    voiceNoteRef.current = null;
    setAnalyser(null);
    const blob = vn ? await vn.stop() : null;
    const ctx = context ?? (await getContext());
    if (agentMode) {
      await enqueue(ctx, { video: null, audio: blob, hasAudio: Boolean(blob) });
      return;
    }
    await draftFromAudio(blob, ctx);
  };

  /** Resolve a crop region for area/element sources (null = user cancelled). */
  const resolveCropRect = async (): Promise<CropRegion | null> => {
    if (capture.source === "area") {
      const a = await pickArea();
      return a?.rect ? { rect: a.rect, viewport: a.viewport } : null;
    }
    const picked = await pickElement();
    if (!picked?.element?.rect) return null;
    pickedElementRef.current = picked.element;
    return { rect: picked.element.rect, viewport: picked.viewport };
  };

  /** Acquire the screen + start recording. Must run inside a fresh user gesture. */
  const beginRecording = async (crop: CropRegion | null) => {
    setError(null);
    maskFailedRef.current = false;
    recordingRef.current = true;
    try {
      const rec = await startRecording({
        mic: capture.mic,
        source: capture.source,
        quality: capture.quality,
        cursor: capture.cursor,
        crop,
        subscribeClicks: capture.cursor ? onLiveClick : undefined,
        onEnded: () => {
          if (recorderRef.current) void onStop();
        },
        // Start the session (and the mask) after the share prompt, so getDisplayMedia keeps the
        // click's activation, but before the first recorded frame.
        beforeRecord: () =>
          startCaptureSession(capture.repro, () => {
            // A page opened during the recording can't be masked: stop rather than record it.
            // (After Stop, the session can still be following the tab: nothing to stop then.)
            if (!recordingRef.current) return;
            maskFailedRef.current = true;
            setError(
              "Speqify couldn't blur personal data on the page that just opened, so it stopped the recording. Its last moments may show that page; check the recording before you attach it.",
            );
            if (recorderRef.current) void onStop();
          }),
      });
      recorderRef.current = rec;
      setArmedCrop(null);
      setDisplayStream(rec.previewStream);
      setAnalyser(rec.analyser);
      setMicAvailable(rec.micAvailable);
      recordedAudioRef.current = rec.micAvailable;
      setState("recording");
      // The mask can fail while the recorder is still being set up (the microphone prompt).
      if (maskFailedRef.current) void onStop();
      // No still for recordings — the video is the evidence (and a screenshot would
      // just duplicate the first frame).
    } catch (e) {
      recordingRef.current = false;
      stopSession();
      if (!(e instanceof CaptureCancelled))
        setError(maskError(e) ?? (e instanceof Error ? e.message : String(e)));
      setArmedCrop(null);
      setState("idle");
    }
  };

  const onStart = async () => {
    setError(null);
    draftIdRef.current = null;
    pickedElementRef.current = null;
    const needsCrop = capture.source === "area" || capture.source === "element";
    if (capture.mode === "screenshot") {
      // No getDisplayMedia gesture to preserve — pick the region (if any), then shoot.
      const crop = needsCrop ? await resolveCropRect() : null;
      if (needsCrop && !crop) return; // cancelled the picker
      void captureStill(crop);
      return;
    }
    if (needsCrop) {
      // Pick the region on the page first, then re-arm: getDisplayMedia needs a
      // fresh gesture, which the page-overlay picker would otherwise consume.
      const region = await resolveCropRect();
      if (!region) return; // cancelled — stay on the picker
      setArmedCrop(region);
      setState("armed");
      return;
    }
    void beginRecording(null);
  };

  const onArmedCancel = () => {
    pickedElementRef.current = null;
    setArmedCrop(null);
    setState("idle");
  };

  const onArmedReselect = async () => {
    const region = await resolveCropRect();
    if (region) setArmedCrop(region);
  };

  const onCancel = () => {
    if (writeMyselfId) {
      // Back in the queue for the agent.
      void patchDraft(writeMyselfId, (d) =>
        d.queue ? { ...d, queue: { ...d.queue, held: false } } : d,
      ).then(refreshDrafts);
      setWriteMyselfId(null);
    }
    flowCancelled.current = true;
    sendCancelled.current = true;
    stopMedia();
    setArmedCrop(null);
    setState("idle");
    setContext(undefined);
    queueItemRef.current = null;
  };

  const onSend = async () => {
    if (!tracker) return;
    sendCancelled.current = false;
    setState("sending");
    setError(null);
    try {
      // Honor the Review include toggles — drop unchecked groups from the issue body.
      const ctx = applyInclude(context, include);
      // Attach the recording only when kept (checkbox) and the tracker can host it.
      const video = includeVideo && attachesRecording(tracker) ? videoBlobRef.current : null;
      const res = await submitTicket(await freshTracker(tracker), {
        ticket: draft,
        context: ctx,
        video,
      });
      if (sendCancelled.current) return;
      // If an attachment failed, keep the capture as a draft: it holds the only copy of the
      // recording. A fresh capture is saved now; a resumed draft simply isn't deleted.
      const keepDraft = Boolean(res.attachmentWarnings?.length && video);
      let kept = false;
      const queued = agentMode ? queueItemRef.current : null;
      if (queued) {
        // Agent mode: the created issue stays listed in the queue.
        kept = await keepCreated({ ...queued, ticket: draft, context }, res, Boolean(video)).catch(
          () => false,
        );
        agent.say(`Issue created: ${res.key ?? res.id}, ${draft.title}.`);
      } else if (keepDraft) {
        const id = draftIdRef.current ?? newDraftId();
        draftIdRef.current = id;
        kept = await saveDraft({
          id,
          createdAt: Date.now(),
          title: draft.title.trim() || "Untitled capture",
          ticket: draft,
          context,
          transcript: transcriptRef.current,
          video: videoBlobRef.current,
        }).then(
          () => true,
          () => false,
        );
      } else if (draftIdRef.current) {
        await deleteDraft(draftIdRef.current).catch(() => {});
        draftIdRef.current = null;
      }
      refreshDrafts();
      setKeptAsDraft(kept);
      setResult(res);
      setState("success");
    } catch (e) {
      if (sendCancelled.current) return;
      setError(e instanceof Error ? e.message : String(e));
      setState("review");
    }
  };

  const onSendingCancel = () => {
    sendCancelled.current = true;
    setState("review");
  };

  const resetFlow = () => {
    flowCancelled.current = true;
    sendCancelled.current = true;
    stopMedia();
    if (videoUrlRef.current) {
      URL.revokeObjectURL(videoUrlRef.current);
      videoUrlRef.current = null;
    }
    videoBlobRef.current = null;
    shotRef.current = null;
    transcriptRef.current = "";
    pickedElementRef.current = null;
    recordedAudioRef.current = false;
    setArmedCrop(null);
    setVideoUrl(null);
    setState("idle");
    setContext(undefined);
    setResult(null);
    setError(null);
    setDraft(emptyTicket());
    setInclude({ errors: true, network: true, steps: true });
    setIncludeVideo(true);
    setQueuedId(null);
    queueItemRef.current = null;
  };

  const onDiscard = () => {
    const toQueue = agentMode && queueItemRef.current !== null;
    // If this was a saved draft being reviewed, remove it on discard.
    if (draftIdRef.current) {
      void deleteDraft(draftIdRef.current)
        .then(refreshDrafts)
        .catch(() => {});
      draftIdRef.current = null;
    }
    resetFlow();
    if (toQueue) setView("queue");
  };

  const onSaveDraft = async () => {
    const id = draftIdRef.current ?? newDraftId();
    draftIdRef.current = id;
    const rec: DraftRecord = {
      id,
      createdAt: Date.now(),
      title: draft.title.trim() || "Untitled capture",
      ticket: draft,
      context,
      transcript: transcriptRef.current,
      video: videoBlobRef.current,
    };
    try {
      await saveDraft(rec);
      refreshDrafts();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    resetFlow();
    setView(agentMode ? "queue" : "drafts");
  };

  const onResumeDraft = (rec: DraftRecord) => {
    resetFlow();
    draftIdRef.current = rec.id;
    setDraft(rec.ticket);
    setContext(rec.context);
    transcriptRef.current = rec.transcript;
    if (rec.video) {
      const url = URL.createObjectURL(rec.video);
      videoUrlRef.current = url;
      videoBlobRef.current = rec.video;
      setVideoUrl(url);
    }
    setView("home");
    setState("review");
    // A capture queued for the agent before the user switched writers, never transcribed:
    // draft it now with the current writer.
    const q = rec.queue;
    const untranscribed =
      q && (q.state === "transcribing" || q.state === "needsVoice" || q.failure === "transcribe");
    if (!agentMode && untranscribed && rec.context && (rec.audio || rec.video)) {
      flowCancelled.current = false;
      void draftFromAudio(rec.audio ?? rec.video, rec.context);
    }
  };

  // ── Agent mode: the queue ────────────────────────────────────────────────

  /** Open an item the agent wrote (or whose creation failed) in Review. */
  const openQueued = (rec: DraftRecord) => {
    onResumeDraft(rec);
    queueItemRef.current = rec;
    if (rec.queue?.failure === "create" && rec.queue.reason) setError(rec.queue.reason);
  };

  /** "Write it myself": out of the queue, into Review with the stub draft (the transcript as
   *  its description). A note still being transcribed is waited for first. */
  const writeMyself = async (id: string, note?: string) => {
    const found = (await listDrafts()).find((d) => d.id === id);
    if (!found) return;
    // The note typed on the end-of-capture screen for a capture without a voice note.
    const rec =
      note !== undefined && found.queue?.held ? { ...found, transcript: note.trim() } : found;
    if (rec.queue?.state === "transcribing") {
      await saveDraft({ ...rec, queue: { ...rec.queue, held: true } });
      resetFlow();
      setWriteMyselfId(id);
      setPhase("transcribe");
      setState("transcribing");
      refreshDrafts();
      return;
    }
    openMyself(rec);
  };
  const openMyself = (rec: DraftRecord) => {
    const plain: DraftRecord = {
      ...rec,
      title: rec.title || stubDraft(rec.context, rec.transcript).title,
      ticket: stubDraft(rec.context, rec.transcript),
      queue: undefined,
    };
    void saveDraft(plain).then(refreshDrafts, () => {});
    onResumeDraft(plain);
  };
  useEffect(() => {
    if (!writeMyselfId) return;
    const rec = drafts.find((d) => d.id === writeMyselfId);
    if (rec?.queue?.state === "transcribing") return;
    setWriteMyselfId(null);
    if (rec) openMyself(rec);
    else resetFlow();
  }, [writeMyselfId, drafts]);

  const readyItems = drafts
    .filter((d) => d.queue?.state === "ready")
    .sort((a, b) => a.createdAt - b.createdAt);
  const waitingCount = drafts.filter((d) => d.queue?.state === "waiting" && !d.queue.held).length;
  const attentionCount = drafts.filter(
    (d) => d.queue?.state === "failed" || d.queue?.state === "needsVoice",
  ).length;
  const queueLabel = [
    "Agent queue",
    readyItems.length ? `${readyItems.length} ready to review` : "",
    attentionCount ? `${attentionCount} ${attentionCount === 1 ? "needs" : "need"} attention` : "",
  ]
    .filter(Boolean)
    .join(", ");

  const backToQueue = () => {
    const item = queueItemRef.current;
    if (item)
      void saveDraft({ ...item, title: draft.title, ticket: draft }).then(refreshDrafts, () => {});
    resetFlow();
    setView("queue");
  };
  const askAgain = () => {
    const item = queueItemRef.current;
    if (item)
      void saveDraft({
        ...item,
        title: "",
        ticket: stubDraft(item.context, item.transcript),
        queue: { state: "waiting" },
      }).then(refreshDrafts, () => {});
    resetFlow();
    setView("queue");
  };
  const sendAgain = (d: DraftRecord) =>
    void saveDraft({
      ...d,
      queue: { state: d.queue?.failure === "transcribe" ? "transcribing" : "waiting" },
    }).then(refreshDrafts, () => {});
  // Keeps a created issue whose recording couldn't be attached: it holds the only copy.
  const clearCreated = () =>
    void Promise.all(
      drafts
        .filter((d) => d.queue?.state === "created" && !(d.queue.reason && d.video))
        .map((d) => deleteDraft(d.id)),
    ).then(() => {
      refreshDrafts();
      agent.say("Created issues cleared from the list.");
    });
  /** Leaving the end-of-capture screen: offer a capture without a voice note to the agent,
   *  with the note the user typed. Captures with a voice note were never held. */
  const releaseQueued = (note: string) => {
    if (!queuedId) return;
    void patchDraft(queuedId, (d) =>
      d.queue?.held ? { ...d, transcript: note.trim(), queue: { ...d.queue, held: false } } : d,
    ).then(refreshDrafts);
  };
  /** A created issue whose recording couldn't be attached: hand the user the file. */
  const saveRecording = (d: DraftRecord) => {
    if (!d.video) return;
    const url = URL.createObjectURL(d.video);
    const a = document.createElement("a");
    a.href = url;
    a.download = `speqify-${(d.queue?.issueKey ?? d.id).replace(/[^\w-]+/g, "")}.webm`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const agentNotice = (() => {
    if (!agentMode) return null;
    const voice = aiReason(ai);
    if (voice)
      return {
        text: voice,
        link: "Open Voice & AI settings →",
        onOpen: () => openSettings("voice"),
      };
    if (agent.link.kind === "wrongCode")
      return {
        text: "Your agent’s Speqify connector uses a different pairing code, so it can’t read your captures.",
        link: "Fix it in Settings →",
        onOpen: () => openSettings("voice:agent"),
      };
    if (agent.link.kind === "foreign")
      return {
        text: `Another program is using port ${ai.agent.port}, so Speqify can’t reach your agent.`,
        link: "Change the port in Settings →",
        onOpen: () => openSettings("voice:agent"),
      };
    if (!tracker)
      return {
        text: "No tracker is connected. Your agent can write the drafts, but Speqify can’t create the issues.",
        link: "Connect a tracker →",
        onOpen: () => openSettings("integrations"),
      };
    return null;
  })();
  const connectionLine = (
    <ConnectionLine
      link={agent.link}
      agentName={agent.agentName}
      waiting={waitingCount}
      onOpen={() => openSettings("voice:agent")}
    />
  );

  const onDeleteDraft = (id: string) => {
    void deleteDraft(id)
      .then(refreshDrafts)
      .catch(() => {});
  };

  // Open the options page, optionally deep-linked to a section (e.g. "voice").
  // Reuse an already-open settings tab so we don't pile up duplicates.
  const openSettings = (section?: string) => {
    const base = browser.runtime.getURL("/options.html");
    const url = section ? `${base}#${section}` : base;
    browser.tabs
      .query({})
      .then((tabs) => {
        const existing = tabs.find((t) => t.url?.startsWith(base));
        if (existing?.id != null) {
          void browser.tabs.update(existing.id, { url, active: true });
          if (existing.windowId != null)
            void browser.windows.update(existing.windowId, { focused: true });
        } else {
          void browser.tabs.create({ url });
        }
      })
      .catch(
        () =>
          void browser.runtime
            .openOptionsPage()
            .catch((err) => console.warn("[speqify] openOptionsPage", err)),
      );
  };
  const close = () => window.close();

  // Panel-wide shortcuts: Esc cancels a flow, mod+Enter creates the issue on Review.
  // The actions live in a ref (refreshed every render) so the single listener never
  // captures a stale draft/closure.
  const shortcutsRef = useRef<{ esc: (() => void) | null; submit: (() => void) | null }>({
    esc: null,
    submit: null,
  });
  shortcutsRef.current = {
    esc: state !== "idle" && state !== "sending" && state !== "queued" ? onCancel : null,
    submit: state === "review" && dest && draft.title.trim() ? onSend : null,
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // While a modal dialog (a preview) is open, Escape closes it, not the capture behind it.
        if (!e.defaultPrevented && !document.querySelector("dialog:modal"))
          shortcutsRef.current.esc?.();
      } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && shortcutsRef.current.submit) {
        e.preventDefault();
        shortcutsRef.current.submit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!hydrated) {
    return (
      <div className="sp" style={{ padding: 19, fontSize: 16, color: "var(--sp-text-3)" }}>
        Loading…
      </div>
    );
  }

  if (!onboarded) {
    return <Onboarding onFinish={() => setOnboarded(true)} onOpenSettings={openSettings} />;
  }

  const mm = String(Math.floor(elapsed / 60));
  const ss = String(elapsed % 60).padStart(2, "0");

  const savedDrafts = drafts.filter((d) => d.queue?.state !== "created");

  return (
    <Shell status={agent.announcement}>
      {!inFlow && view === "home" && (
        <SourcePicker
          onStart={onStart}
          onCancel={close}
          onDrafts={() => setView(agentMode ? "queue" : "drafts")}
          onSettings={openSettings}
          draftsCount={savedDrafts.length}
          error={error}
          aiNotReady={aiReady(ai) ? null : aiReason(ai)}
          agent={
            agentMode
              ? {
                  badge: readyItems.length + attentionCount,
                  label: queueLabel,
                  connection: connectionLine,
                  notice: agentNotice,
                }
              : undefined
          }
        />
      )}
      {!inFlow && view === "queue" && (
        <AgentQueue
          items={drafts}
          link={agent.link}
          agentName={agent.agentName}
          connection={connectionLine}
          notice={
            agentNotice && (
              <Notice
                text={agentNotice.text}
                link={agentNotice.link}
                onClick={agentNotice.onOpen}
              />
            )
          }
          onReview={openQueued}
          onOpenIssue={(url) => void browser.tabs.create({ url })}
          onDelete={(d) => onDeleteDraft(d.id)}
          onSendAgain={sendAgain}
          onWriteMyself={(d) => void writeMyself(d.id)}
          onResume={onResumeDraft}
          onClearCreated={clearCreated}
          onSaveRecording={saveRecording}
          onOpenVoiceSettings={() => openSettings("voice")}
          onSettings={() => openSettings()}
          onCapture={() => setView("home")}
          onBack={() => setView("home")}
        />
      )}
      {!inFlow && view === "drafts" && (
        <Drafts
          drafts={savedDrafts}
          onResume={onResumeDraft}
          onDelete={onDeleteDraft}
          onBack={() => setView("home")}
        />
      )}

      {state === "armed" && (
        <ArmedConfirm
          crop={armedCrop}
          source={capture.source}
          onStart={() => void beginRecording(armedCrop)}
          onReselect={onArmedReselect}
          onCancel={onArmedCancel}
        />
      )}

      {inFlow && state !== "armed" && (
        <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
          {state === "recording" && (
            <Recording
              time={`${mm}:${ss}`}
              analyser={analyser}
              displayStream={displayStream}
              micAvailable={micAvailable}
              cursor={capture.cursor}
              repro={capture.repro}
              onStop={onStop}
              onCancel={onCancel}
              onMicChange={(on) => recorderRef.current?.setMicEnabled(on)}
            />
          )}
          {state === "voicenote" && (
            <VoiceNote
              time={`${mm}:${ss}`}
              analyser={analyser}
              onStop={onVoiceNoteStop}
              onCancel={onCancel}
            />
          )}
          {state === "transcribing" && <Transcribing phase={phase} onCancel={onCancel} />}
          {state === "queued" && (
            <Queued
              item={drafts.find((d) => d.id === queuedId) ?? null}
              waitingCount={
                drafts.filter((d) =>
                  ["transcribing", "needsVoice", "waiting", "writing"].includes(
                    d.queue?.state ?? "",
                  ),
                ).length
              }
              link={agent.link}
              agentName={agent.agentName}
              error={error}
              onNote={releaseQueued}
              onNext={() => {
                resetFlow();
                void onStart();
              }}
              onDone={() => {
                resetFlow();
                setView("queue");
              }}
              onWriteMyself={(note) => queuedId && void writeMyself(queuedId, note)}
              onOpenSettings={() => openSettings("voice:agent")}
            />
          )}
          {state === "review" && (
            <>
              {error && (
                <p
                  className="sp"
                  style={{
                    margin: "14px 19px 0",
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "var(--sp-danger-bg)",
                    border: "1px solid #FECACA",
                    color: "var(--sp-danger)",
                    fontSize: 14,
                  }}
                >
                  {error}
                </p>
              )}
              <Review
                draft={draft}
                onChange={setDraft}
                onSend={onSend}
                onBack={onDiscard}
                onSaveDraft={onSaveDraft}
                destination={dest}
                onSettings={openSettings}
                fromQueue={
                  agentMode && queueItemRef.current
                    ? {
                        agent: queueItemRef.current.queue?.agent ?? null,
                        onBackToQueue: backToQueue,
                        onAskAgain: askAgain,
                      }
                    : undefined
                }
                recordingUrl={videoUrl}
                videoSupported={tracker ? attachesRecording(tracker) : false}
                screenshotSupported={tracker ? attachesScreenshot(tracker) : false}
                includeVideo={includeVideo}
                onIncludeVideo={setIncludeVideo}
                context={context}
                include={include}
                onInclude={setInclude}
                attachment={
                  context
                    ? {
                        label: `Capture · ${hostOf(context.page.url)}`,
                        sub: context.page.url || "Screenshot + context",
                      }
                    : undefined
                }
              />
            </>
          )}
          {state === "sending" && dest && (
            <Sending kind={dest.kind} name={dest.name} sub={dest.sub} onCancel={onSendingCancel} />
          )}
          {state === "success" && dest && result && (
            <Success
              kind={dest.kind}
              name={dest.name}
              sub={dest.sub}
              issueKey={result.key ?? result.id}
              url={result.url}
              title={draft.title}
              warnings={result.attachmentWarnings}
              keptAsDraft={keptAsDraft}
              notes={result.labelWarnings}
              onNew={resetFlow}
              queue={
                agentMode && queueItemRef.current
                  ? {
                      readyLeft: readyItems.filter((d) => d.id !== queueItemRef.current?.id).length,
                      onNextReady: () => {
                        const next = readyItems.find((d) => d.id !== queueItemRef.current?.id);
                        if (next) openQueued(next);
                      },
                      onQueue: () => {
                        resetFlow();
                        setView("queue");
                      },
                    }
                  : undefined
              }
            />
          )}
        </div>
      )}
    </Shell>
  );
}
