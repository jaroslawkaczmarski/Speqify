import { errorText } from "./media.js";
import { TrackerError, type SubmitInput } from "./types.js";

/** How long a tracker gets to answer the request that creates the issue. */
const CREATE_TIMEOUT_MS = 60_000;

/**
 * Send the request that creates the issue. The user can stop it only up to here: it isn't
 * aborted once it has left, because then nobody would know whether the issue exists.
 */
export async function createIssue(
  tracker: string,
  input: SubmitInput,
  send: (signal: AbortSignal) => Promise<Response>,
): Promise<Response> {
  input.signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(CREATE_TIMEOUT_MS);
  let res: Response;
  try {
    res = await send(timeout);
  } catch (e) {
    if (timeout.aborted)
      throw new TrackerError(
        `${tracker} didn't answer within a minute, so the issue may or may not have been created. Check ${tracker} before you create it again.`,
      );
    throw new TrackerError(
      `Speqify couldn't reach ${tracker} (${e instanceof Error ? e.message : String(e)}). If the connection dropped just now, check that ${tracker} doesn't have the issue before you create it again.`,
    );
  }
  if (!res.ok)
    throw new TrackerError(`${tracker} rejected the issue: ${await errorText(res)}`, res.status);
  return res;
}

export const STOPPED_UPLOAD =
  "You stopped the upload, so not everything you captured is attached to the issue.";

/** Upload one attachment; when it can't be done, say so in `warnings` and carry on. */
export async function tryUpload<T>(
  what: "screenshot" | "screen recording",
  input: SubmitInput,
  warnings: string[],
  upload: () => Promise<T>,
): Promise<T | null> {
  if (input.signal?.aborted) return null;
  try {
    return await upload();
  } catch (e) {
    if (!input.signal?.aborted)
      warnings.push(`The ${what} wasn't attached: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

/** A GET that answers JSON, or a TrackerError saying what couldn't be read. */
export async function getJson<T>(what: string, url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new TrackerError(`${what}: ${await errorText(res)}`, res.status);
  return (await res.json()) as T;
}
