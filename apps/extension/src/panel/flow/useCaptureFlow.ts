import { useEffect, useRef, useState } from "react";
import {
  attachesRecording,
  emptyTicket,
  submitTicket,
  type CaptureContext,
  type SubmitResult,
  type Ticket,
} from "@speqify/core";
import {
  draftReady,
  draftTicket,
  listen,
  notUnderstood,
  transcribeAudio,
  transcribeReady,
  warmUp,
  type DraftSoFar,
} from "@/ai";
import {
  captureScreenshot,
  getContext,
  MaskUnavailable,
  onLiveClick,
  pickArea,
  pickElement,
  startSession,
} from "@/capture-client";
import { pagePictures } from "@/lib/frames";
import { freshTracker } from "@/lib/github-app";
import { parseMaskSelectors } from "@/lib/mask";
import { trackerLabels } from "@/lib/tracker-labels";
import type { DraftRecord, FiledIssue } from "@/panel/drafts-db";
import type { TranscribePhase } from "@/panel/FlowStates";
import {
  CaptureCancelled,
  recordVoiceNote,
  startRecording,
  type CropRegion,
} from "@/panel/recorder";
import { applyInclude } from "@/panel/Review";
import type { PanelView } from "@/panel/Shell";
import { useSettings } from "@/store";
import { cropDataUrl, filedItem, Run, stubDraft } from "./run";

export type FlowState =
  | "idle"
  /** The area or element is picked; the recording starts with the next click. */
  | "armed"
  | "recording"
  | "voicenote"
  | "transcribing"
  | "review"
  | "sending"
  | "success"
  /** Agent mode: the capture was added to the agent's queue. */
  | "queued";

const INCLUDE_ALL = { errors: true, network: true, steps: true };

