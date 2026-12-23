import { browser } from "#imports";
import type { SoundListener } from "@/ai/live";
import type { AreaRect } from "@/messaging";
import type { CaptureDefaults } from "@/store";

export interface ActiveRecorder {
  /** What's actually being recorded — bind THIS to the preview so the crop shows. */
  previewStream: MediaStream;
  /** Mic frequency analyser for the waveform. Null if mic unavailable/denied. */
  analyser: AnalyserNode | null;
  /** True if a mic track was acquired. */
  micAvailable: boolean;
  /** When the first frame was recorded (epoch ms), to match recorded steps to the video. */
  startedAt: number;
  setMicEnabled: (enabled: boolean) => void;
  /** Returns the recorded webm (screen + mic voiceover), or null. */
  stop: () => Promise<Blob | null>;
  cancel: () => void;
}

export interface LiveClick {
  x: number;
  y: number;
  viewport: { w: number; h: number };
}

export interface CropRegion {
  rect: AreaRect;
  viewport: { w: number; h: number };
}

export interface StartOptions {
  mic: boolean;
  source: CaptureDefaults["source"];
  quality: CaptureDefaults["quality"];
  /** Draw a highlight ring on each click (current-tab modes only). */
  cursor: boolean;
  /**
   * Crop region for "area"/"element" sources, already chosen by the user (in
   * the panel, before this call) so the screen-share gesture stays fresh.
   */
  crop?: CropRegion | null;
  /** Subscribe to live click coords (for cursor rings). Returns an unsubscribe fn. */
  subscribeClicks?: (cb: (c: LiveClick) => void) => () => void;
  /** Called if the user ends screen sharing from the browser UI. */
  onEnded?: () => void;
  /**
   * Awaited after the share prompt and before the first frame is recorded (e.g. to mask the
   * page). Runs after getDisplayMedia so it can't use up the click's user activation. If it
   * throws, the screen share is stopped and the error is rethrown.
   */
  beforeRecord?: () => Promise<void>;
  /** The recording so far, about a second at a time, to keep it safe while it runs. */
  onPiece?: OnPiece;
  /** Gets what the microphone hears while it's being recorded. */
  listener?: SoundListener | null;
}

/** The next piece of the file being recorded, numbered from 0. */
export type OnPiece = (piece: Blob, n: number) => void;

export class CaptureCancelled extends Error {}

const HEIGHTS: Record<CaptureDefaults["quality"], number> = { "720": 720, "1080": 1080, "1440": 1440 };
const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);

/** What else is done with the microphone's sound while it's recorded. */
interface MicSound {
  /** Level data for the waveform, or null when the browser can't give it (recording goes on). */
  analyser: AnalyserNode | null;
  close: () => void;
}

function openMicSound(mic: MediaStream, listener?: SoundListener | null): MicSound {
  try {
    const AC: typeof AudioContext =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.7;
    const source = ctx.createMediaStreamSource(mic);
    source.connect(analyser);
    if (listener)
      passOn(ctx, source, listener).catch((e: unknown) =>
        console.warn("[speqify] Couldn't listen to the note while recording it", e),
      );
    return {
      analyser,
      close: () => {
        listener?.end();
        void ctx.close();
      },
    };
  } catch {
    return { analyser: null, close: () => listener?.end() };
  }
}

/** Hand `listener` the sound from `source`, block by block. */
async function passOn(ctx: AudioContext, source: AudioNode, listener: SoundListener) {
  await ctx.audioWorklet.addModule(browser.runtime.getURL("/sound-tap.js"));
  const tap = new AudioWorkletNode(ctx, "sound-tap", {
    numberOfOutputs: 0,
    channelCount: 1,
    channelCountMode: "explicit",
  });
  tap.port.onmessage = (e: MessageEvent<Float32Array<ArrayBuffer>>) =>
    listener.hear(e.data, ctx.sampleRate);
  source.connect(tap);
}

/** Record a stream into one WebM file. `cleanup` runs once, when the recording ends. */
function recordFile(
  stream: MediaStream,
  kind: "video" | "audio",
  cleanup: () => void,
  onPiece?: OnPiece,
): { stop: () => Promise<Blob | null>; cancel: () => void } {
  const best = kind === "video" ? "video/webm;codecs=vp9,opus" : "audio/webm;codecs=opus";
  const mimeType = MediaRecorder.isTypeSupported(best) ? best : `${kind}/webm`;
  const pieces: Blob[] = [];
  let cancelled = false;
  const mr = new MediaRecorder(stream, { mimeType });
  mr.ondataavailable = (e) => {
    if (cancelled || !e.data?.size) return;
    pieces.push(e.data);
    onPiece?.(e.data, pieces.length - 1);
  };
  // Resolves after the last piece, also when the recorder stops by itself because the user ended
  // the screen share.
  const stopped = new Promise<void>((resolve) => (mr.onstop = () => resolve()));
  mr.start(1000); // 1s timeslice so an instant stop still flushes a final chunk
  return {
    stop: async () => {
      if (mr.state !== "inactive") mr.stop();
      await stopped;
      cleanup();
      return pieces.length ? new Blob(pieces, { type: mimeType }) : null;
    },
    cancel: () => {
      cancelled = true;
      if (mr.state !== "inactive") mr.stop();
      cleanup();
    },
  };
}

