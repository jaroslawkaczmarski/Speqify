import type { CaptureContext, ConsoleLevel, ElementRole, ReproStep } from "../capture.js";
import { redactUrl, scrubSecrets } from "../redact.js";
import { AiError } from "./types.js";

/** Max errors, console lines and failed requests kept when summarizing captured context. */
const CONTEXT_CAP = 10;
/** Steps kept for a person (an issue), and for a model that reads a prompt. */
const ISSUE_STEPS = 60;
const PROMPT_STEPS = 15;
/** The longest message and line of a stack kept, and the lines of a stack: trackers limit how
 *  long an issue may be, and one minified bundle's stack can take all of it. */
const MESSAGE_CHARS = 1000;
const STACK_LINES = 10;
const STACK_LINE_CHARS = 200;

export interface ContextHighlights {
  /** Page URL with query/fragment stripped. */
  pageUrl: string;
  element?: string;
  jsErrors: { message: string; stack?: string }[];
  consoleErrors: { level: ConsoleLevel; message: string }[];
  failedRequests: { status: number; method: string; url: string }[];
  steps: ReproStep[];
  /** How many earlier steps didn't fit. */
  stepsLeftOut: number;
}

/**
 * Single source of truth for which captured context to surface, WITH redaction
 * (URL query strings stripped, token shapes scrubbed) and shared caps + rules.
 * Used by the AI digest and every tracker formatter so they never diverge.
 */
export function selectContextHighlights(
  ctx: CaptureContext,
  maxSteps = ISSUE_STEPS,
): ContextHighlights {
  const { steps, leftOut } = compactSteps(ctx.steps ?? [], maxSteps);
  return {
    pageUrl: redactUrl(ctx.page.url),
    element: ctx.element?.selector,
    jsErrors: ctx.errors.slice(-CONTEXT_CAP).map((e) => ({
      message: cut(scrubSecrets(e.message), MESSAGE_CHARS),
      stack: e.stack ? shortStack(scrubSecrets(e.stack)) : undefined,
    })),
    consoleErrors: ctx.console
      .filter((c) => c.level === "error" || c.level === "warn")
      .slice(-CONTEXT_CAP)
      .map((c) => ({ level: c.level, message: cut(scrubSecrets(c.message), MESSAGE_CHARS) })),
    failedRequests: ctx.network
      .filter((n) => !n.ok)
      .slice(-CONTEXT_CAP)
      .map((n) => ({ status: n.status, method: n.method, url: redactUrl(n.url) })),
    steps: steps.map(scrubStep),
    stepsLeftOut: leftOut,
  };
}

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** The top of the stack. Chrome's starts with the message, which can take many lines: its first
 *  one is enough. A long line loses its middle: it ends with the file, line and column. */
function shortStack(stack: string): string {
  const half = STACK_LINE_CHARS / 2;
  const lines = stack.split("\n");
  const top = lines.findIndex((l) => /:\d+:\d+\)?\s*$/.test(l));
  return [...lines.slice(0, top > 0 ? 1 : 0), ...lines.slice(Math.max(top, 0))]
    .slice(0, STACK_LINES)
    .map((l) => (l.length > STACK_LINE_CHARS ? `${l.slice(0, half)}…${l.slice(1 - half)}` : l))
    .join("\n");
}

/**
 * The steps that tell the story, at most `max`. Scrolling fires many events: a run of them
 * becomes one, and when there still isn't room, scrolls go before anything the user did on
 * purpose. After that the oldest steps go, as the problem usually shows at the end.
 */
export function compactSteps(
  steps: readonly ReproStep[],
  max: number,
): { steps: ReproStep[]; leftOut: number } {
  let kept = steps.filter((s, i) => s.kind !== "scroll" || steps[i + 1]?.kind !== "scroll");
  if (kept.length > max) kept = kept.filter((s) => s.kind !== "scroll");
  return { steps: kept.slice(-max), leftOut: Math.max(0, kept.length - max) };
}

/** Typed values and the text on elements can hold a pasted token too. */
function scrubStep(s: ReproStep): ReproStep {
  if (s.kind === "click") return { ...s, text: s.text && scrubSecrets(s.text) };
  if (s.kind === "input")
    return { ...s, value: s.value && scrubSecrets(s.value), name: s.name && scrubSecrets(s.name) };
  return s;
}

/** A failed request on one line; a request that got no answer has no status to show. */
export const describeRequest = (n: { status: number; method: string; url: string }): string =>
  `${n.status || "(no response)"} ${n.method} ${n.url}`;

/**
 * Build a compact, model-friendly digest of the page context captured during a
 * recording. The extension's AI layer (local or remote) prepends this to the
 * spoken note so the model can write a precise ticket without dumping raw logs.
 * `selectors` adds the CSS path of what was clicked: for an agent that has the page's code.
 */
export function buildContextDigest(
  ctx?: CaptureContext,
  opts: { maxSteps?: number; selectors?: boolean } = {},
): string {
  if (!ctx) return "";
  const h = selectContextHighlights(ctx, opts.maxSteps ?? PROMPT_STEPS);
  const lines: string[] = [`Page: ${ctx.page.title || "(untitled)"} — ${h.pageUrl}`];
  if (h.element) lines.push(`Selected element: ${h.element}`);
  if (h.jsErrors.length) {
    lines.push("JS errors:");
    for (const e of h.jsErrors) lines.push(`  - ${e.message}`);
  }
  if (h.consoleErrors.length) {
    lines.push("Console:");
    for (const c of h.consoleErrors) lines.push(`  - [${c.level}] ${c.message}`);
  }
  if (h.failedRequests.length) {
    lines.push("Failed network requests:");
    for (const n of h.failedRequests) lines.push(`  - ${describeRequest(n)}`);
  }
  if (h.steps.length) {
    lines.push("Reproduction steps (observed):");
    if (h.stepsLeftOut) lines.push(`  (${leftOutNote(h.stepsLeftOut)})`);
    for (const s of h.steps) lines.push(`  - ${describeStep(s, opts)}`);
  }
  return lines.join("\n");
}