const settings = () => useSettings.getState();
const agentWrites = () => settings().ai.draftWriter === "agent";
/** The tracker's labels, when a draft is to pick from them. */
const labelsToOffer = async () => {
  const { ai, tracker } = settings();
  return ai.autoLabels && tracker ? trackerLabels(tracker) : undefined;
};
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** From "Start" to "Issue created": the panel's one capture at a time (see Run). */
export function useCaptureFlow({
  refresh,
  goTo,
  say,
}: {
  /** The saved captures changed. */
  refresh: () => void;
  goTo: (view: PanelView) => void;
  /** Announce something to screen readers. */
  say: (text: string) => void;
}) {
  const [state, setState] = useState<FlowState>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [phase, setPhase] = useState<TranscribePhase>("transcribe");
  const [writing, setWriting] = useState<DraftSoFar | null>(null);
  const [context, setContext] = useState<CaptureContext>();
  const [draft, setDraft] = useState<Ticket>(emptyTicket());
  const [filed, setFiled] = useState<FiledIssue | null>(null);
  const [result, setResult] = useState<SubmitResult | null>(null);
  /** Whether an attachment failure left the capture in Drafts. */
  const [keptAsDraft, setKeptAsDraft] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Something that went as it should, but away from where the user was looking. */
  const [notice, setNotice] = useState<string | null>(null);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [displayStream, setDisplayStream] = useState<MediaStream | null>(null);
  const [micAvailable, setMicAvailable] = useState(false);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [crop, setCrop] = useState<CropRegion | null>(null);
  const [include, setInclude] = useState(INCLUDE_ALL);
  const [includeVideo, setIncludeVideo] = useState(true);
  /** The user pressed Cancel while the issue was being created. */
  const [stopping, setStopping] = useState(false);
  const runRef = useRef<Run | null>(null);
  const sendingRef = useRef<AbortController | null>(null);
  const videoUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (state !== "recording" && state !== "voicenote") return;
    setElapsed(0);
    const id = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(id);
  }, [state]);

  const showVideo = (video: Blob | null) => {
    if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
    videoUrlRef.current = video && URL.createObjectURL(video);
    setVideoUrl(videoUrlRef.current);
  };

  const newRun = (saved?: DraftRecord): Run => {
    const run: Run = new Run((message) => {
      if (runRef.current === run) setError((e) => e ?? message);
    }, saved);
    runRef.current = run;
    return run;
  };

  /** Back to the start. The capture that was open keeps its saved copy. */
  const reset = (): Run | null => {
    const run = runRef.current;
    runRef.current = null;
    run?.end();
    showVideo(null);
    setAnalyser(null);
    setDisplayStream(null);
    setCrop(null);
    setContext(undefined);
    setDraft(emptyTicket());
    setFiled(null);
    setResult(null);
    setKeptAsDraft(false);
    setError(null);
    setNotice(null);
    setInclude(INCLUDE_ALL);
    setIncludeVideo(true);
    setState("idle");
    return run;
  };

  // ── Capturing ─────────────────────────────────────────────────────────────

  /** Ask for the area or element on the page. False when the user backed out. */
  const pick = async (run: Run): Promise<boolean> => {
    if (settings().capture.source === "area") {
      const a = await pickArea();
      if (!a?.rect) return false;
      run.crop = { rect: a.rect, viewport: a.viewport };
      return true;
    }
    const picked = await pickElement();
    if (!picked?.element?.rect) return false;
    run.element = picked.element;
    run.crop = { rect: picked.element.rect, viewport: picked.viewport };
    return true;
  };

  /** Start recording what happens on the page (and blur personal data when the user asked for
   *  it). Throws MaskUnavailable when the page can't be masked: never capture it unmasked behind
   *  the user's back. */
  const openSession = async (run: Run, trackSteps: boolean, onMaskFailed?: () => void) => {
    const { mask, maskSelectors } = settings().capture;
    const session = await startSession({
      trackSteps,
      mask: mask ? parseMaskSelectors(maskSelectors) : null,
      onMaskFailed,
    });
    if (run.over) session.stop();
    run.signal.throwIfAborted();
    run.session = session;
  };

  const captureError = (e: unknown) =>
    e instanceof MaskUnavailable
      ? "Speqify can't blur personal data on this page. Turn off “Blur personal data” to capture it anyway."
      : messageOf(e);

  const start = async () => {
    reset();
    const run = newRun();
    const { mode, source } = settings().capture;
    const needsCrop = source === "area" || source === "element";
    if (needsCrop && (!(await pick(run)) || run.over)) return;
    if (mode === "screenshot") return takeStill(run);
    if (needsCrop) {
      // The share prompt needs a click of its own; the one on Start went to the page's picker.
      setCrop(run.crop);
      setState("armed");
      return;
    }
    await record(run);
  };

  const pickAgain = async () => {
    const run = runRef.current;
    if (run && (await pick(run)) && !run.over) setCrop(run.crop);
  };

  /** Share the screen and record. Runs right inside a click, which the share prompt needs. */
  const record = async (run: Run) => {
    const { capture, ai } = settings();
    setError(null);
    // The agent's queue transcribes in the background, where nobody waits for it.
    run.live = agentWrites() ? null : listen(ai);
    try {
      const rec = await startRecording({
        mic: capture.mic,
        source: capture.source,
        quality: capture.quality,
        cursor: capture.cursor,
        crop: run.crop,
        subscribeClicks: capture.cursor ? onLiveClick : undefined,
        onEnded: () => void stop(run),
        onPiece: run.keepPiece,
        listener: run.live,
        // The session (and the mask) starts after the share prompt, so that keeps the click's
        // activation, but before the first recorded frame.
        beforeRecord: async () => {
          await openSession(run, capture.repro, () => {
            // A page opened during the recording can't be masked: stop rather than record it.
            // (After Stop, the session can still be following the tab: nothing to stop then.)
            if (run.over || run.stopped) return;
            run.maskFailed = true;
            setError(
              "Speqify couldn't blur personal data on the page that just opened, so it stopped the recording. Its last moments may show that page; check the recording before you attach it.",
            );
            void stop(run);
          });
          await run.protect({ context: run.withFindings(await run.session!.context()) });
        },
      });
      if (run.over) return rec.cancel();
      run.recorder = rec;
      void run.update({
        recordedAt: rec.startedAt,
        undrafted: rec.micAvailable || undefined,
      });
      setCrop(null);
      setDisplayStream(rec.previewStream);
      setAnalyser(rec.analyser);
      setMicAvailable(rec.micAvailable);
      setState("recording");
      if (rec.micAvailable) warmUp(ai, labelsToOffer());
      // The mask can fail while the recorder is still being set up (the microphone prompt).
      if (run.maskFailed) void stop(run);
    } catch (e) {
      const left = run.over;
      run.end();
      await run.discard();
      if (left) return;
      setCrop(null);
      setState("idle");
      if (!(e instanceof CaptureCancelled)) setError(captureError(e));
    }
  };

  /** The recording is over: Stop, the end of the share, or a page that couldn't be masked. */
  const stop = async (run: Run) => {
    const rec = run.recorder;
    run.recorder = null; // the reasons to stop can come together
    if (!rec) return;
    run.stopped = true;
    const durationMs = Date.now() - rec.startedAt;
    const video = await rec.stop();
    const page = await (run.session?.context() ?? getContext());
    run.stopSession();
    if (run.over) return;
    setAnalyser(null);
    setDisplayStream(null);
    await captured(
      run,
      { context: run.withFindings(page), video, durationMs },
      rec.micAvailable && Boolean(video),
    );
  };

  /** A screenshot, then a voice note about it (microphone on). */
  const takeStill = async (run: Run) => {
    const { capture, ai } = settings();
    setError(null);
    let shown: CaptureContext;
    try {
      await openSession(run, false);
      const shot = await captureScreenshot();
      const page = await run.session!.context();
      run.stopSession();
      const screenshot = shot && run.crop ? await cropDataUrl(shot, run.crop) : shot;
      if (run.over) return;
      shown = { ...page, element: run.element ?? undefined, screenshot: screenshot ?? undefined };
    } catch (e) {
      const left = run.over;
      run.end();
      if (!left) setError(captureError(e));
      return;
    }
    if (capture.mic) {
      await run.protect({ context: shown, undrafted: true });
      // Without a microphone, or when it's refused, go on without a note.
      run.live = agentWrites() ? null : listen(ai);
      const note = await recordVoiceNote(run.keepPiece, run.live).catch(() => null);
      if (run.over) return note?.cancel();
      if (note) {
        run.voiceNote = note;
        setContext(shown);
        setAnalyser(note.analyser);
        setState("voicenote");
        warmUp(ai, labelsToOffer());
        return;
      }
    }
    await captured(run, { context: shown }, false);
  };

  const stopNote = async (run: Run) => {
    const note = run.voiceNote;
    run.voiceNote = null;
    if (!note) return;
    const audio = await note.stop();
    if (run.over) return;
    setAnalyser(null);
    await captured(run, { context: run.record.context, audio }, Boolean(audio));
  };

  /** Everything is captured: save it, then hand it to whoever writes the issue. */
  const captured = async (run: Run, change: Partial<DraftRecord>, hasNote: boolean) => {
    const ticket = stubDraft(change.context);
    showVideo(change.video ?? null);
    setContext(change.context);
    if (agentWrites()) return enqueue(run, { ...change, ticket }, hasNote);
    void run
      .finish({ ...change, ticket, title: ticket.title, undrafted: hasNote || undefined })
      .then(refresh);
    if (hasNote) await draftFrom(run);
    else review(ticket);
  };

  /** Agent mode: put the capture in the agent's queue. One without a voice note is held there
   *  until the user leaves the end-of-capture screen, so a half-typed note is never sent. */
  const enqueue = async (run: Run, change: Partial<DraftRecord>, hasNote: boolean) => {
    const queued = await run.finish({
      ...change,
      title: "",
      autosaved: undefined,
      undrafted: undefined,
      queue: hasNote ? { state: "transcribing" } : { state: "waiting", held: true },
    });
    if (run.over) return;
    if (!queued) {
      // Couldn't store it: don't lose the capture, let the user finish it by hand.
      run.record = { ...run.record, queue: undefined };
      return review(run.record.ticket);
    }
    refresh();
    setState("queued");
  };

  // ── Writing the issue ─────────────────────────────────────────────────────

  const review = (ticket: Ticket) => {
    setDraft(ticket);
    setState("review");
  };

  /** Turn the voice note into text, and the text into a draft. The model never sees the video,
   *  so with no speech there is nothing to draft from: the user fills in the form. */
  const draftFrom = async (run: Run) => {
    const { ai, templates } = settings();
    const { context: ctx, audio, video } = run.record;
    // Left undrafted, so resuming it later (with a model set up) still drafts it.
    if (!transcribeReady(ai)) return review(stubDraft(ctx));
    setPhase("transcribe");
    setWriting(null);
    setState("transcribing");
    // Read the tracker's labels while transcribing, so the draft picks from them.
    const labels = labelsToOffer();
    let transcript = "";
    try {
      const heard = await run.live?.finish().catch((e: unknown) => {
        console.warn("[speqify] Couldn't transcribe the note while it was being recorded", e);
        return null;
      });
      if (run.over) return;
      const note = heard ?? (await transcribeAudio(ai, audio ?? video, run.signal));
      if (run.over) return;
      transcript = note.text;
      const problem = notUnderstood(note);
      if (problem) {
        // Left undrafted, so it can be heard again in another language.
        setError(
          `${problem} and open this capture again from Drafts. Or describe the issue below.`,
        );
        return review(stubDraft(ctx));
      }
      void run.update({ transcript, noteLang: note.lang });
      setPhase("draft");
      const ticket =
        draftReady(ai) && transcript.trim()
          ? await draftTicket(ai, note, {
              context: ctx,
              templates,
              labels: await labels,
              pictures: () => pagePictures(run.record),
              signal: run.signal,
              onProgress: (soFar) => run.over || setWriting(soFar),
            })
          : stubDraft(ctx, transcript);
      if (run.over) return;
      review(ticket);
      void run
        .update({
          ticket,
          title: ticket.title,
          undrafted: undefined,
          audio: null,
          queue: undefined, // written here, so no longer the agent's
        })
        .then(refresh);
    } catch (e) {
      if (run.over) return;
      setError(messageOf(e));
      review(stubDraft(ctx, transcript));
    }
  };

  /** The capture this render shows. An edit that comes late (labels read from the tracker, a
   *  picture being marked up) is an edit of this one, whatever has been opened since. */
  const shown = runRef.current;

  const edit = (ticket: Ticket) => {
    if (!shown || shown.over) return;
    setDraft(ticket);
    shown.edit(ticket);
    // The user writes it now, not the agent it was queued for.
    if (shown.record.queue && !agentWrites()) void shown.update({ queue: undefined });
  };

  /** The user drew on the screenshot. */
  const editContext = (next: CaptureContext) => {
    if (!shown || shown.over) return;
    setContext(next);
    void shown.update({ context: next });
  };

  // ── Leaving ───────────────────────────────────────────────────────────────

  /** Throw the capture away. */
  const discard = () => {
    const run = reset();
    void run?.discard().then(refresh);
    if (agentWrites() && run?.record.queue) goTo("queue");
  };

  /** Leave it for later without a decision (Escape, or Cancel while it's being drafted). */
  const leave = () => {
    // There is no saved copy to go back to: only Discard throws the capture away.
    if (state === "review" && !runRef.current?.stored) return;
    const run = reset();
    if (!run) return;
    void run.saved().then(refresh);
    if (run.record.queue && agentWrites()) return goTo("queue");
    if (run.stored)
      setNotice(
        agentWrites()
          ? "The capture is in the queue, under Saved drafts."
          : "The capture is in Drafts.",
      );
  };

  const saveForLater = async () => {
    const run = runRef.current;
    if (!run) return;
    const title = draft.title.trim() || "Untitled capture";
    const ok = await run.save({ ticket: draft, title, autosaved: undefined, queue: undefined });
    if (!ok || run.over) return;
    reset();
    refresh();
    goTo(agentWrites() ? "queue" : "drafts");
  };

  /** Open a saved capture. `byHand`: for the user to write, even if its note is still sound. */
  const resume = (rec: DraftRecord, byHand = false) => {
    reset();
    const run = newRun(rec);
    const q = rec.queue;
    // Its note was never drafted: the panel closed too soon, or it was queued for the agent
    // before the user switched writers.
    const undrafted =
      rec.undrafted ||
      (!agentWrites() &&
        q &&
        (q.state === "transcribing" || q.state === "needsVoice" || q.failure === "transcribe"));
    showVideo(rec.video);
    setContext(rec.context);
    setFiled(rec.filed ?? null);
    goTo("home");
    if (byHand || !undrafted || !(rec.audio || rec.video)) return review(rec.ticket);
    if (agentWrites()) void enqueue(run, {}, true);
    else void draftFrom(run);
  };

  // ── Creating the issue ────────────────────────────────────────────────────

  const send = async () => {
    const run = runRef.current;
    const { tracker } = settings();
    if (!run || !tracker || sendingRef.current) return;
    const sending = new AbortController();
    sendingRef.current = sending;
    setStopping(false);
    setError(null);
    setState("sending");
    // Attach the recording only when kept (checkbox) and the tracker can host it.
    const video = includeVideo && attachesRecording(tracker) ? run.record.video : null;
    try {
      const res = await submitTicket(await freshTracker(tracker), {
        ticket: draft,
        context: applyInclude(context, include),
        video,
        signal: sending.signal,
        onCreated: (issue) => void run.filed(issue),
      });
      const queued = agentWrites() && run.record.queue;
      let kept = false;
      if (queued) {
        // The created issue stays listed in the queue.
        const item = filedItem({ ...run.record, ticket: draft, context }, res, Boolean(video));
        kept = (await run.save(item)) && Boolean(item.video);
        say(`Issue created: ${res.key ?? res.id}, ${draft.title}.`);
      } else if (video && res.attachmentWarnings?.length) {
        // The capture holds the only copy of the recording.
        kept = await run.save({ ticket: draft, title: draft.title, autosaved: undefined });
      } else await run.discard();
      refresh();
      setKeptAsDraft(kept);
      setResult(res);
      setState("success");
    } catch (e) {
      // Stopped before the tracker was asked for the issue: there is none.
      if (!(sending.signal.aborted && e === sending.signal.reason)) setError(messageOf(e));
      setFiled(run.record.filed ?? null);
      setState("review");
    } finally {
      sendingRef.current = null;
    }
  };

  /** Stop creating the issue. Waits to hear whether the tracker has it already. */
  const stopSending = () => {
    setStopping(true);
    sendingRef.current?.abort();
  };

  /** Stop, wherever it was pressed: the panel, or the shortcut on the page. */
  const stopRecording = () => {
    const run = runRef.current;
    if (!run) return;
    void stop(run);
    void stopNote(run);
  };

  return {
    state,
    elapsed,
    phase,
    /** The draft as far as it's written, when the model says. */
    writing,
    context,
    draft,
    filed,
    result,
    keptAsDraft,
    error,
    notice,
    analyser,
    displayStream,
    micAvailable,
    videoUrl,
    crop,
    include,
    includeVideo,
    stopping,
    /** The capture that is open, as it is saved. */
    record: runRef.current?.record ?? null,

    setInclude,
    setIncludeVideo,
    setNotice,
    setError,
    reset,
    start,
    startArmed: () => void (runRef.current && record(runRef.current)),
    pickAgain,
    stopRecording,
    setMic: (on: boolean) => runRef.current?.recorder?.setMicEnabled(on),
    edit,
    editContext,
    discard,
    leave,
    saveForLater,
    resume,
    send,
    stopSending,
    /** Show the transcribing screen for a note the agent's queue is still transcribing. */
    waitForNote: () => {
      reset();
      setPhase("transcribe");
      setWriting(null);
      setState("transcribing");
    },
  };
}

export type CaptureFlow = ReturnType<typeof useCaptureFlow>;
