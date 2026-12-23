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
const MAX_STEPS = 500;
/** Entries from several pages, in the order they happened. */
const merge = <T extends { at: number }>(lists: T[][], max = MAX) =>
  lists
    .flat()
    .sort((a, b) => a.at - b.at)
    .slice(-max);
const samePath = (a: string, b: string) => {
  try {
    const [x, y] = [new URL(a), new URL(b)];
    return x.origin === y.origin && x.pathname === y.pathname;
  } catch {
    return false;
  }
};

type Buffers = { console: ConsoleEntry[]; network: NetworkEntry[]; errors: JsErrorEntry[] };

export interface CaptureSession {
  /** Everything the session recorded, across every page it covered, with the current page. */
  context(): Promise<CaptureContext>;
  /** End the session: the page stops recording and is unmasked. */
  stop(): void;
}

export interface SessionOptions {
  /** Record reproduction steps (recordings) or only the page buffers (screenshots). */
  trackSteps: boolean;
  /** Blur personal data with these extra selectors; null = don't mask. */
  mask: string[] | null;
  /** A page opened during the session couldn't be masked (it is neither masked nor recorded,
   *  and the session stops following the tab). */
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
  let tabClosed = false;
  const steps: ReproStep[] = [];
  // Each document's entries by document id: what it had buffered when it joined, then what it
  // streamed. A document restored from the back/forward cache rejoins with the same id and
  // its snapshot replaces its old entries, so nothing is counted twice.
  const entries = new Map<string, Buffers>();
  let lastPage: PageInfo | null = null;
  type Live = { port: ReturnType<typeof browser.tabs.connect>; doc: string };
  let live: Live | null = null;
  let joined = false; // a document has joined before (so a new one comes from a navigation)
  let reportedSinceJoin: string | null = null; // the last URL the tab reported since then

  const record = (step: ReproStep) => {
    if (!opts.trackSteps) return;
    // Scrolling reports its position again and again: only where it ended matters.
    if (step.kind === "scroll" && steps[steps.length - 1]?.kind === "scroll") steps.pop();
    steps.push(step);
    if (steps.length > MAX_STEPS) steps.shift();
  };
  const shownUrl = (url: string) => (opts.mask ? maskText(url) : url);

  /** "started"; "mask-failed" (the page blocked the mask); "absent" (no content script
   *  answered the connection); or "timeout" (one is there but didn't answer in time). */
  type Outcome = "started" | "mask-failed" | "absent" | "timeout";
  const connect = () =>
    new Promise<Outcome>((resolve) => {
      let port: ReturnType<typeof browser.tabs.connect>;
      try {
        port = browser.tabs.connect(tabId, { name: SESSION_PORT, frameId: 0 });
      } catch {
        return resolve("absent"); // the tab is gone
      }
      let settled = false;
      let doc: string | null = null;
      const finish = (outcome: Outcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (outcome === "started" && doc && !stopped) live = { port, doc };
        else port.disconnect();
        resolve(outcome);
      };
      const timeout = setTimeout(() => finish("timeout"), 2000);
      port.onMessage.addListener((m: SessionMessage) => {
        switch (m.type) {
          case "started": {
            const known = entries.has(m.doc);
            doc = m.doc;
            entries.set(m.doc, { console: [...m.console], network: [...m.network], errors: [...m.errors] });
            lastPage = m.page;
            // A reload changes no URL, so Chrome reports no navigation: the new page says so.
            // (Firefox does report the URL again; then the tab's step stands.)
            if (joined && !known && m.reloaded && reportedSinceJoin !== m.page.url) {
              recordNav(m.page.url, m.doc);
            }
            joined = true;
            reportedSinceJoin = null;
            return finish("started");
          }
          case "mask-failed":
            return finish("mask-failed");
          case "step":
            if (typeof m.step?.at === "number") record(m.step);
            return;
          case "console":
          case "network":
          case "error": {
            const own = doc ? entries.get(doc) : undefined;
            if (!own || typeof m.entry?.at !== "number") return;
            const list = m.type === "console" ? own.console : m.type === "network" ? own.network : own.errors;
            (list as unknown[]).push(m.entry);
            if (list.length > MAX) list.shift();
            return;
          }
        }
      });
      port.onDisconnect.addListener(() => {
        void browser.runtime.lastError; // "no receiving end" while a page is loading
        if (!settled) return finish("absent");
        if (!live || live.port !== port) return;
        // The document went away (navigation, back/forward cache); what it sent stays.
        live = null;
        if (!stopped) void follow();
      });
      port.postMessage({ type: "start", trackSteps: opts.trackSteps, mask: opts.mask } satisfies SessionRequest);
    });

