import { defineContentScript, browser } from "#imports";
import {
  CAPTURE_SOURCE,
  SESSION_PORT,
  type AreaRect,
  type CaptureMessage,
  type ContentRequest,
  type ContextResponse,
  type LiveClickMessage,
  type SessionMessage,
  type SessionRequest,
} from "@/messaging";
import { controlAt, nameOf, roleOf, shorten } from "@/lib/element-name";
import { afterPaint, createMasker, maskText } from "@/lib/mask";
import type {
  ConsoleEntry,
  ElementInfo,
  JsErrorEntry,
  NetworkEntry,
  PageInfo,
  ReproStep,
} from "@speqify/core";

const MAX = 100;
/** The longest typed value kept in a step. */
const MAX_VALUE = 60;

export default defineContentScript({
  matches: ["<all_urls>"],
  runAt: "document_start",
  main() {
    const consoleBuf: ConsoleEntry[] = [];
    const networkBuf: NetworkEntry[] = [];
    const errorBuf: JsErrorEntry[] = [];

    /** The panel's capture session while this document is part of one (see SESSION_PORT). */
    let session: ReturnType<typeof browser.runtime.connect> | null = null;
    // Identifies this document to the panel. Not crypto.randomUUID(): plain-http pages
    // (intranets, staging servers) aren't secure contexts and don't have it.
    const docId = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16)).join("-");
    let trackSteps = false;
    const masker = createMasker();
    const send = (msg: SessionMessage) => {
      try {
        session?.postMessage(msg);
      } catch {
        /* the port closed under us; the panel reconnects */
      }
    };
    const recordStep = (step: ReproStep) => {
      if (session && trackSteps) send({ type: "step", step });
    };

    const push = <T>(buf: T[], entry: T) => {
      buf.push(entry);
      if (buf.length > MAX) buf.shift();
    };

    // The page's world can post anything here, so only well-formed entries of the three kinds
    // get through (the panel sorts them by time and writes them into the issue).
    const wellFormed = (m: CaptureMessage): boolean => {
      const e = m.entry as unknown as Record<string, unknown> | null;
      if (typeof e !== "object" || e === null || !Number.isFinite(e.at)) return false;
      if (m.kind === "console") return typeof e.message === "string" && typeof e.level === "string";
      if (m.kind === "network") {
        return typeof e.url === "string" && typeof e.method === "string" && typeof e.status === "number";
      }
      return typeof e.message === "string" && (e.stack === undefined || typeof e.stack === "string");
    };
    window.addEventListener("message", (e: MessageEvent) => {
      if (e.source !== window) return;
      const data = e.data as CaptureMessage | undefined;
      if (!data || data.source !== CAPTURE_SOURCE || !wellFormed(data)) return;
      // During a session, also stream it: this document's buffers die with it on navigation.
      if (data.kind === "console") {
        push(consoleBuf, data.entry);
        if (session) send({ type: "console", entry: data.entry });
      } else if (data.kind === "network") {
        push(networkBuf, data.entry);
        if (session) send({ type: "network", entry: data.entry });
      } else if (data.kind === "error") {
        push(errorBuf, data.entry);
        if (session) send({ type: "error", entry: data.entry });
      }
    });

    const pageInfo = (): PageInfo => ({
      url: location.href,
      title: document.title,
      userAgent: navigator.userAgent,
      viewport: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio },
    });

    // ── Reproduction-step + live-cursor capture ────────────────────────────
    const viewport = () => ({ w: window.innerWidth, h: window.innerHeight });

    const onClick = (e: MouseEvent) => {
      if (!session) return;
      // Live ring for the canvas recorder (cheap; panel decides whether to draw).
      const live: LiveClickMessage = { type: "SPEQIFY_LIVE_CLICK", x: e.clientX, y: e.clientY, viewport: viewport() };
      void browser.runtime.sendMessage(live).catch(() => {});
      if (!trackSteps) return;
      const el = e.target as Element | null;
      if (!el) return;
      // The element inside a component's shadow tree, when the page lets us see it.
      const inner = (e.composedPath()[0] ?? el) as Element;
      const control = controlAt(inner.nodeType === 1 ? inner : el);
      const role = roleOf(control);
      // Ticking a box fires a change event too, which says what it was set to; a click on its
      // label is passed on to it.
      if (role === "checkbox" || role === "radio button") {
        if (control.localName === "input") return;
      } else if (!role && isBoxLabel(control)) return;
      recordStep({
        kind: "click",
        at: Date.now(),
        target: cssPath(controlAt(el)),
        text: nameOf(control, masker),
        role,
      });
    };

    const onChange = (e: Event) => {
      if (!session || !trackSteps) return;
      const el = e.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
      if (!el || !("value" in el)) return;
      const role = roleOf(el);
      const step = {
        kind: "input",
        at: Date.now(),
        target: cssPath(el),
        name: nameOf(el, masker),
        role,
      } as const;
      if (el.localName === "input" && (el.type === "checkbox" || el.type === "radio")) {
        recordStep({ ...step, checked: (el as HTMLInputElement).checked });
        return;
      }
      if (el.type === "file") {
        recordStep(step); // the file's name can be personal, and the path is made up
        return;
      }
      // Never record likely-sensitive fields verbatim. type="password" can be flipped
      // to "text" by show-password toggles, so also key off autocomplete + name/id hints.
      const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
      const hint = `${el.getAttribute("name") || ""} ${el.id || ""}`.toLowerCase();
      const isSecret =
        el.type === "password" ||
        /(current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp)/.test(ac) ||
        /pass|secret|token|otp|cvv|cvc|card|ssn|pin/.test(hint);
      const raw =
        el.localName === "select"
          ? [...(el as HTMLSelectElement).selectedOptions].map((o) => o.text.trim()).join(", ")
          : String(el.value ?? "");
      // Mask before cutting the text short, or a cut-off email no longer matches and leaks.
      const value = shorten(
        isSecret || (masker.active && masker.isSensitiveField(el))
          ? "•••"
          : masker.active
            ? maskText(raw)
            : raw,
        MAX_VALUE,
      );
      recordStep({ ...step, value: value || undefined });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === "Escape" || e.key === "Tab") {
        recordStep({ kind: "key", at: Date.now(), key: e.key });
      }
    };

    // Scroll fires in bursts; throttle to a periodic marker so the timeline shows
    // roughly where the user scrolled without flooding the buffer.
    let lastScrollAt = 0;
    const onScroll = () => {
      if (!session || !trackSteps) return;
      const now = Date.now();
      if (now - lastScrollAt < 450) return;
      lastScrollAt = now;
      recordStep({ kind: "scroll", at: now, y: Math.round(window.scrollY) });
    };

    document.addEventListener("click", onClick, true);
    document.addEventListener("change", onChange, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScroll, { passive: true });

    // The capture session lives as long as the panel's port: see SESSION_PORT.
    browser.runtime.onConnect.addListener((port) => {
      if (port.name !== SESSION_PORT) return;
      port.onMessage.addListener((msg: SessionRequest) => {
        if (msg.type !== "start") return;
        // Mask first, so nothing is recorded or painted unmasked once the session runs.
        if (msg.mask && !masker.apply(msg.mask)) {
          port.postMessage({ type: "mask-failed" } satisfies SessionMessage);
          return;
        }
        if (!msg.mask) masker.clear();
        session = port; // replaces a session this document had before the back/forward cache
        trackSteps = msg.trackSteps;
        void afterPaint().then(() => {
          if (session !== port) return;
          // Everything this document logged so far (also before the panel reached it, such as
          // errors while it loaded) goes with "started"; later entries stream after it.
          const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
          send({
            type: "started",
            doc: docId,
            page: pageInfo(),
            reloaded: nav?.type === "reload",
            console: [...consoleBuf],
            network: [...networkBuf],
            errors: [...errorBuf],
          });
        });
      });
      port.onDisconnect.addListener(() => {
        if (session !== port) return;
        session = null;
        trackSteps = false;
        masker.clear();
      });
    });

    browser.runtime.onMessage.addListener(
      (msg: ContentRequest, _sender, sendResponse: (r: unknown) => void) => {
        if (msg.type === "SPEQIFY_GET_CONTEXT") {
          sendResponse({
            page: pageInfo(),
            console: [...consoleBuf],
            network: [...networkBuf],
            errors: [...errorBuf],
          } satisfies ContextResponse);
          return false;
        }
        if (msg.type === "SPEQIFY_PICK_ELEMENT") {
          pickElement().then((element) => sendResponse({ element, viewport: viewport() }));
          return true; // async
        }
        if (msg.type === "SPEQIFY_PICK_AREA") {
          pickArea().then((rect) => sendResponse({ rect, viewport: viewport() }));
          return true; // async
        }
        return false;
      },
    );
  },
});

