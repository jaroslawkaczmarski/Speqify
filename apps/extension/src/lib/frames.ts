// Pictures of a capture (its screenshot, moments of its recording) for a model that can look at
// images but not at video.
import type { DraftRecord } from "@/panel/drafts-db";

export interface Frame {
  /** Base64 JPEG, without the data: prefix. */
  data: string;
  mimeType: "image/jpeg";
  /** Milliseconds from the start of the recording. */
  atMs: number;
}

const MAX_SIDE = 1280;

/** A data-URL image as base64 JPEG of at most `maxSide` px on its long side. */
export async function scaledJpeg(
  dataUrl: string,
  maxSide = 1568,
): Promise<{ data: string; mimeType: "image/jpeg" }> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight, 1));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { data: canvas.toDataURL("image/jpeg", 0.85).split(",")[1] ?? "", mimeType: "image/jpeg" };
}

/** Frames of a recording at its steps' moments and its end, at most `max`. Throws when the
 *  browser can't read the recording. */
export async function recordingFrames(
  rec: Pick<DraftRecord, "video" | "recordedAt" | "durationMs" | "context">,
  max?: number,
): Promise<Frame[]> {
  const start = rec.recordedAt;
  if (!rec.video || !start) return [];
  const steps = (rec.context?.steps ?? []).map((s) => s.at - start).filter((t) => t >= 0);
  const duration = rec.durationMs ?? (steps.length ? Math.max(...steps) + 2000 : 10_000);
  return framesAt(rec.video, frameMoments(steps, duration, max));
}

/** What a model that writes the issue gets to see, as data URLs: the screenshot, or a few moments
 *  of the recording. */
export async function pagePictures(rec: DraftRecord): Promise<string[]> {
  const shot = rec.context?.screenshot;
  const pictures = shot ? [await scaledJpeg(shot)] : await recordingFrames(rec, 4);
  return pictures.map((p) => `data:${p.mimeType};base64,${p.data}`);
}

/** Frames of `video` at the given moments (ms from its start), scaled to at most 1280 px. */
async function framesAt(video: Blob, moments: number[]): Promise<Frame[]> {
  const url = URL.createObjectURL(video);
  const el = document.createElement("video");
  el.muted = true;
  el.preload = "auto";
  el.src = url;
  try {
    await once(el, "loadedmetadata");
    const duration = await durationOf(el);
    const scale = Math.min(1, MAX_SIDE / Math.max(el.videoWidth, el.videoHeight, 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(el.videoWidth * scale);
    canvas.height = Math.round(el.videoHeight * scale);
    const g = canvas.getContext("2d");
    if (!g || !canvas.width) return [];
    const frames: Frame[] = [];
    for (const atMs of moments) {
      const t = Math.min(Math.max(atMs / 1000, 0), Math.max(duration - 0.05, 0));
      el.currentTime = t;
      await once(el, "seeked");
      g.drawImage(el, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/jpeg", 0.8).split(",")[1] ?? "";
      if (data) frames.push({ data, mimeType: "image/jpeg", atMs: Math.round(t * 1000) });
    }
    return frames;
  } finally {
    el.removeAttribute("src");
    el.load();
    URL.revokeObjectURL(url);
  }
}

/** The moments worth a frame: just after each step (when the page has reacted), and the end.
 *  At most `max`, spread over the steps when there are more. */
function frameMoments(stepsMs: number[], durationMs: number, max = 6): number[] {
  const after = stepsMs.map((t) => t + 700).filter((t) => t < durationMs);
  const picked =
    after.length <= max - 1
      ? after
      : Array.from(
          { length: max - 1 },
          (_, i) => after[Math.round((i * (after.length - 1)) / (max - 2))]!,
        );
  const end = Math.max(durationMs - 300, 0);
  const moments = [...picked, end];
  if (moments.length === 1 && durationMs > 4000) {
    // No steps: a few frames spread over the recording.
    return [0.15, 0.5, 0.85].map((f) => Math.round(durationMs * f)).concat(end);
  }
  return [...new Set(moments.map((t) => Math.round(t)))].sort((a, b) => a - b);
}

/** Wait for a media event, or fail after `ms`: a recording the browser can't seek mustn't
 *  hold up the agent. */
function once(el: HTMLVideoElement, event: string, ms = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (fn: () => void) => {
      clearTimeout(timer);
      el.removeEventListener(event, ok);
      el.removeEventListener("error", bad);
      fn();
    };
    const ok = () => done(resolve);
    const bad = () => done(() => reject(new Error("The recording can't be read.")));
    const timer = setTimeout(
      () => done(() => reject(new Error("The recording can't be read."))),
      ms,
    );
    el.addEventListener(event, ok);
    el.addEventListener("error", bad);
  });
}

/** MediaRecorder's WebM has no duration in its header ("Infinity") until the player has seen
 *  the end: seek far past it once to learn the real length. */
async function durationOf(el: HTMLVideoElement): Promise<number> {
  if (Number.isFinite(el.duration)) return el.duration;
  el.currentTime = Number.MAX_SAFE_INTEGER;
  await once(el, "seeked");
  // Where the far seek landed is the end, if the duration still isn't known.
  const d = Number.isFinite(el.duration) ? el.duration : el.currentTime;
  el.currentTime = 0;
  await once(el, "seeked");
  return d;
}
