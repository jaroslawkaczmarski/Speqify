import { browser } from "#imports";
import {
  emptyContext,
  type CaptureContext,
  type ConsoleEntry,
  type JsErrorEntry,
  type NetworkEntry,
  type PageInfo,
  type ReproStep,
} from "@speqify/core";
import {
  SESSION_PORT,
  type AreaResponse,
  type BackgroundRequest,
  type ContentRequest,
  type ContextResponse,
  type LiveClickMessage,
  type PickResponse,
  type ScreenshotResponse,
  type SessionMessage,
  type SessionRequest,
} from "./messaging";
import { maskText } from "./lib/mask";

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

/** The page's address, title and buffers, or null when no content script answers. */
async function readPage(tabId: number): Promise<ContextResponse | null> {
  try {
    return await sendToTab<ContextResponse>(tabId, { type: "SPEQIFY_GET_CONTEXT" } satisfies ContentRequest);
  } catch {
    return null; // no content script (chrome://, web store, etc.)
  }
}

function tabPageInfo(tab: { url?: string; title?: string } | undefined): PageInfo {
  return { url: tab?.url ?? "", title: tab?.title ?? "", userAgent: navigator.userAgent, viewport: { w: 0, h: 0, dpr: 1 } };
}

/** Console/network/error context of the active tab, outside a capture session (no steps). */
export async function getContext(): Promise<CaptureContext> {
  const tab = await activeTab();
  const res = tab?.id != null ? await readPage(tab.id) : null;
  return res ? { ...res, steps: [] } : emptyContext(tabPageInfo(tab));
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

/** Same cap as the page's own buffers. */
const MAX = 100;
const keepLast = <T>(list: T[]) => list.slice(-MAX);

export interface CaptureSession {
  /** Everything the session recorded, across every page it covered, merged with the
   *  current page's address, title and buffers. */
  context(): Promise<CaptureContext>;
  /** End the session: the page stops recording and is unmasked. */
  stop(): void;
}

export interface SessionOptions {
  /** Record reproduction steps (recordings) or only the page buffers (screenshots). */
  trackSteps: boolean;
  /** Blur personal data with these extra selectors; null = don't mask. */
  mask: string[] | null;
  /** A page opened during the session couldn't be masked (it is neither masked nor recorded). */
  onMaskFailed?: () => void;
}

/**
 * Start a capture session on the active tab (see SESSION_PORT). Resolves once the page records
 * and, when masking, has painted the mask, so a capture taken afterwards is masked. Throws
 * MaskUnavailable if masking was asked for and the page can't be masked. Without masking, a
 * page Speqify can't reach (a browser page) still starts a session, which picks up the next
 * page the tab opens. After a full navigation the session moves on to the new document as soon
 * as its content script runs (its first frames can render before that).
 */
export async function startSession(opts: SessionOptions): Promise<CaptureSession> {
  const tab = await activeTab();
  if (tab?.id == null) {
    if (opts.mask) throw new MaskUnavailable();
    return { context: getContext, stop() {} };
  }
  const tabId = tab.id;
  let stopped = false;
  const steps: ReproStep[] = [];
  // Buffers streamed by documents that are gone (navigated away from), oldest first.
  const earlier = { console: [] as ConsoleEntry[], network: [] as NetworkEntry[], errors: [] as JsErrorEntry[] };
  // The connected document: its port and what it streamed (its own buffers hold more).
  type Live = { port: ReturnType<typeof browser.tabs.connect>; console: ConsoleEntry[]; network: NetworkEntry[]; errors: JsErrorEntry[] };
  let live: Live | null = null;

  /** "started"; "mask-failed" (the page blocked the mask); "absent" (no content script
   *  answered the connection); or "timeout" (one is there but didn't answer in time). */
  type Outcome = "started" | "mask-failed" | "absent" | "timeout";
  const connect = () =>
    new Promise<Outcome>((resolve) => {
      let settled = false;
      const port = browser.tabs.connect(tabId, { name: SESSION_PORT, frameId: 0 });
      const doc: Live = { port, console: [], network: [], errors: [] };
      const finish = (outcome: Outcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (outcome === "started" && !stopped) live = doc;
        else port.disconnect();
        resolve(outcome);
      };
      const timeout = setTimeout(() => finish("timeout"), 2000);
      port.onMessage.addListener((m: SessionMessage) => {
        switch (m.type) {
          case "started":
            return finish("started");
          case "mask-failed":
            return finish("mask-failed");
          case "step":
            steps.push(m.step);
            return;
          case "console":
          case "network":
          case "error": {
            const list = m.type === "console" ? doc.console : m.type === "network" ? doc.network : doc.errors;
            (list as unknown[]).push(m.entry);
            if (list.length > MAX) list.shift();
            return;
          }
        }
      });
      port.onDisconnect.addListener(() => {
        void browser.runtime.lastError; // "no receiving end" while a page is loading
        if (!settled) return finish("absent");
        if (live !== doc) return;
        // The document went away (navigation, back/forward cache): keep what it streamed.
        live = null;
        earlier.console.push(...doc.console);
        earlier.network.push(...doc.network);
        earlier.errors.push(...doc.errors);
        if (!stopped) void follow();
      });
      port.postMessage({ type: "start", trackSteps: opts.trackSteps, mask: opts.mask } satisfies SessionRequest);
    });

  // Move on to the tab's next document for as long as the session runs. New documents get the
  // content scripts from the manifest, so never inject here (a slow page would get two copies).
  let following = false;
  const follow = async () => {
    if (following) return;
    following = true;
    try {
      while (!stopped && !live) {
        const outcome = await connect();
        if (outcome === "mask-failed") {
          opts.onMaskFailed?.();
          return;
        }
        if (outcome !== "started") await new Promise((r) => setTimeout(r, 100));
      }
    } finally {
      following = false;
    }
  };

  // Navigation steps: from the tab itself, so pages that never connect (a browser page, one left
  // within moments) are still in the timeline. A reload has no new URL but starts loading.
  let lastNav = { url: "", at: 0 };
  const onTabUpdated = (id: number, change: { url?: string; status?: string }, current: { url?: string }) => {
    if (id !== tabId || stopped || !opts.trackSteps) return;
    const url = change.url ?? (change.status === "loading" ? current.url : undefined);
    const at = Date.now();
    if (!url || (url === lastNav.url && at - lastNav.at < 1000)) return;
    lastNav = { url, at };
    steps.push({ kind: "nav", at, url: opts.mask ? maskText(url) : url });
  };
  browser.tabs.onUpdated.addListener(onTabUpdated);

  let outcome = await connect();
  // Same rule as sendToTab: inject only when nothing is listening (a tab that predates the
  // extension), never on a slow reply, or the page would run two copies of the scripts.
  if (outcome === "absent") {
    await injectContentScripts(tabId);
    outcome = await connect();
  }
  if (outcome !== "started") {
    if (opts.mask) {
      stopped = true;
      browser.tabs.onUpdated.removeListener(onTabUpdated);
      throw new MaskUnavailable();
    }
    void follow(); // e.g. a browser page: record from the next page the tab opens
  }

  return {
    async context() {
      const current = live ? await readPage(tabId) : null;
      const page = current?.page ?? tabPageInfo(await browser.tabs.get(tabId).catch(() => undefined));
      // A connected page's own buffers include what it streamed, so only add earlier pages'.
      const own = current ?? { console: live?.console ?? [], network: live?.network ?? [], errors: live?.errors ?? [] };
      return {
        page,
        console: keepLast([...earlier.console, ...own.console]),
        network: keepLast([...earlier.network, ...own.network]),
        errors: keepLast([...earlier.errors, ...own.errors]),
        // Steps arrive from the page and from tab updates; order them by time.
        steps: keepLast([...steps].sort((a, b) => a.at - b.at)),
      };
    },
    stop() {
      stopped = true;
      browser.tabs.onUpdated.removeListener(onTabUpdated);
      live?.port.disconnect();
      live = null;
    },
  };
}