/** A label (or something inside one) that ticks a checkbox or radio button. */
function isBoxLabel(el: Element): boolean {
  const box = el.closest("label")?.control as HTMLInputElement | null | undefined;
  return box?.type === "checkbox" || box?.type === "radio";
}

function cssPath(el: Element): string {
  if (el.id) return `#${CSS.escape(el.id)}`;
  const parts: string[] = [];
  let node: Element | null = el;
  while (node && node.nodeType === 1 && parts.length < 6) {
    const current: Element = node;
    if (current.id) {
      parts.unshift(`#${CSS.escape(current.id)}`);
      break;
    }
    let sel = current.nodeName.toLowerCase();
    const parentEl = current.parentElement;
    if (parentEl) {
      const sameTag = Array.from(parentEl.children).filter(
        (c) => c.nodeName === current.nodeName,
      );
      if (sameTag.length > 1) sel += `:nth-of-type(${sameTag.indexOf(current) + 1})`;
    }
    parts.unshift(sel);
    node = parentEl;
  }
  return parts.join(" > ");
}

function toElementInfo(el: Element): ElementInfo {
  const r = el.getBoundingClientRect();
  return {
    selector: cssPath(el),
    rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
  };
}

function pickElement(): Promise<ElementInfo | null> {
  return new Promise((resolve) => {
    // A transparent veil on top swallows the click so the page can't react
    // (navigate, open a menu, submit) mid-pick. We read the element *under* the
    // veil via elementsFromPoint. (Earlier versions used pointer-events:none
    // overlays and only blocked "click", so page mousedown/links still fired —
    // that's why element-pick "didn't work" on interactive pages.)
    const veil = document.createElement("div");
    veil.style.cssText = "position:fixed;inset:0;z-index:2147483646;cursor:crosshair;background:transparent;";
    const box = document.createElement("div");
    box.style.cssText =
      "position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #6d5efc;background:rgba(109,94,252,.15);border-radius:4px;transition:all .04s ease;";
    const hint = document.createElement("div");
    hint.textContent = "Click an element · Esc to cancel";
    hint.style.cssText =
      "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#15131f;color:#fff;font:600 12px/1.4 system-ui,sans-serif;padding:6px 12px;border-radius:999px;pointer-events:none;box-shadow:0 4px 16px rgba(0,0,0,.4);";
    document.documentElement.append(veil, box, hint);
    const ours = new Set<Element>([veil, box, hint]);

    // pointer-events:none elements (box/hint) are skipped by elementsFromPoint;
    // the veil itself is auto, so filter it out to get the real target underneath.
    const elementUnder = (x: number, y: number): Element | null =>
      document.elementsFromPoint(x, y).find((el) => !ours.has(el)) ?? null;

    let current: Element | null = null;
    const onMove = (e: MouseEvent) => {
      const el = elementUnder(e.clientX, e.clientY);
      if (!el) return;
      current = el;
      const r = el.getBoundingClientRect();
      box.style.left = `${r.left}px`;
      box.style.top = `${r.top}px`;
      box.style.width = `${r.width}px`;
      box.style.height = `${r.height}px`;
    };
    const swallow = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    const swallowed = ["mousedown", "mouseup", "pointerdown", "pointerup", "contextmenu"];
    const cleanup = () => {
      veil.removeEventListener("mousemove", onMove);
      veil.removeEventListener("click", onClick, true);
      for (const t of swallowed) veil.removeEventListener(t, swallow, true);
      document.removeEventListener("keydown", onKey, true);
      veil.remove();
      box.remove();
      hint.remove();
    };
    const onClick = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const el = current ?? elementUnder(e.clientX, e.clientY);
      cleanup();
      resolve(el ? toElementInfo(el) : null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cleanup();
        resolve(null);
      }
    };
    veil.addEventListener("mousemove", onMove);
    veil.addEventListener("click", onClick, true);
    for (const t of swallowed) veil.addEventListener(t, swallow, true);
    document.addEventListener("keydown", onKey, true);
  });
}

