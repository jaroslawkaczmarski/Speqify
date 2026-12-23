import { defineContentScript } from "#imports";
import { CAPTURE_SOURCE, type CaptureMessage } from "@/messaging";
import { briefJson } from "@/lib/brief-json";
import type { ConsoleLevel } from "@speqify/core";

/**
 * Runs in the page's MAIN world so it can observe the page's own console,
 * errors, and network activity (an isolated content script cannot). It only
 * relays data out via window.postMessage — never touches chrome.* APIs.
 */
export default defineContentScript({
  matches: ["<all_urls>"],
  runAt: "document_start",
  world: "MAIN",
  main() {
    install();
  },
});

function install() {
  const post = (msg: CaptureMessage) => {
    try {
      // Pin to our own origin so co-resident page/extension scripts can't eavesdrop.
      window.postMessage(msg, window.location.origin);
    } catch {
      /* ignore serialization failures */
    }
  };

  /** How much of a console message is kept. */
  const MESSAGE_CHARS = 1000;
  const fmt = (args: unknown[]): string => {
    let message = "";
    for (const [i, a] of args.entries()) {
      if (message.length >= MESSAGE_CHARS) break;
      if (i) message += " ";
      if (typeof a === "string") message += a;
      else if (a instanceof Error) message += `${a.name}: ${a.message}`;
      else {
        try {
          message += briefJson(a, MESSAGE_CHARS);
        } catch {
          message += String(a);
        }
      }
    }
    return message.slice(0, MESSAGE_CHARS);
  };

  const hookConsole = (level: ConsoleLevel) => {
    const orig = console[level] as (...args: unknown[]) => void;
    if (typeof orig !== "function") return;
    console[level] = (...args: unknown[]) => {
      try {
        const entry = { level, message: fmt(args), at: Date.now() };
        post({ source: CAPTURE_SOURCE, kind: "console", entry });
      } catch {
        /* a value that can't be put in words must not break the page's own call */
      }
      orig.apply(console, args);
    };
  };
  hookConsole("error");
  hookConsole("warn");

  window.addEventListener(
    "error",
    (e: ErrorEvent) => {
      post({
        source: CAPTURE_SOURCE,
        kind: "error",
        entry: {
          message: e.message || String(e.error ?? "Unknown error"),
          stack: e.error instanceof Error ? e.error.stack : undefined,
          at: Date.now(),
        },
      });
    },
    true,
  );

  window.addEventListener("unhandledrejection", (e: PromiseRejectionEvent) => {
    const reason = e.reason;
    post({
      source: CAPTURE_SOURCE,
      kind: "error",
      entry: {
        message: reason instanceof Error ? `${reason.name}: ${reason.message}` : `Unhandled rejection: ${String(reason)}`,
        stack: reason instanceof Error ? reason.stack : undefined,
        at: Date.now(),
      },
    });
  });

  // Only requests that failed get here. `status` 0: no answer came.
  const recordNet = (method: string, url: string, status: number) => {
    // Drop the query string/fragment before buffering — they often carry tokens.
    const safeUrl = url.replace(/[?#].*$/, "").slice(0, 500);
    post({
      source: CAPTURE_SOURCE,
      kind: "network",
      entry: { method: method.toUpperCase(), url: safeUrl, status, ok: false, at: Date.now() },
    });
  };

  // Requests still open when the page goes away are cut off by the browser, not by a fault.
  let leaving = false;
  window.addEventListener("pagehide", () => (leaving = true));
  window.addEventListener("pageshow", () => (leaving = false));

  /** The page called the request off itself (a new search replaced it, a view closed). Running
   *  into the page's own time limit is a failure all the same. */
  const calledOff = (err: unknown, signal: AbortSignal | null | undefined) => {
    const reason: unknown = signal?.aborted ? signal.reason : err;
    const name = (reason as { name?: unknown } | null)?.name;
    return signal?.aborted ? name !== "TimeoutError" : name === "AbortError";
  };

  // fetch — record only failures to keep the buffer signal-rich.
  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : null;
      const method = init?.method ?? request?.method ?? "GET";
      const url = request?.url ?? String(input);
      try {
        const res = await origFetch(input as RequestInfo, init);
        // Not `!res.ok`: the browser hides the outcome of no-cors requests (analytics, beacons)
        // and unfollowed redirects as status 0, which says nothing about a failure.
        if (res.status >= 400) recordNet(method, url, res.status);
        return res;
      } catch (err) {
        if (!leaving && !calledOff(err, init?.signal ?? request?.signal)) recordNet(method, url, 0);
        throw err;
      }
    };
  }

  // XHR
  const XHR = window.XMLHttpRequest;
  if (XHR) {
    const open = XHR.prototype.open;
    const send = XHR.prototype.send;
    XHR.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL) {
      (this as XMLHttpRequest & { __speqify?: { method: string; url: string } }).__speqify = {
        method: String(method),
        url: String(url),
      };
      // eslint-disable-next-line prefer-rest-params
      return open.apply(this, arguments as unknown as Parameters<typeof open>);
    };
    XHR.prototype.send = function (this: XMLHttpRequest, ...args: unknown[]) {
      const meta = (this as XMLHttpRequest & { __speqify?: { method: string; url: string } }).__speqify;
      if (meta) {
        const done = new AbortController(); // the object can be opened and sent again
        const on = (event: string, fn: () => void) =>
          this.addEventListener(event, fn, { signal: done.signal });
        const failed = () => {
          if (!leaving) recordNet(meta.method, meta.url, 0);
        };
        on("load", () => {
          if (this.status >= 400) recordNet(meta.method, meta.url, this.status);
        });
        on("error", failed);
        on("timeout", failed);
        on("loadend", () => done.abort()); // also after "abort", which is the page's own doing
      }
      return send.apply(this, args as unknown as Parameters<typeof send>);
    };
  }
}
