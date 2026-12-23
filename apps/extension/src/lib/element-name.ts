// What a person would call an element on the page: "the Save button", not
// "form > div:nth-of-type(3) > button". Runs in the content script, for the recorded steps.
import type { ElementRole } from "@speqify/core";
import { ownText, type Masker } from "./mask";

/** The longest name worth keeping, and the longest text that is still a name: clicking on an
 *  empty spot of a panel hits an element that holds the whole panel's text. */
const MAX_NAME = 60;
const MAX_TEXT = 160;

const ROLES: Record<string, ElementRole> = {
  button: "button",
  link: "link",
  tab: "tab",
  menuitem: "menu item",
  menuitemcheckbox: "menu item",
  menuitemradio: "menu item",
  option: "option",
  treeitem: "option",
  checkbox: "checkbox",
  radio: "radio button",
  switch: "switch",
  textbox: "field",
  searchbox: "field",
  spinbutton: "field",
  combobox: "dropdown",
  listbox: "dropdown",
  slider: "slider",
  img: "image",
};

const INPUT_ROLES: Record<string, ElementRole> = {
  button: "button",
  submit: "button",
  reset: "button",
  image: "button",
  checkbox: "checkbox",
  radio: "radio button",
  range: "slider",
  file: "file picker",
};

export function roleOf(el: Element): ElementRole | undefined {
  const aria = ROLES[el.getAttribute("role")?.trim().toLowerCase() ?? ""];
  if (aria) return aria;
  switch (el.localName) {
    case "button":
    case "summary":
      return "button";
    case "a":
      return el.hasAttribute("href") ? "link" : undefined;
    case "input":
      return INPUT_ROLES[(el as HTMLInputElement).type] ?? "field";
    case "textarea":
      return "field";
    case "select":
      return "dropdown";
    case "option":
      return "option";
    case "img":
      return "image";
    default:
      return (el as HTMLElement).isContentEditable ? "field" : undefined;
  }
}

/** The control a click landed in: the button, not the icon inside it. */
export function controlAt(el: Element): Element {
  return (
    el.closest(
      `button, a[href], input, select, textarea, summary, option, ${Object.keys(ROLES)
        .filter((r) => r !== "img" && r !== "listbox")
        .map((r) => `[role="${r}"]`)
        .join(", ")}`,
    ) ?? el
  );
}

/**
 * The element's name as shown on the page (or as a screen reader says it), with whatever the
 * blur hides left out. Undefined when it has none.
 */
export function nameOf(el: Element, masker: Masker): string | undefined {
  const role = roleOf(el);
  const isField =
    role === "field" || role === "dropdown" || role === "slider" || role === "file picker";
  const doc = el.ownerDocument;
  const byId = (el.getAttribute("aria-labelledby")?.split(/\s+/) ?? [])
    .map((id) => (id ? doc.getElementById(id) : null))
    .filter((ref) => ref !== null);
  const labels: Element[] = [...((el as HTMLInputElement).labels ?? [])];

  /** The first match inside the element that the blur doesn't hide. */
  const shown = (selector: string) =>
    [...el.querySelectorAll(selector)].find((inner) => !masker.isHidden(inner));

  const candidates: (() => string)[] = [
    () => byId.map((ref) => shownText(ref, masker)).join(" "),
    () => el.getAttribute("aria-label") ?? "",
    () => labels.map((l) => shownText(l, masker)).join(" "),
    () => (isField ? (el.getAttribute("placeholder") ?? "") : ""),
    // A field's own text is what was typed into it, not its name.
    () => (isField ? "" : buttonValue(el) || shownText(el, masker)),
    () => el.getAttribute("alt") ?? shown("img[alt]")?.getAttribute("alt") ?? "",
    () => el.getAttribute("title") ?? shown("svg title")?.textContent ?? "",
  ];
  for (const candidate of candidates) {
    const text = candidate().replace(/\s+/g, " ").trim();
    if (!text) continue;
    if (!role && text.length > MAX_TEXT) return undefined;
    if (masker.isHidden(el)) return "•••";
    // Mask before cutting it short, or a cut-off email or number no longer matches and leaks.
    return shorten(masker.active ? masker.maskText(text) : text, MAX_NAME);
  }
  return undefined;
}

export function shorten(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function buttonValue(el: Element): string {
  if (el.localName !== "input") return "";
  const { type, value } = el as HTMLInputElement;
  if (type === "submit") return value || "Submit";
  if (type === "reset") return value || "Reset";
  return type === "button" ? value : "";
}

/** The element's text without what the user asked to blur inside it. */
function shownText(el: Element, masker: Masker): string {
  return ownText(el, (parent) => masker.isHidden(parent));
}
