import type { TrackerConfig } from "./types.js";

/**
 * Whether the created issue will carry the screenshot. Jira, Linear and GitLab take uploads;
 * GitHub's API has none, so there the files are committed to the repository, only when the
 * user turned that on for the connection.
 */
export function attachesScreenshot(tracker: TrackerConfig): boolean {
  return tracker.kind !== "github" || tracker.uploadMedia === true;
}

/** Whether the created issue can carry the screen recording (webm); same rule as screenshots. */
export function attachesRecording(tracker: TrackerConfig): boolean {
  return tracker.kind !== "github" || tracker.uploadMedia === true;
}

/** Decode a `data:` URL (e.g. chrome.tabs.captureVisibleTab output) into a Blob. */
export function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(",");
  const head = dataUrl.slice(0, comma);
  const body = dataUrl.slice(comma + 1);
  const mime = /data:([^;]+)/.exec(head)?.[1] ?? "image/jpeg";
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** Map a MIME type to a file extension; `fallback` when unrecognized. */
export function extFromMime(mime: string, fallback: string): string {
  const m = mime.toLowerCase();
  if (m.includes("png")) return "png";
  if (m.includes("jpeg") || m.includes("jpg")) return "jpg";
  if (m.includes("mp4")) return "mp4";
  if (m.includes("webm")) return "webm";
  if (m.includes("ogg")) return "ogg";
  if (m.includes("wav")) return "wav";
  if (m.includes("mpeg") || m.includes("mp3")) return "mp3";
  return fallback;
}

export function screenshotName(mime: string): string {
  return `speqify-screenshot.${extFromMime(mime, "jpg")}`;
}

export function recordingName(mime: string): string {
  return `speqify-recording.${extFromMime(mime, "webm")}`;
}

/** Format a failed fetch Response into a concise tracker-error message. */
export async function errorText(res: Response): Promise<string> {
  const body = await res.text().catch(() => "");
  return `${res.status} ${res.statusText}${body ? ` — ${body.slice(0, 300)}` : ""}`;
}