export const leftOutNote = (n: number) => `${n} earlier step${n === 1 ? "" : "s"} left out`;

export interface StepStyle {
  /** Add the CSS path of elements that have a name too. */
  selectors?: boolean;
  /** How to write text taken from the page, and CSS paths, in the document's own markup. */
  text?: (s: string) => string;
  code?: (s: string) => string;
}

/**
 * One line a person can follow: `Click the "Save" button`. An element with no text of its own
 * is named by its CSS path instead.
 */
export function describeStep(s: ReproStep, style: StepStyle = {}): string {
  const { text = same, code = same } = style;
  const element = (name: string | undefined, role: ElementRole | undefined, target: string) => {
    // Masked text ("•••") and lone symbols don't say which element it was.
    if (!name || !/[\p{L}\p{N}]/u.test(name))
      return role ? `the ${role} ${code(target)}` : code(target);
    const named = role ? `the "${text(name)}" ${role}` : `"${text(name)}"`;
    return style.selectors ? `${named} (${code(target)})` : named;
  };
  switch (s.kind) {
    case "click":
      return `Click ${element(s.text, s.role, s.target)}`;
    case "input": {
      const field = element(s.name, s.role ?? (s.name ? "field" : undefined), s.target);
      if (s.checked !== undefined) return `${s.checked ? "Select" : "Clear"} ${field}`;
      if (s.role === "file picker") return `Pick a file in ${field}`;
      if (!s.value) return `Clear ${field}`;
      const verb = s.role === "dropdown" ? "Choose" : s.role === "slider" ? "Set" : "Type";
      return `${verb} "${text(s.value)}" in ${field}`;
    }
    case "nav":
      return `Navigate to ${redactUrl(s.url)}`;
    case "key":
      return `Press ${s.key}`;
    case "scroll":
      return `Scroll to ${s.y}px`;
  }
}

const same = (s: string) => s;

/** Extract a JSON object from a model reply that may be fenced or padded with prose. */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced?.[1] ?? trimmed).trim();
  // Fast path: the whole thing parses.
  try {
    return JSON.parse(candidate);
  } catch {
    /* fall through */
  }
  // Small models often emit the object then trailing junk (or a second object).
  // Pull out the FIRST balanced {...} object, ignoring braces inside strings.
  const obj = firstJsonObject(candidate);
  // Small models also leave out a comma between two members now and then.
  const repaired = restoreCommas(obj ?? candidate);
  try {
    return JSON.parse(repaired);
  } catch {
    /* fall through */
  }
  // A model that ran out of tokens stops partway through the object: keep what it finished.
  const partial = parsePartialObject(repaired);
  if (partial) return partial;
  throw new AiError("AI did not return valid JSON");
}

/** Put back the commas a model left out between members or items (`"…"\n  "labels": […]`).
 *  In JSON a value is never followed straight by a string, so a comma goes there. */
function restoreCommas(text: string): string {
  let out = "";
  let inStr = false;
  let esc = false;
  let afterValue = false; // the last token outside a string ended a value
  for (const c of text) {
    if (inStr) {
      out += c;
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') {
        inStr = false;
        afterValue = true;
      }
    } else if (c === '"') {
      out += afterValue ? ',"' : c;
      inStr = true;
      afterValue = false;
    } else {
      out += c;
      // A key's closing quote is followed by ":", which clears this before the value.
      if (!/\s/.test(c)) afterValue = c === "}" || c === "]" || /[0-9el]/.test(c);
    }
  }
  return out;
}

/**
 * The members of a JSON object that were written in full, for text that may stop partway
 * through it (a small model that keeps adding keys until it runs out of tokens). Null when
 * not one member is complete. Members are kept whole or not at all, never cut short.
 */
export function parsePartialObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  if (start === -1) return null;
  // Where a top-level member ends: at each top-level comma, and where the text (or the
  // object) ends.
  const cuts: number[] = [];
  let end = text.length;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') {
      inStr = true;
    } else if (c === "{" || c === "[") {
      depth++;
    } else if (c === "}" || c === "]") {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    } else if (c === "," && depth === 1) {
      cuts.push(i);
    }
  }
  cuts.push(end);
  for (let k = cuts.length - 1; k >= 0; k--) {
    try {
      const obj: unknown = JSON.parse(`${text.slice(start, cuts[k])}}`);
      if (obj && typeof obj === "object" && !Array.isArray(obj) && Object.keys(obj).length) {
        return obj as Record<string, unknown>;
      }
    } catch {
      /* the last member is unfinished: try the cut before it */
    }
  }
  return null;
}

/** Return the first complete, brace-balanced JSON object substring, or null. */
function firstJsonObject(s: string): string | null {
  const start = s.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') {
      inStr = true;
    } else if (c === "{") {
      depth++;
    } else if (c === "}") {
      depth--;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  return null;
}
