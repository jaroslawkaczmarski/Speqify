/**
 * Best-effort masking of personal data on the captured page, while a capture runs.
 *
 * - Personal form fields (email, phone, password, name, address, card: by type, autocomplete,
 *   or a name/id/placeholder that says so) and any user-listed selectors are blurred with CSS.
 *   Fields recognisable only by their <label> text get a `data-speqify-mask` attribute while
 *   masking is on, which the same rule blurs; it's removed when masking ends.
 * - Emails and phone numbers in page text are painted over with the CSS Custom Highlight API,
 *   which leaves the page's DOM untouched. Browsers without it still get the field blur.
 *
 * Not covered: iframes, shadow DOM, canvas, images, and emails typed into plain text inputs.
 * Runs in the content script; `maskText` is also applied to recorded repro-step text.
 */

const HIGHLIGHT_NAME = "speqify-mask";
const STYLE_ID = "speqify-mask-style";
/** Marks a field whose label says it holds personal data (see `labelledPersonal`). */
const MASK_ATTR = "data-speqify-mask";

// `autocomplete` values for personal data.
const AUTOCOMPLETE_TOKENS = ["name", "email", "tel", "address", "postal", "cc-", "bday", "password", "one-time-code"];
// Personal-data words in a field's `name`/`id`. Specific on purpose: a bare "name" would blur
// usernames, company and project names, and short tokens like "dob", "nip" or "lname" sit
// inside common words ("adobe", "snippet", "modelName").
const FIELD_NAME_TOKENS = [
  "fullname", "full_name", "full-name",
  "firstname", "first_name", "first-name",
  "lastname", "last_name", "last-name",
  "middlename", "middle_name", "middle-name",
  "givenname", "given_name", "given-name",
  "familyname", "family_name", "family-name",
  "surname", "nazwisko", "imie",
  "email", "e-mail", "phone_", "phone-", "_phone", "-phone", "phonenumber", "telephone", "mobile", "telefon",
  "address", "adres", "street", "ulica", "postcode", "postal", "zipcode", "zip_code", "zip-code",
  "birth", "bday", "passport", "pesel", "iban",
  "cardnumber", "card_number", "card-number", "cvv", "cvc", "password",
];
// Whole `name`/`id` values that are personal data on their own.
const FIELD_NAME_EXACT = ["name", "first", "last", "fname", "lname", "ssn", "dob", "tel", "zip", "nip"];
// A bare "phone" would also match "microphone" and "headphones", so phone fields are matched by
// a leading "phone" (any case) or a camelCase "…Phone" ending (case-sensitive: not "microphone").
const PHONE_FIELD = ['[name^="phone" i]', '[id^="phone" i]', '[name$="Phone"]', '[id$="Phone"]'];
// Words in a field's placeholder or accessible label, e.g. placeholder="Full name".
const FIELD_LABEL_TOKENS = [
  "full name", "first name", "last name", "surname", "your name",
  "imię", "nazwisko", "e-mail", "email", "phone number", "telephone", "mobile number", "your phone", "telefon",
  "address", "adres", "date of birth", "data urodzenia",
];

/** Form fields that hold personal data: by type, `autocomplete`, or a `name`/`id`/placeholder/
 *  `aria-label` that says so. Fields known only by their <label> text are `labelledPersonal`.
 *  The blur and the recorded steps use both, so they always agree. */
export const SENSITIVE_FIELDS = [
  'input[type="email" i]',
  'input[type="tel" i]',
  'input[type="password" i]',
  ":is(input, textarea, select):is(" +
    [
      ...AUTOCOMPLETE_TOKENS.map((t) => `[autocomplete*="${t}" i]`),
      ...FIELD_NAME_TOKENS.flatMap((t) => [`[name*="${t}" i]`, `[id*="${t}" i]`]),
      ...FIELD_NAME_EXACT.flatMap((t) => [`[name="${t}" i]`, `[id="${t}" i]`]),
      ...PHONE_FIELD,
      ...FIELD_LABEL_TOKENS.flatMap((t) => [`[placeholder*="${t}" i]`, `[aria-label*="${t}" i]`]),
      '[placeholder^="phone" i]',
      '[aria-label^="phone" i]',
    ].join(", ") +
    '):not([type="submit" i], [type="button" i], [type="reset" i], [type="image" i], [type="hidden" i])',
].join(", ");

