/**
 * Context captured from the page the user is filing a ticket about.
 * Produced by the extension's content scripts; consumed by the AI enhance step
 * and embedded into the submitted ticket as a technical footer.
 */

export type ConsoleLevel = "log" | "info" | "warn" | "error" | "debug";

export interface ConsoleEntry {
  level: ConsoleLevel;
  message: string;
  /** epoch ms */
  at: number;
}

export interface NetworkEntry {
  method: string;
  url: string;
  /** The HTTP status; 0 when no response came (blocked, offline, connection dropped). */
  status: number;
  ok: boolean;
  /** epoch ms */
  at: number;
}

export interface JsErrorEntry {
  message: string;
  stack?: string;
  /** epoch ms */
  at: number;
}

export interface ElementInfo {
  selector: string;
  rect?: { x: number; y: number; w: number; h: number };
}

/** What an element is to the person using it, in words an issue can use. */
export type ElementRole =
  | "button"
  | "link"
  | "tab"
  | "menu item"
  | "option"
  | "checkbox"
  | "radio button"
  | "switch"
  | "field"
  | "dropdown"
  | "slider"
  | "image"
  | "file picker";

/**
 * A single observed user interaction, recorded while "Record reproduction steps"
 * is on. Timestamps are epoch ms; the UI renders them relative to the first step.
 * `target` is a CSS path; `text` / `name` is what the user sees on the element (steps saved
 * by 0.7 and earlier have no `role`, `name` or `checked`).
 */
export type ReproStep =
  | { kind: "click"; at: number; target: string; text?: string; role?: ElementRole }
  | {
      kind: "input";
      at: number;
      target: string;
      value?: string;
      name?: string;
      role?: ElementRole;
      /** For checkboxes, radio buttons and switches: what it was set to. */
      checked?: boolean;
    }
  | { kind: "nav"; at: number; url: string }
  | { kind: "key"; at: number; key: string }
  | { kind: "scroll"; at: number; y: number };

export interface PageInfo {
  url: string;
  title: string;
  userAgent: string;
  viewport: { w: number; h: number; dpr: number };
}

export interface CaptureContext {
  page: PageInfo;
  console: ConsoleEntry[];
  network: NetworkEntry[];
  errors: JsErrorEntry[];
  element?: ElementInfo;
  /** Ordered interaction timeline (when "Record reproduction steps" is on). */
  steps?: ReproStep[];
  /** PNG/JPEG data URL from chrome.tabs.captureVisibleTab */
  screenshot?: string;
}

export function emptyContext(page: PageInfo): CaptureContext {
  return { page, console: [], network: [], errors: [], steps: [] };
}