/** Drag a rectangle over the page; resolves the selected viewport region in CSS px. */
function pickArea(): Promise<AreaRect | null> {
  return new Promise((resolve) => {
    const veil = document.createElement("div");
    veil.style.cssText =
      "position:fixed;inset:0;z-index:2147483647;cursor:crosshair;background:rgba(21,19,31,.25);";
    const rectEl = document.createElement("div");
    rectEl.style.cssText =
      "position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #6d5efc;background:rgba(109,94,252,.12);box-shadow:0 0 0 100vmax rgba(21,19,31,.25);display:none;";
    const hint = document.createElement("div");
    hint.textContent = "Drag to select an area · Esc to cancel";
    hint.style.cssText =
      "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#15131f;color:#fff;font:600 12px/1.4 system-ui,sans-serif;padding:6px 12px;border-radius:999px;pointer-events:none;box-shadow:0 4px 16px rgba(0,0,0,.4);";
    document.documentElement.append(veil, rectEl, hint);

    let sx = 0;
    let sy = 0;
    let dragging = false;

    const geom = (e: MouseEvent): AreaRect => {
      const x = Math.min(sx, e.clientX);
      const y = Math.min(sy, e.clientY);
      return { x, y, w: Math.abs(e.clientX - sx), h: Math.abs(e.clientY - sy) };
    };
    const cleanup = () => {
      veil.removeEventListener("mousedown", onDown);
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("mouseup", onUp, true);
      document.removeEventListener("keydown", onKey, true);
      veil.remove();
      rectEl.remove();
      hint.remove();
    };
    const onDown = (e: MouseEvent) => {
      dragging = true;
      sx = e.clientX;
      sy = e.clientY;
      rectEl.style.display = "block";
    };
    const onMove = (e: MouseEvent) => {
      if (!dragging) return;
      const g = geom(e);
      rectEl.style.left = `${g.x}px`;
      rectEl.style.top = `${g.y}px`;
      rectEl.style.width = `${g.w}px`;
      rectEl.style.height = `${g.h}px`;
    };
    const onUp = (e: MouseEvent) => {
      if (!dragging) return;
      const g = geom(e);
      cleanup();
      resolve(g.w > 8 && g.h > 8 ? g : null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        cleanup();
        resolve(null);
      }
    };
    veil.addEventListener("mousedown", onDown);
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("mouseup", onUp, true);
    document.addEventListener("keydown", onKey, true);
  });
}
