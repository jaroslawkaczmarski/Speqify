// Still frames from a recording, for an agent that can look at images but not at video.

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

/** Frames of `video` at the given moments (ms from its start), scaled to at most 1280 px. */
export async function framesAt(video: Blob, moments: number[]): Promise<Frame[]> {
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
export function frameMoments(stepsMs: number[], durationMs: number, max = 6): number[] {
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
