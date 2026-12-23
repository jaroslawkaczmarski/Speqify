import type {
  ConsoleEntry,
  ElementInfo,
  JsErrorEntry,
  NetworkEntry,
  PageInfo,
  ReproStep,
} from "@speqify/core";

/** postMessage envelope from the MAIN-world hook to the isolated bridge. */
export const CAPTURE_SOURCE = "speqify-capture-v1";

export type CaptureMessage =
  | { source: typeof CAPTURE_SOURCE; kind: "console"; entry: ConsoleEntry }
  | { source: typeof CAPTURE_SOURCE; kind: "network"; entry: NetworkEntry }
  | { source: typeof CAPTURE_SOURCE; kind: "error"; entry: JsErrorEntry };

/** A region of the viewport, in CSS pixels (returned by the area picker). */
export interface AreaRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Messages sent from the side panel to a tab's content script. */
export type ContentRequest =
  | { type: "SPEQIFY_GET_CONTEXT" }
  | { type: "SPEQIFY_PICK_ELEMENT" }
  | { type: "SPEQIFY_PICK_AREA" };

/** The page's own buffers (console, failed requests, errors); steps come from the session. */
export interface ContextResponse {
  page: PageInfo;
  console: ConsoleEntry[];
  network: NetworkEntry[];
  errors: JsErrorEntry[];
}

export interface PickResponse {
  element: ElementInfo | null;
  /** The viewport the element rect was measured against (for scaling onto the capture). */
  viewport: { w: number; h: number };
}

export interface AreaResponse {
  rect: AreaRect | null;
  /** The viewport the rect was measured against (for scaling onto the capture). */
  viewport: { w: number; h: number };
}

/**
 * Live click broadcast from a tab's content script to the panel during a
 * capture — used to paint cursor-highlight rings into the canvas recording.
 * Coordinates are CSS px relative to the captured tab's viewport.
 */
export interface LiveClickMessage {
  type: "SPEQIFY_LIVE_CLICK";
  x: number;
  y: number;
  viewport: { w: number; h: number };
}

/**
 * A capture session runs over a port from the side panel to the captured tab's content script.
 * The session lives in the panel, not in the page: a page only records while it is connected.
 * When it joins, it sends what it has buffered (console, failed requests, errors); after that it
 * streams new entries and the steps it records. Leaving the page disconnects the port; the panel
 * then connects to the next document, so masking and recording carry on across full
 * navigations. URL changes come from the panel's tab updates (so pages that never connect are
 * in the timeline too); a reload, which changes no URL, is reported by the reloaded page.
 * Ending the capture or closing the panel disconnects it for good, which stops recording and
 * unmasks the page.
 */
export const SESSION_PORT = "speqify-session";

export type SessionRequest = {
  type: "start";
  /** Record reproduction steps (recordings), or only the page buffers (screenshots). */
  trackSteps: boolean;
  /** Blur personal data with these extra selectors; null = don't mask. */
  mask: string[] | null;
};

export type SessionMessage =
  /** Recording (and, if asked, masking) is in effect and painted. `doc` identifies the
   *  document, so one restored from the back/forward cache is recognised when it reconnects.
   *  Carries the page's info and everything it has buffered so far. */
  | {
      type: "started";
      doc: string;
      page: PageInfo;
      /** The document was loaded by a reload. */
      reloaded: boolean;
      console: ConsoleEntry[];
      network: NetworkEntry[];
      errors: JsErrorEntry[];
    }
  /** The page blocked the mask styles (e.g. a strict CSP), so it isn't masked or recorded. */
  | { type: "mask-failed" }
  | { type: "step"; step: ReproStep }
  | { type: "console"; entry: ConsoleEntry }
  | { type: "network"; entry: NetworkEntry }
  | { type: "error"; entry: JsErrorEntry };

/** Messages sent from the side panel to the background service worker. */
export type BackgroundRequest = { type: "SPEQIFY_SCREENSHOT"; windowId: number };

export type ScreenshotResponse = { dataUrl: string } | { error: string };

/** The manifest command that stops a recording from anywhere in the browser. */
export const STOP_COMMAND = "stop_capture";

/** Messages sent from the background service worker to every open side panel. */
export type PanelRequest = { type: "SPEQIFY_STOP" };