// Personal-data words in a field's <label> (or aria-labelledby) text, as whole words in any
// script: "Microphone" isn't a phone and "Company name" isn't a name. A bare "Name" counts only
// as the whole label.
const LABEL_WORDS = new RegExp(
  "(?<![\\p{L}\\p{N}])(?:" +
    [
      "full name", "first name", "last name", "given name", "family name", "middle name", "your name",
      "surname", "e-?mail", "phone", "telephone", "mobile", "address", "street", "post ?code",
      "postal code", "zip(?: code)?", "date of birth", "birthday", "passport", "iban", "card number",
      "cvv", "cvc", "ssn", "imię", "nazwisko", "telefon", "adres", "ulica", "kod pocztowy",
      "data urodzenia", "pesel",
    ].join("|") +
    ")(?![\\p{L}\\p{N}])",
  "iu",
);
const NAME_LABEL = /^\s*name\s*[:*]?\s*$/i;
const NON_TEXT_INPUTS = new Set(["submit", "button", "reset", "image", "hidden", "checkbox", "radio", "range", "color", "file"]);

/** An element's text, without the text of a field inside it (a <select>'s options), of scripts
 *  and styles, and of the parts `skip` names. Stops once it is longer than any name. */
export function ownText(el: Element, skip?: (parent: Element) => boolean): string {
  let text = "";
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node && text.length < 1000; node = walker.nextNode()) {
    const parent = node.parentElement;
    const field = parent?.closest("select, textarea, datalist, script, style, noscript");
    if (parent && ((field && field !== el) || skip?.(parent))) continue;
    text += node.nodeValue ?? "";
  }
  return text;
}

/** True for a text field whose <label> or aria-labelledby text says it holds personal data. */
export function labelledPersonal(el: Element): boolean {
  // Element names, not instanceof: content scripts see page elements through wrappers.
  const tag = el.localName;
  if (tag !== "input" && tag !== "textarea" && tag !== "select") return false;
  const field = el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  if (tag === "input" && NON_TEXT_INPUTS.has((field as HTMLInputElement).type)) return false;
  const texts = [...(field.labels ?? [])].map((l) => ownText(l));
  for (const id of el.getAttribute("aria-labelledby")?.split(/\s+/) ?? []) {
    const ref = id && document.getElementById(id);
    if (ref) texts.push(ownText(ref));
  }
  return texts.some((t) => NAME_LABEL.test(t) || LABEL_WORDS.test(t));
}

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
  /** True when masking is on and the element is in a part of the page the user asked to blur. */
  isHidden(el: Element): boolean;
  maskText(text: string): string;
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

  const marked = new Set<Element>();
  // Mark fields the CSS selector can't recognise because only their label says what they hold.
  const markLabelled = () => {
    for (const el of document.querySelectorAll("input, textarea, select")) {
      if (!marked.has(el) && labelledPersonal(el)) {
        el.setAttribute(MASK_ATTR, "");
        marked.add(el);
      }
    }
  };
  const rescan = () => {
    scanTimer = null;
    if (!applied || !document.body) return;
    markLabelled();
    if (supportsHighlights()) CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(...piiRanges(document.body)));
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
    for (const el of marked) el.removeAttribute(MASK_ATTR);
    marked.clear();
    if (supportsHighlights()) CSS.highlights.delete(HIGHLIGHT_NAME);
  };

  const isHidden = (el: Element) =>
    selectors.some((s) => {
      try {
        return el.closest(s) !== null;
      } catch {
        return false;
      }
    });

  return {
    get active() {
      return applied;
    },
    apply(userSelectors) {
      selectors = userSelectors.filter(isValidSelector);
      // Built-in rules first, so a user selector can never affect them.
      const rules = [
        `::highlight(${HIGHLIGHT_NAME}) { color: transparent; background-color: #a8a29e; }`,
        `${SENSITIVE_FIELDS}, [${MASK_ATTR}] { filter: blur(6px) !important; }`,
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
      return el.matches(SENSITIVE_FIELDS) || labelledPersonal(el) || isHidden(el);
    },
    isHidden,
    maskText,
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
