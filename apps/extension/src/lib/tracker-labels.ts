import { listLabels, type TrackerConfig } from "@speqify/core";

/** How long a draft waits for the tracker's labels before going on without them. */
const TIMEOUT_MS = 4000;
/** How long a label list is reused before it's read again. */
const FRESH_MS = 10 * 60_000;
const cache = new Map<string, { at: number; labels: string[] }>();

/** The tracker's labels, for a draft to choose from. Never throws and never waits more than a
 *  few seconds: when the tracker can't say, the draft gets no labels rather than made-up ones. */
export async function trackerLabels(tracker: TrackerConfig): Promise<string[]> {
  const key = JSON.stringify(tracker);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.labels;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const labels = await listLabels(tracker, ctrl.signal);
    cache.set(key, { at: Date.now(), labels });
    return labels;
  } catch (e) {
    console.warn("[speqify] Couldn't read the tracker's labels; drafting without labels.", e);
    return [];
  } finally {
    clearTimeout(timer);
  }
}
