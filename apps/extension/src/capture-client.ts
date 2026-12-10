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
/** Entries from several pages, in the order they happened. */
const merge = <T extends { at: number }>(lists: T[][]) => keepLast(lists.flat().sort((a, b) => a.at - b.at));

type Buffers = { console: ConsoleEntry[]; network: NetworkEntry[]; errors: JsErrorEntry[] };
const emptyBuffers = (): Buffers => ({ console: [], network: [], errors: [] });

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
  // What each document streamed while connected, by document id. A document left for the
  // back/forward cache can come back and reconnect; its own buffers then hold these entries.
  const streamed = new Map<string, Buffers>();
  // The connected document.
  type Live = { port: ReturnType<typeof browser.tabs.connect>; doc: string };
  let live: Live | null = null;

  /** "started"; "mask-failed" (the page blocked the mask); "absent" (no content script
   *  answered the connection); or "timeout" (one is there but didn't answer in time). */
  type Outcome = "started" | "mask-failed" | "absent" | "timeout";
  const connect = () =>
    new Promise<Outcome>((resolve) => {
      let settled = false;
      const port = browser.tabs.connect(tabId, { name: SESSION_PORT, frameId: 0 });
      let doc: Live | null = null;
      const finish = (outcome: Outcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (outcome === "started" && doc && !stopped) live = doc;
        else port.disconnect();
        resolve(outcome);
      };
      const timeout = setTimeout(() => finish("timeout"), 2000);
      port.onMessage.addListener((m: SessionMessage) => {
        switch (m.type) {
          case "started":
            doc = { port, doc: m.doc };
            if (!streamed.has(m.doc)) streamed.set(m.doc, emptyBuffers());
            return finish("started");
          case "mask-failed":
            return finish("mask-failed");
          case "step":
            steps.push(m.step);
            return;
          case "console":
          case "network":
          case "error": {
            const own = doc && streamed.get(doc.doc);
            if (!own) return;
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
        // The document went away (navigation, back/forward cache); what it streamed stays.
        live = null;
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
  // within moments) are still in the timeline. Chrome reports a navigation when it commits: a new
  // URL (also for history.pushState), or "loading" with the same URL for a reload.
  let lastNav: { step: ReproStep | null; url: string } = { step: null, url: "" };
  const onTabUpdated = (
    id: number,
    change: { url?: string; status?: string },
    current: { url?: string; pendingUrl?: string },
  ) => {
    if (id !== tabId || stopped || !opts.trackSteps) return;
    // A navigation that hasn't committed yet reports its URL when it does.
    if (!change.url && current.pendingUrl && current.pendingUrl !== current.url) return;
    const url = change.url ?? (change.status === "loading" ? current.url : undefined);
    if (!url) return;
    const step: ReproStep = { kind: "nav", at: Date.now(), url: opts.mask ? maskText(url) : url };
    // An app rewriting its query or hash in quick succession (history.replaceState while you
    // type or scroll) makes one step, the latest. Going to another page is always a new step.
    const last = steps[steps.length - 1];
    const samePage = (a: string, b: string) => {
      try {
        const [x, y] = [new URL(a), new URL(b)];
        return x.origin === y.origin && x.pathname === y.pathname;
      } catch {
        return false;
      }
    };
    if (lastNav.step && last === lastNav.step && step.at - lastNav.step.at < 1000 && samePage(url, lastNav.url)) {
      steps[steps.length - 1] = step;
    } else steps.push(step);
    lastNav = { step, url };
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
      const connected = live?.doc;
      const current = connected ? await readPage(tabId) : null;
      const page = current?.page ?? tabPageInfo(await browser.tabs.get(tabId).catch(() => undefined));
      // The connected page's own buffers hold what it streamed (and what came before the
      // session), so take those and only the other pages' streamed entries.
      const pages = [...streamed].filter(([doc]) => !(current && doc === connected)).map(([, b]) => b);
      if (current) pages.push(current);
      return {
        page,
        console: merge(pages.map((b) => b.console)),
        network: merge(pages.map((b) => b.network)),
        errors: merge(pages.map((b) => b.errors)),
        // Steps arrive from the page and from tab updates; order them by time.
        steps: merge([steps]),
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
