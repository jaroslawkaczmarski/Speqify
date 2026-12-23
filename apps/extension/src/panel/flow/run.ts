import {
  emptyTicket,
  type CaptureContext,
  type ElementInfo,
  type SubmitResult,
  type Ticket,
} from "@speqify/core";
import type { LiveTranscript } from "@/ai/live";
import type { CaptureSession } from "@/capture-client";
import {
  appendPiece,
  deleteDraft,
  holdRecording,
  newDraftId,
  saveDraft,
  updateDraft,
  type DraftRecord,
} from "@/panel/drafts-db";
import type { ActiveRecorder, CropRegion, VoiceNote } from "@/panel/recorder";

/** How often what happened on the page is saved while recording. */
const CONTEXT_EVERY_MS = 5000;
/** How long after the last keystroke an edited draft is saved. */
const EDIT_DELAY_MS = 500;

/**
 * One capture, from Start (or Resume) until it is filed, saved for later or thrown away.
 *
 * Everything that belongs to it lives here, not in the panel: work still going on for a capture
 * the user left (a transcription, a draft, the screen-share prompt) finds its own run `over` and
 * can't touch the next one.
 *
 * It also keeps the copy on disk that survives the panel closing. Writes go one after another, so
 * a slow save of a long recording can't undo a later change.
 */
export class Run {
  /** Also the id of its saved copy. */
  readonly id: string;
  /** The saved copy, or what it will be. */
  record: DraftRecord;
  /** What the picker returned, for "area" and "element". */
  crop: CropRegion | null = null;
  element: ElementInfo | null = null;
  session: CaptureSession | null = null;
  recorder: ActiveRecorder | null = null;
  voiceNote: VoiceNote | null = null;
  /** The note, transcribed while it's being recorded. */
  live: LiveTranscript | null = null;
  /** A page opened during the recording couldn't be blurred: the recording must stop. */
  maskFailed = false;
  /** The recording was stopped, not only being set up. */
  stopped = false;
  /** Whether the saved copy is there, as far as this run knows. */
  stored: boolean;

