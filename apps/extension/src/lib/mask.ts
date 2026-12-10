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

/** The user's extra selectors to blur, one per line (a line may be a comma list); invalid lines
 *  are dropped. */
export function parseMaskSelectors(raw: string): string[] {
  return raw
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s && isValidSelector(s));
}

/** Parse the selector as the rule the mask will add. querySelector isn't strict enough: it
 *  closes an unclosed "[", "(" or quote, so "a [b" passes and then swallows every rule
 *  after it in the stylesheet. */
function isValidSelector(s: string): boolean {
  try {
    const sheet = new CSSStyleSheet();
    sheet.insertRule(`${s} {}`);
    return sheet.cssRules.length === 1 && sheet.cssRules[0] instanceof CSSStyleRule;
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
  /** Mask the page. False when the page blocks the mask styles (e.g. a strict CSP): then
   *  nothing is masked and the capture must not go ahead as if it were. */
  apply(selectors: string[]): boolean;
  clear(): void;
  /** True for a field whose value must not be recorded while masking is on. */
  isSensitiveField(el: Element): boolean;
}

/** Whether the field blur is actually in effect, checked on an off-screen probe field. */
function maskTakesEffect(): boolean {
  const probe = document.createElement("input");
  probe.type = "email";
  probe.style.cssText = "position:fixed;left:-9999px;top:0;";
  document.documentElement.append(probe);
  const ok = getComputedStyle(probe).filter !== "none";
  probe.remove();
  return ok;
}

export function createMasker(): Masker {
  let applied = false;
  let style: HTMLStyleElement | null = null;
  let sheet: CSSStyleSheet | null = null;
  let observer: MutationObserver | null = null;
  let scanTimer: ReturnType<typeof setTimeout> | null = null;
  let selectors: string[] = [];

  const rescan = () => {
    scanTimer = null;
    if (!applied || !supportsHighlights() || !document.body) return;
    CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(...piiRanges(document.body)));
  };
  // Throttle (not debounce): pages that mutate constantly would otherwise never rescan.
  const scheduleRescan = () => {
    scanTimer ??= setTimeout(rescan, 250);
  };

  const clear = () => {
    applied = false;
    observer?.disconnect();
    observer = null;
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = null;
    style?.remove();
    style = null;
    if (sheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
    sheet = null;
    selectors = [];
    if (supportsHighlights()) CSS.highlights.delete(HIGHLIGHT_NAME);
  };

  return {
    get active() {
      return applied;
    },
    apply(userSelectors) {
      selectors = userSelectors.filter(isValidSelector);
      // Built-in rules first, so a user selector can never affect them.
      const rules = [
        `::highlight(${HIGHLIGHT_NAME}) { color: transparent; background-color: #a8a29e; }`,
        `${SENSITIVE_FIELDS} { filter: blur(6px) !important; }`,
        ...selectors.map((s) => `${s} { filter: blur(8px) !important; }`),
      ];
      const css = rules.join("\n");
      // Every rule parsed (the text highlight included) and the field blur in effect.
      const works = (sheet: CSSStyleSheet | null | undefined) =>
        sheet?.cssRules.length === rules.length && maskTakesEffect();
      style ??= document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = css;
      if (!style.isConnected) (document.head ?? document.documentElement).append(style);
      // A page CSP can block a <style> added to it; a constructed stylesheet isn't subject to
      // style-src. Use it as the fallback, and report failure if neither takes effect.
      if (!works(style.sheet)) {
        try {
          if (sheet) sheet.replaceSync(css);
          else {
            const created = new CSSStyleSheet();
            created.replaceSync(css);
            document.adoptedStyleSheets = [...document.adoptedStyleSheets, created];
            sheet = created; // only once it's adopted, so clear() never touches the list needlessly
          }
        } catch {
          /* not supported here */
        }
        if (!works(sheet)) {
          clear();
          return false;
        }
      }
      applied = true;
      rescan();
      if (!observer) {
        observer = new MutationObserver(scheduleRescan);
        observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
      }
      return true;
    },
    clear,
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
