// The side panel's end of the link to the Speqify connector, the small MCP server the user's own
// AI agent runs (apps/connector). The connector listens on 127.0.0.1; the panel says hello, then
// long-polls for the agent's requests and answers them in its next poll. Nothing here starts
// the agent: the user does, in their own terminal or app.
import { DEFAULT_PORT } from "./constants";

export type AgentLinkState =
  | { kind: "off" }
  /** Another Speqify panel (another window) holds the link. */
  | { kind: "elsewhere" }
  /** Nothing answers on the port: the agent (and so the connector) isn't running. */
  | { kind: "waiting" }
  /** A Speqify connector answers, started with another pairing code. */
  | { kind: "wrongCode" }
  /** Something that isn't the Speqify connector answers on the port. */
  | { kind: "foreign" }
  | { kind: "connected"; client: string | null; connector: string };

export interface AgentRequest {
  id: number;
  method: string;
  params: unknown;
  /** Sent before to a panel that went away without answering. */
  resent?: boolean;
}

export type AgentHandler = (req: AgentRequest) => Promise<unknown>;

interface Answer {
  speqify?: string;
  requests?: AgentRequest[];
  connector?: string;
  client?: string | null;
}

const RETRY_MS = 3000;
/** Longer than the connector holds a poll (20 s). */
const POLL_TIMEOUT_MS = 30_000;
/** No request may hold the link longer than this; the connector gives up on it by then. */
const HANDLER_TIMEOUT_MS = 170_000;
/** The connector's longest tool timeout (submit_issue): a reply after it reaches no one. */
const REPLY_TTL_MS = 185_000;
const LOCK = "speqify-agent-link";

/** Keep the panel linked to the connector until the returned stop function is called. Only one
 *  panel in the browser profile links at a time (Web Locks); the others wait their turn. */
export function linkAgent(
  opts: { port?: number; pair: string },
  handle: AgentHandler,
  onState: (s: AgentLinkState) => void,
): () => void {
  const base = `http://127.0.0.1:${opts.port ?? DEFAULT_PORT}`;
  const panel = randomId();
  const headers = {
    "content-type": "application/json",
    "x-speqify-pair": opts.pair,
    "x-speqify-panel": panel,
  };
  const stop = new AbortController();
  let last = "";
  const report = (s: AgentLinkState) => {
    const key = JSON.stringify(s);
    if (key === last) return;
    last = key;
    onState(s);
  };
  const connected = (a: Answer) =>
    report({ kind: "connected", client: a.client ?? null, connector: a.connector ?? "" });

  const post = async (path: string, body: unknown, timeoutMs: number): Promise<Response> => {
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(timeoutMs)]);
    return fetch(`${base}${path}`, { method: "POST", headers, body: JSON.stringify(body), signal });
  };
  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      stop.signal.addEventListener("abort", () => {
        clearTimeout(t);
        resolve();
      });
    });
  /** Replies not delivered yet. Each request is answered on its own as soon as it's done (a slow
   *  upload must not hold up a quick list), and a reply survives a broken poll. */
  const outbox: { id: number; result?: unknown; error?: string; at: number }[] = [];
  /** Requests being answered or waiting in the outbox: the connector sends them again after a
   *  broken poll, as it can't tell whether that poll's answer arrived. */
  const handling = new Set<number>();
  let delivering = false;
  const deliver = async () => {
    if (delivering) return;
    delivering = true;
    try {
      while (outbox.length && !stop.signal.aborted) {
        // The agent has given up on anything older than its longest tool timeout.
        const fresh = outbox.filter((r) => Date.now() - r.at < REPLY_TTL_MS);
        for (const r of outbox) if (!fresh.includes(r)) handling.delete(r.id);
        outbox.splice(0, outbox.length, ...fresh);
        if (!fresh.length) break;
        try {
          const r = await post("/reply", { replies: fresh.map(({ at: _, ...r }) => r) }, 10_000);
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          for (const sent of outbox.splice(0, fresh.length)) handling.delete(sent.id);
        } catch {
          await pause(1000);
        }
      }
    } finally {
      delivering = false;
    }
  };
  const answer = async (req: AgentRequest) => {
    try {
      const result = await Promise.race([
        handle(req),
        pause(HANDLER_TIMEOUT_MS).then(() => {
          throw new Error("Speqify took too long to answer.");
        }),
      ]);
      return { id: req.id, result };
    } catch (e) {
      return { id: req.id, error: e instanceof Error ? e.message : String(e) };
    }
  };

  const run = async () => {
    while (!stop.signal.aborted) {
      // Find the connector.
      let res: Response;
      try {
        res = await post("/hello", {}, 5000);
      } catch {
        if (stop.signal.aborted) return;
        report({ kind: "waiting" });
        await pause(RETRY_MS);
        continue;
      }
      const hello = (await res.json().catch(() => ({}))) as Answer;
      if (hello.speqify !== "connector") {
        report({ kind: "foreign" });
        await pause(RETRY_MS * 3);
        continue;
      }
      if (res.status === 401) {
        report({ kind: "wrongCode" });
        await pause(RETRY_MS * 2);
        continue;
      }
      if (!res.ok) {
        report({ kind: "waiting" });
        await pause(RETRY_MS);
        continue;
      }
      connected(hello);

      // Serve the agent's requests until the link breaks.
      void deliver();
      while (!stop.signal.aborted) {
        let a: Answer;
        try {
          const r = await post("/poll", {}, POLL_TIMEOUT_MS);
          if (!r.ok) break;
          a = (await r.json()) as Answer;
        } catch {
          break;
        }
        connected(a);
        for (const req of a.requests ?? []) {
          if (handling.has(req.id)) continue;
          handling.add(req.id);
          void answer(req).then((reply) => {
            outbox.push({ ...reply, at: Date.now() });
            void deliver();
          });
        }
      }
      if (!stop.signal.aborted) await pause(500);
    }
  };

  if (navigator.locks) {
    void navigator.locks
      .request(LOCK, { ifAvailable: true }, async (lock) => {
        if (lock) return run();
        // Another panel has the link: wait for it to let go.
        report({ kind: "elsewhere" });
        return navigator.locks.request(LOCK, { signal: stop.signal }, run);
      })
      .catch(() => {
        /* stopped while waiting for the lock */
      });
  } else {
    void run();
  }

  return () => {
    stop.abort();
    onState({ kind: "off" });
  };
}

/** A pairing code: 8 letters and digits that can't be confused (no 0/O, 1/I/L), as XXXX-XXXX. */
export function newPairingCode(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const chars = [...crypto.getRandomValues(new Uint8Array(8))].map(
    (b) => alphabet[b % alphabet.length],
  );
  return `${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
}

function randomId(): string {
  return [...crypto.getRandomValues(new Uint8Array(8))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