  private readonly ended = new AbortController();
  private writes: Promise<unknown> = Promise.resolve();
  private releaseLock: (() => void) | null = null;
  private contextTimer: ReturnType<typeof setInterval> | undefined;
  private editTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    /** The saved copy can't be written (no space left): the user should know. */
    private readonly onSaveFailed: (message: string) => void,
    saved?: DraftRecord,
  ) {
    this.id = saved?.id ?? newDraftId();
    this.stored = Boolean(saved);
    this.record = saved ?? {
      id: this.id,
      createdAt: Date.now(),
      title: "",
      ticket: emptyTicket(),
      transcript: "",
      video: null,
      autosaved: true,
    };
  }

  /** The user moved on: nothing more may come of this run. */
  get over(): boolean {
    return this.ended.signal.aborted;
  }
  /** Aborts when the user moves on. */
  get signal(): AbortSignal {
    return this.ended.signal;
  }

  /** Release the screen, the microphone and the page. The saved copy stays. */
  end(): void {
    this.ended.abort();
    this.live?.cancel();
    this.live = null;
    this.recorder?.cancel();
    this.recorder = null;
    this.voiceNote?.cancel();
    this.voiceNote = null;
    this.stopSession();
    this.stopProtecting();
    if (this.editTimer) this.saveEdits();
  }

  stopSession(): void {
    this.session?.stop();
    this.session = null;
  }

  /** Do this after everything written before it. */
  private write<T>(fn: () => Promise<T>): Promise<T | undefined> {
    const done = this.writes.then(fn).catch((e: unknown) => {
      this.onSaveFailed(
        `Speqify couldn’t keep a copy of this capture on this device (${e instanceof Error ? e.message : String(e)}). Don’t close the panel before you create the issue.`,
      );
      return undefined;
    });
    this.writes = done;
    return done;
  }

  /** Save the capture as it is now. False when it couldn't be. */
  async save(change: Partial<DraftRecord> = {}): Promise<boolean> {
    clearTimeout(this.editTimer);
    this.editTimer = undefined;
    this.record = { ...this.record, ...change };
    const rec = this.record;
    this.stored = Boolean(await this.write(() => saveDraft(rec).then(() => true)));
    return this.stored;
  }

  /** Change the saved copy, which someone else may have changed or deleted meanwhile. */
  async update(change: Partial<DraftRecord>): Promise<void> {
    this.record = { ...this.record, ...change };
    await this.write(() => updateDraft(this.id, (d) => ({ ...d, ...change })));
  }

  /** The user edited the draft: save it once they pause. It is theirs from now on, so the note
   *  isn't drafted again when the capture is resumed. */
  edit(ticket: Ticket): void {
    this.record = { ...this.record, ticket, title: ticket.title, undrafted: undefined };
    clearTimeout(this.editTimer);
    this.editTimer = setTimeout(() => this.saveEdits(), EDIT_DELAY_MS);
  }
  private saveEdits(): void {
    clearTimeout(this.editTimer);
    this.editTimer = undefined;
    const { ticket, title } = this.record;
    void this.update({ ticket, title, undrafted: undefined });
  }

  /** The tracker has the issue now. Saved at once: if the panel closes while the recording is
   *  still uploading, the capture must not look unfiled. */
  async filed(issue: SubmitResult): Promise<void> {
    await this.update({ filed: { key: issue.key ?? issue.id, url: issue.url } });
  }

  /** Delete the saved copy (thrown away, or filed). */
  async discard(): Promise<void> {
    clearTimeout(this.editTimer);
    this.editTimer = undefined;
    await this.write(() => deleteDraft(this.id));
  }

  /** Resolves once everything so far is on disk. */
  async saved(): Promise<void> {
    await this.writes;
  }

  // ── While recording ───────────────────────────────────────────────────────

  /** From here on, a panel that closes leaves what was recorded so far (see drafts-db). */
  async protect(change: Partial<DraftRecord>): Promise<void> {
    this.releaseLock = await holdRecording(this.id);
    if (this.over) return this.stopProtecting();
    void this.save({ ...change, recording: true });
    this.contextTimer = setInterval(() => {
      void this.session?.context().then((ctx) => {
        if (!this.over && this.record.recording && this.session)
          void this.update({ context: this.withFindings(ctx) });
      });
    }, CONTEXT_EVERY_MS);
  }

  keepPiece = (piece: Blob, n: number): void => {
    void this.write(() => appendPiece(this.id, n, piece));
  };

  /** The recording is over: save it whole. */
  async finish(change: Partial<DraftRecord>): Promise<boolean> {
    clearInterval(this.contextTimer);
    const ok = await this.save({ ...change, recording: undefined });
    this.stopProtecting();
    return ok;
  }

  private stopProtecting(): void {
    clearInterval(this.contextTimer);
    this.releaseLock?.();
    this.releaseLock = null;
  }

  /** The page's context with the picked element and the screenshot. */
  withFindings(ctx: CaptureContext): CaptureContext {
    return {
      ...ctx,
      element: this.element ?? undefined,
      screenshot: this.record.context?.screenshot,
    };
  }
}

/** A queued capture whose issue was created: what its row in the queue shows. The recording and
 *  the page's context go, unless the recording couldn't be attached: then this is its only copy. */
export function filedItem(rec: DraftRecord, res: SubmitResult, hadVideo: boolean): DraftRecord {
  const warning = hadVideo ? (res.attachmentWarnings ?? []).join(" ") : "";
  return {
    ...rec,
    title: rec.ticket.title,
    context: warning ? rec.context : undefined,
    video: warning ? rec.video : null,
    audio: null,
    filed: undefined,
    queue: {
      state: "created",
      agent: rec.queue?.agent,
      issueKey: res.key ?? res.id,
      issueUrl: res.url,
      reason: warning || undefined,
    },
  };
}

export function hostOf(url: string | undefined): string {
  if (!url) return "the page";
  try {
    return new URL(url).hostname;
  } catch {
    return "the page";
  }
}

/** The draft of a capture no AI wrote: the note as it was said. */
export function stubDraft(ctx?: CaptureContext, transcript?: string): Ticket {
  const note = transcript?.trim();
  return {
    ...emptyTicket(),
    type: "bug",
    title: note ? note.slice(0, 80) : `Issue on ${hostOf(ctx?.page.url)}`,
    // With no voice note there's nothing to draft from: leave the description to the user.
    description: note ?? "",
  };
}

/** Crop a captured screenshot data URL to a picked region (CSS px → image px). */
export async function cropDataUrl(dataUrl: string, crop: CropRegion): Promise<string> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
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
