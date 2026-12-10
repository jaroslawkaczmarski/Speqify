/**
 * Best-effort masking of personal data on the captured page, while a capture runs.
 *
 * - Personal form fields (email, phone, password, name/address/card autocomplete) and any
 *   user-listed selectors are blurred with CSS.
 * - Emails and phone numbers in page text are painted over with the CSS Custom Highlight API,
 *   which leaves the page's DOM untouched. Browsers without it still get the field blur.
 *
 * Not covered: iframes, shadow DOM, canvas, images, and emails typed into plain text inputs.
 * Runs in the content script; `maskText` is also applied to recorded repro-step text.
 */

const HIGHLIGHT_NAME = "speqify-mask";
const STYLE_ID = "speqify-mask-style";

/** Form fields that hold personal data. */
export const SENSITIVE_FIELDS = [
  'input[type="email" i]',
  'input[type="tel" i]',
  'input[type="password" i]',
  ":is(input, textarea, select):is(" +
    [
      "name",
      "email",
      "tel",
      "address",
      "postal",
      "cc-",
      "bday",
      "password",
      "one-time-code",
    ]
      .map((t) => `[autocomplete*="${t}" i]`)
      .join(", ") +
    ")",
].join(", ");

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
// Candidate phone numbers; `isPhone` then requires 9–15 digits and either a leading "+" or at
// least two separators, so dates (2026-12-10), prices and plain ids are left alone.
const PHONE_CANDIDATE =
  /(?<![\w+])(?:\+\d{8,14}|(?:\+\d{1,3}[\s-]?)?(?:\(\d{1,4}\)[\s-]?)?\d{2,4}(?:[\s-]\d{2,4}){1,4})(?![\w-])/g;

function isPhone(s: string): boolean {
  const digits = s.replace(/\D/g, "").length;
  if (digits < 9 || digits > 15) return false;
  return s.startsWith("+") || (s.match(/[\s-]/g)?.length ?? 0) >= 2;
}

/** Character ranges of emails and phone numbers in a string. */
export function piiSpans(text: string): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  for (const m of text.matchAll(EMAIL)) spans.push({ start: m.index, end: m.index + m[0].length });
  for (const m of text.matchAll(PHONE_CANDIDATE)) {
    const start = m.index;
    const end = start + m[0].length;
    if (isPhone(m[0]) && !spans.some((s) => start < s.end && end > s.start)) spans.push({ start, end });
  }
  return spans.sort((a, b) => a.start - b.start);
}

/** Replace emails and phone numbers in a string with "•••". */
export function maskText(text: string): string {
  let out = "";
  let at = 0;
  for (const s of piiSpans(text)) {
    out += `${text.slice(at, s.start)}•••`;
    at = s.end;
  }
  return out + text.slice(at);
}

/** The user's extra selectors to blur, one per line; invalid lines are dropped. */
export function parseMaskSelectors(raw: string): string[] {
  return raw
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s && isValidSelector(s));
}

function isValidSelector(s: string): boolean {
  try {
    return CSS.supports(`selector(${s})`);
  } catch {
    return false;
  }
}

const SKIP_TEXT_IN = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TEXTAREA"]);
const MAX_RANGES = 3000;

function piiRanges(root: Node): Range[] {
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      const parent = node.parentElement;
      if (!parent || SKIP_TEXT_IN.has(parent.nodeName)) return NodeFilter.FILTER_REJECT;
      return /[@\d]/.test(node.nodeValue ?? "") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  for (let node = walker.nextNode(); node && ranges.length < MAX_RANGES; node = walker.nextNode()) {
    for (const s of piiSpans(node.nodeValue ?? "")) {
      const range = document.createRange();
      range.setStart(node, s.start);
      range.setEnd(node, s.end);
      ranges.push(range);
    }
  }
  return ranges;
}

const supportsHighlights = (): boolean =>
  typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined";

export interface Masker {
  readonly active: boolean;
  apply(selectors: string[]): void;
  clear(): void;
  /** True for a field whose value must not be recorded while masking is on. */
  isSensitiveField(el: Element): boolean;
}

export function createMasker(): Masker {
  let style: HTMLStyleElement | null = null;
  let observer: MutationObserver | null = null;
  let scanTimer: ReturnType<typeof setTimeout> | null = null;
  let selectors: string[] = [];

  const rescan = () => {
    scanTimer = null;
    if (!style || !supportsHighlights() || !document.body) return;
    CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(...piiRanges(document.body)));
  };
  // Throttle (not debounce): pages that mutate constantly would otherwise never rescan.
  const scheduleRescan = () => {
    scanTimer ??= setTimeout(rescan, 250);
  };

  return {
    get active() {
      return style !== null;
    },
    apply(userSelectors) {
      selectors = userSelectors.filter(isValidSelector);
      style ??= document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = [
        `${SENSITIVE_FIELDS} { filter: blur(6px) !important; }`,
        ...selectors.map((s) => `${s} { filter: blur(8px) !important; }`),
        `::highlight(${HIGHLIGHT_NAME}) { color: transparent; background-color: #a8a29e; }`,
      ].join("\n");
      if (!style.isConnected) (document.head ?? document.documentElement).append(style);
      rescan();
      if (!observer) {
        observer = new MutationObserver(scheduleRescan);
        observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
      }
    },
    clear() {
      observer?.disconnect();
      observer = null;
      if (scanTimer) clearTimeout(scanTimer);
      scanTimer = null;
      style?.remove();
      style = null;
      selectors = [];
      if (supportsHighlights()) CSS.highlights.delete(HIGHLIGHT_NAME);
    },
    isSensitiveField(el) {
      if (el.matches(SENSITIVE_FIELDS)) return true;
      return selectors.some((s) => {
        try {
          return el.closest(s) !== null;
        } catch {
          return false;
        }
      });
    },
  };
}

/** Resolve once the page has painted the latest style change (or soon after, if it can't). */
export function afterPaint(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 150);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        clearTimeout(timer);
        resolve();
      }),
    );
  });
}
