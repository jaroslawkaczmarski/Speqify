import { browser } from "#imports";
import { emptyContext, type CaptureContext } from "@speqify/core";
import {
  MASK_PORT,
  type AreaResponse,
  type BackgroundRequest,
  type ContentRequest,
  type ContextResponse,
  type LiveClickMessage,
  type MaskPortReply,
  type MaskPortRequest,
  type PickResponse,
  type ScreenshotResponse,
} from "./messaging";

async function activeTab() {
  const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

/** Inject our content scripts into a tab that predates the extension load. */
async function injectContentScripts(tabId: number): Promise<void> {
  const scripts = (browser.runtime.getManifest().content_scripts ?? []) as Array<{
    js?: string[];
    world?: "MAIN" | "ISOLATED";
  }>;
  for (const cs of scripts) {
    if (!cs.js?.length) continue;
    try {
      await browser.scripting.executeScript({
        target: { tabId },
        files: cs.js,
        world: cs.world === "MAIN" ? "MAIN" : "ISOLATED",
      } as Parameters<typeof browser.scripting.executeScript>[0]);
    } catch {
      /* page forbids injection (chrome://, Web Store, PDF viewer, …) */
    }
  }
}

/** Send a message to a tab; if no content script is listening yet (the tab was
 *  open before the extension loaded/reloaded), inject on demand and retry once. */
async function sendToTab<T>(tabId: number, msg: ContentRequest): Promise<T> {
  try {
    return (await browser.tabs.sendMessage(tabId, msg)) as T;
  } catch (e) {
    if (!/Receiving end does not exist|Could not establish connection/i.test(String(e))) throw e;
    await injectContentScripts(tabId);
    return (await browser.tabs.sendMessage(tabId, msg)) as T;
  }
}

/** Collect console/network/error/step context from the active tab's content script. */
export async function getContext(): Promise<CaptureContext> {
  const tab = await activeTab();
  const fallback = emptyContext({
    url: tab?.url ?? "",
    title: tab?.title ?? "",
    userAgent: navigator.userAgent,
    viewport: { w: 0, h: 0, dpr: 1 },
  });
  if (!tab?.id) return fallback;
  try {
    const res = await sendToTab<ContextResponse>(tab.id, {
      type: "SPEQIFY_GET_CONTEXT",
    } satisfies ContentRequest);
    return {
      page: res.page,
      console: res.console,
      network: res.network,
      errors: res.errors,
      steps: res.steps ?? [],
    };
  } catch {
    return fallback; // no content script (chrome://, web store, etc.)
  }
}

/** Tell the active tab to begin/stop a capture (resets step buffer, streams live clicks). */
export async function startCapture(trackSteps: boolean): Promise<void> {
  const tab = await activeTab();
  if (!tab?.id) return;
  try {
    await sendToTab(tab.id, { type: "SPEQIFY_START_CAPTURE", trackSteps } satisfies ContentRequest);
  } catch {
    /* no content script on this page */
  }
}

export async function endCapture(): Promise<void> {
  const tab = await activeTab();
  if (!tab?.id) return;
  try {
    await sendToTab(tab.id, { type: "SPEQIFY_END_CAPTURE" } satisfies ContentRequest);
  } catch {
    /* ignore */
  }
}

/** Subscribe to live click coordinates streamed during a capture. Returns an unsubscribe fn. */
export function onLiveClick(cb: (m: LiveClickMessage) => void): () => void {
  const listener = (msg: unknown) => {
    if ((msg as LiveClickMessage)?.type === "SPEQIFY_LIVE_CLICK") cb(msg as LiveClickMessage);
  };
  browser.runtime.onMessage.addListener(listener);
  return () => browser.runtime.onMessage.removeListener(listener);
}

/** Ask the user to click an element on the page; returns its info + the viewport it was measured in. */
export async function pickElement(): Promise<PickResponse | null> {
  const tab = await activeTab();
  if (!tab?.id) return null;
  try {
    return await sendToTab<PickResponse>(tab.id, {
      type: "SPEQIFY_PICK_ELEMENT",
    } satisfies ContentRequest);
  } catch {
    return null;
  }
}

/** Ask the user to drag a region on the page; returns the rect + the viewport it was measured in. */
export async function pickArea(): Promise<AreaResponse | null> {
  const tab = await activeTab();
  if (!tab?.id) return null;
  try {
    return await sendToTab<AreaResponse>(tab.id, {
      type: "SPEQIFY_PICK_AREA",
    } satisfies ContentRequest);
  } catch {
    return null;
  }
}

/** Capture a screenshot of the active tab via the background worker. */
export async function captureScreenshot(): Promise<string | null> {
  // Use the SAME tab the context comes from (active tab of the last-focused window),
  // not whichever window the side panel is docked in — otherwise a multi-window
  // setup screenshots a different tab than the one we captured context for.
  const tab = await activeTab();
  if (tab?.windowId == null) return null;
  const res = (await browser.runtime.sendMessage({
    type: "SPEQIFY_SCREENSHOT",
    windowId: tab.windowId,
  } satisfies BackgroundRequest)) as ScreenshotResponse;
  return "dataUrl" in res ? res.dataUrl : null;
}

/** The page can't be masked (a browser page, or one Speqify has no access to). */
export class MaskUnavailable extends Error {
  constructor() {
    super("Speqify can't blur personal data on this page.");
    this.name = "MaskUnavailable";
  }
}

export interface MaskSession {
  /** Unmask the page. */
  stop(): void;
}

/**
 * Blur personal data on the active tab until `stop()` (or until this panel closes). Resolves
 * once the tab has painted the mask, so a capture taken afterwards is masked; throws
 * MaskUnavailable if the tab never confirms. After a navigation the new page is masked again
 * as soon as its content script is up (its first frames can render before that).
 */
export async function startMask(selectors: string[]): Promise<MaskSession> {
  const tab = await activeTab();
  if (tab?.id == null) throw new MaskUnavailable();
  const tabId = tab.id;
  let stopped = false;
  let port: ReturnType<typeof browser.tabs.connect> | null = null;

  /** "applied"; "failed" (the page blocked the styles); "absent" (no content script answered
   *  the connection); or "timeout" (one is there but didn't answer in time). */
  type Outcome = "applied" | "failed" | "absent" | "timeout";
  const connect = () =>
    new Promise<Outcome>((resolve) => {
      let settled = false;
      const p = browser.tabs.connect(tabId, { name: MASK_PORT, frameId: 0 });
      const finish = (outcome: Outcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (outcome === "applied" && !stopped) port = p;
        else p.disconnect();
        resolve(outcome);
      };
      const timeout = setTimeout(() => finish("timeout"), 2000);
      p.onMessage.addListener((m: MaskPortReply) => finish(m?.type === "applied" ? "applied" : "failed"));
      p.onDisconnect.addListener(() => {
        void browser.runtime.lastError; // "no receiving end" while a page is loading
        if (!settled) return finish("absent");
        if (port !== p) return;
        port = null;
        if (!stopped) void reconnect(); // the page navigated: mask the new document too
      });
      p.postMessage({ type: "apply", selectors } satisfies MaskPortRequest);
    });

  const reconnect = async () => {
    const until = Date.now() + 15_000;
    while (!stopped && Date.now() < until) {
      if ((await connect()) === "applied") return;
      await new Promise((r) => setTimeout(r, 50));
    }
  };

  let outcome = await connect();
  // Same rule as sendToTab: inject only when nothing is listening (a tab that predates the
  // extension), never on a slow reply, or the page would run two copies of the scripts.
  if (outcome === "absent") {
    await injectContentScripts(tabId);
    outcome = await connect();
  }
  if (outcome !== "applied") throw new MaskUnavailable();
  return {
    stop() {
      stopped = true;
      port?.disconnect();
      port = null;
    },
  };
}
