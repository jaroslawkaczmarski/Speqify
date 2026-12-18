import { listLabels, type TrackerConfig } from "@speqify/core";
import { freshTracker } from "./github-app";

/** How long a draft waits for the tracker's labels before going on without them. */
const TIMEOUT_MS = 4000;
/** How long a label list is reused before it's read again. */
const FRESH_MS = 10 * 60_000;
const cache = new Map<string, { at: number; labels: string[] }>();

/** The tracker's labels, for a draft to choose from. Never throws and never waits more than a
 *  few seconds: when the tracker can't say, the draft gets no labels rather than made-up ones. */
export async function trackerLabels(tracker: TrackerConfig): Promise<string[]> {
  // A renewed sign-in token doesn't change the destination or its labels.
  const key =
    tracker.kind === "github"
      ? `github:${tracker.owner}/${tracker.repo}:${tracker.auth ?? tracker.token}`
      : JSON.stringify(tracker);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.labels;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const labels = await listLabels(await freshTracker(tracker), ctrl.signal);
    cache.set(key, { at: Date.now(), labels });
    return labels;
  } catch (e) {
    console.warn("[speqify] Couldn't read the tracker's labels; drafting without labels.", e);
    return [];
  } finally {
    clearTimeout(timer);
  }
}