/**
 * Records the screen (getDisplayMedia) with an optional mic voiceover.
 *
 * For "area"/"element" (and when cursor highlight is on) the frames are piped
 * through a canvas so we can crop to a region and paint click rings; "window"
 * records the raw surface directly. Cropping/rings assume a current-tab capture,
 * since only then do page CSS coordinates map onto the captured frame.
 *
 * Throws CaptureCancelled if the user dismisses the screen-share picker.
 */
export async function startRecording(opts: StartOptions): Promise<ActiveRecorder> {
  const { mic, source, quality, cursor, crop = null, subscribeClicks, onEnded, beforeRecord } =
    opts;
  if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === "undefined") {
    throw new Error("Screen recording isn't supported in this browser.");
  }

  // 1) Screen (required) — opens the browser's surface picker. MUST be the first
  // await after the click, or the user-activation needed by getDisplayMedia expires.
  const videoConstraints: MediaTrackConstraints & { cursor?: string } = {
    frameRate: 30,
    height: { ideal: HEIGHTS[quality] },
    cursor: cursor ? "always" : "motion",
  };
  // Use the standard surface picker for every source. `preferCurrentTab` is
  // unreliable when getDisplayMedia is called from a side panel (it can reject
  // without showing any picker), so we let the user pick the surface — for
  // area/element they should choose "This tab" for the crop to line up.
  const displayOptions = { video: videoConstraints, audio: false } as DisplayMediaStreamOptions;

  let displayStream: MediaStream;
  try {
    displayStream = await navigator.mediaDevices.getDisplayMedia(displayOptions);
  } catch (err) {
    const e = err as DOMException;
    // The user dismissing the picker is a cancel; anything else is a real error
    // we should surface rather than silently swallow.
    if (e?.name === "NotAllowedError" || e?.name === "AbortError") {
      throw new CaptureCancelled(e.message || "Screen share cancelled");
    }
    throw new Error(`Couldn't start screen capture: ${e?.message || String(err)}`, { cause: err });
  }

  if (beforeRecord) {
    try {
      await beforeRecord();
    } catch (err) {
      for (const t of displayStream.getTracks()) t.stop();
      throw err;
    }
  }

  // 2) Mic (optional voiceover).
  let micStream: MediaStream | null = null;
  if (mic) {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      micStream = null; // denied / no device — keep recording video only
    }
  }

  // The user can end the share while the microphone prompt is still open.
  if (displayStream.getVideoTracks()[0]?.readyState === "ended") {
    micStream?.getTracks().forEach((t) => t.stop());
    throw new CaptureCancelled("The screen share ended");
  }

  const sound = micStream && openMicSound(micStream, opts.listener);

  // Decide pipeline: canvas (crop and/or click rings) vs. raw passthrough.
  const useCanvas = source !== "window" && (Boolean(crop) || cursor);

  // Resources created by the canvas pipeline, torn down on cleanup.
  let stopDrawing: (() => void) | null = null;
  let previewVideo: HTMLVideoElement | null = null;
  let canvasStream: MediaStream | null = null;
  let unsubscribe: (() => void) | null = null;

  let recordStream: MediaStream;
  if (useCanvas) {
    recordStream = await buildCanvasStream();
  } else {
    const tracks = [...displayStream.getVideoTracks(), ...(micStream ? micStream.getAudioTracks() : [])];
    recordStream = new MediaStream(tracks);
  }

  const cleanup = () => {
    stopDrawing?.();
    unsubscribe?.();
    canvasStream?.getTracks().forEach((t) => t.stop());
    if (previewVideo) {
      previewVideo.srcObject = null;
      previewVideo = null;
    }
    displayStream.getTracks().forEach((t) => t.stop());
    micStream?.getTracks().forEach((t) => t.stop());
    sound?.close();
  };
  const file = recordFile(recordStream, "video", cleanup, opts.onPiece);
  const startedAt = Date.now();
  if (sound) opts.listener?.begin();

  // User clicked the browser's "Stop sharing".
  displayStream.getVideoTracks()[0]?.addEventListener("ended", () => onEnded?.());

  return {
    previewStream: useCanvas ? recordStream : displayStream,
    analyser: sound?.analyser ?? null,
    micAvailable: Boolean(micStream),
    startedAt,
    setMicEnabled: (enabled) => micStream?.getAudioTracks().forEach((t) => (t.enabled = enabled)),
    stop: file.stop,
    cancel: file.cancel,
  };

  // ── canvas crop + click-ring compositor ─────────────────────────────────
  async function buildCanvasStream(): Promise<MediaStream> {
    const video = document.createElement("video");
    previewVideo = video;
    video.muted = true;
    video.srcObject = displayStream;
    await video.play().catch(() => {});
    // Wait for real dimensions.
    if (!video.videoWidth) {
      await new Promise<void>((res) => {
        video.onloadedmetadata = () => res();
        setTimeout(res, 1000);
      });
    }
    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;

    // Map the picked CSS region onto captured-frame pixels.
    const refW = crop?.viewport.w || vw;
    const refH = crop?.viewport.h || vh;
    const sx = vw / refW;
    const sy = vh / refH;

    let cropPx = { x: 0, y: 0, w: vw, h: vh };
    if (crop) {
      const r: AreaRect = crop.rect;
      // Clamp w/h to the space REMAINING from x/y, not the full frame — otherwise a
      // region near the right/bottom edge makes the drawImage source rect overflow.
      const x = Math.max(0, Math.round(r.x * sx));
      const y = Math.max(0, Math.round(r.y * sy));
      cropPx = {
        x,
        y,
        w: Math.min(vw - x, Math.round(r.w * sx)),
        h: Math.min(vh - y, Math.round(r.h * sy)),
      };
    }
    const canvas = document.createElement("canvas");
    canvas.width = even(cropPx.w);
    canvas.height = even(cropPx.h);
    const ctx = canvas.getContext("2d")!;

    // Active click rings (canvas-space center + start time).
    const rings: { cx: number; cy: number; born: number }[] = [];
    if (cursor && subscribeClicks) {
      unsubscribe = subscribeClicks((c) => {
        const fx = (c.x * (vw / c.viewport.w)) - cropPx.x;
        const fy = (c.y * (vh / c.viewport.h)) - cropPx.y;
        rings.push({ cx: fx, cy: fy, born: performance.now() });
        animateRings();
      });
    }

    const RING_MS = 650;
    const paint = () => {
      ctx.drawImage(video, cropPx.x, cropPx.y, cropPx.w, cropPx.h, 0, 0, canvas.width, canvas.height);
      const now = performance.now();
      for (let i = rings.length - 1; i >= 0; i--) {
        const r = rings[i]!;
        const t = (now - r.born) / RING_MS;
        if (t >= 1) {
          rings.splice(i, 1);
          continue;
        }
        const radius = 8 + t * 26;
        ctx.beginPath();
        ctx.arc(r.cx, r.cy, radius, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(109,94,252,${(1 - t) * 0.9})`;
        ctx.lineWidth = 3;
        ctx.stroke();
      }
    };

    // Draw each frame the screen share delivers, once: at most 30 a second, where drawing on
    // every display refresh redrew the same frame up to five times on a 144 Hz screen.
    let frame = video.requestVideoFrameCallback(function next() {
      paint();
      frame = video.requestVideoFrameCallback(next);
    });
    // A page that doesn't change delivers no frames, so the rings run on a timer of their own…
    let ringTimer: ReturnType<typeof setInterval> | null = null;
    const animateRings = () => {
      ringTimer ??= setInterval(() => {
        paint();
        if (rings.length || ringTimer === null) return;
        clearInterval(ringTimer);
        ringTimer = null;
      }, 1000 / 30);
    };
    // …and a slow one keeps the picture as long as the sound when nothing moves.
    const idleTimer = setInterval(paint, 1000);
    stopDrawing = () => {
      video.cancelVideoFrameCallback(frame);
      if (ringTimer) clearInterval(ringTimer);
      clearInterval(idleTimer);
    };

    const stream = canvas.captureStream(30);
    paint(); // the first frame, once something is there to receive it
    if (micStream) micStream.getAudioTracks().forEach((t) => stream.addTrack(t));
    canvasStream = stream;
    return stream;
  }
}

export interface VoiceNote {
  /** Mic frequency analyser for the waveform (null if it couldn't be built). */
  analyser: AnalyserNode | null;
  /** Returns the recorded audio webm, or null if nothing was captured. */
  stop: () => Promise<Blob | null>;
  cancel: () => void;
}

/**
 * Record a mic-only voice note — used by the Screenshot flow, where there's no
 * screen capture but the user still wants to dictate. Throws if the mic is denied.
 */
export async function recordVoiceNote(
  onPiece?: OnPiece,
  listener?: SoundListener | null,
): Promise<VoiceNote> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    throw new Error("Audio recording isn't supported in this browser.");
  }
  const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
  const sound = openMicSound(mic, listener);
  const cleanup = () => {
    mic.getTracks().forEach((t) => t.stop());
    sound.close();
  };
  const file = recordFile(mic, "audio", cleanup, onPiece);
  listener?.begin();
  return { analyser: sound.analyser, ...file };
}