  // Move on to the tab's next document for as long as the session runs. New documents get the
  // content scripts from the manifest, so never inject here (a slow page would get two copies).
  // Retry soon after the tab changes, and slowly while it sits on a page without them.
  let wake: (() => void) | null = null;
  const pause = (ms: number) =>
    new Promise<boolean>((resolve) => {
      const done = (woken: boolean) => {
        clearTimeout(timer);
        wake = null;
        resolve(woken);
      };
      const timer = setTimeout(() => done(false), ms);
      wake = () => done(true);
    });
  let following = false;
  const follow = async () => {
    if (following) return;
    following = true;
    try {
      let delay = 100;
      while (!stopped && !tabClosed && !live) {
        const outcome = await connect();
        if (outcome === "mask-failed") {
          opts.onMaskFailed?.();
          return;
        }
        if (outcome === "started") return;
        delay = (await pause(delay)) ? 100 : Math.min(delay * 2, 1000);
      }
    } finally {
      following = false;
    }
  };

  // Navigation steps for URL changes: from the tab itself, so pages that never connect (a
  // browser page, one left within moments) are in the timeline too. Chrome reports the new URL
  // when the navigation commits, also for history.pushState and replaceState.
  let lastNav: { step: ReproStep; url: string; doc: string | undefined } | null = null;
  const recordNav = (url: string, doc: string | undefined) => {
    if (!opts.trackSteps) return;
    const step: ReproStep = { kind: "nav", at: Date.now(), url: shownUrl(url) };
    const prev = lastNav;
    const latest = steps[steps.length - 1];
    if (prev && latest === prev.step) {
      // The same address reported twice in a row at once: keep one.
      if (prev.url === url && step.at - prev.step.at < 1000) return;
      // An app rewriting its query or hash while you type or scroll (same document, same path,
      // nothing else in between): keep the latest.
      if (doc && prev.doc === doc && step.at - prev.step.at < 1000 && samePath(prev.url, url)) {
        steps[steps.length - 1] = step;
        lastNav = { step, url, doc };
        return;
      }
    }
    lastNav = { step, url, doc };
    record(step);
  };
  const onTabUpdated = (id: number, change: { url?: string }) => {
    if (id !== tabId || stopped) return;
    wake?.(); // a new document may be up: try it now
    if (!change.url) return;
    reportedSinceJoin = change.url;
    recordNav(change.url, live?.doc);
  };
  const onTabRemoved = (id: number) => {
    if (id !== tabId) return;
    tabClosed = true;
    wake?.();
  };
  browser.tabs.onUpdated.addListener(onTabUpdated);
  browser.tabs.onRemoved.addListener(onTabRemoved);
  const unlisten = () => {
    browser.tabs.onUpdated.removeListener(onTabUpdated);
    browser.tabs.onRemoved.removeListener(onTabRemoved);
  };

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
      unlisten();
      throw new MaskUnavailable();
    }
    void follow(); // e.g. a browser page: record from the next page the tab opens
  }

  return {
    async context() {
      // Everything comes from what the pages sent over the session; the tab gives the current
      // address and title (a page that never joined has only those).
      const current = await browser.tabs.get(tabId).catch(() => undefined);
      const base = lastPage ?? tabPageInfo(current);
      const all = [...entries.values()];
      return {
        page: { ...base, url: current?.url ?? base.url, title: current?.title ?? base.title },
        console: merge(all.map((b) => b.console)),
        network: merge(all.map((b) => b.network)),
        errors: merge(all.map((b) => b.errors)),
        // Steps arrive from the pages and from tab updates; order them by time.
        steps: merge([steps], MAX_STEPS),
      };
    },
    stop() {
      stopped = true;
      unlisten();
      wake?.();
      live?.port.disconnect();
      live = null;
    },
  };
}
