// The loopback link between this process and Speqify's side panel. The panel says hello, then
// long-polls POST /poll, which returns the requests the agent made since (or none after POLL_MS).
// It answers each request with POST /reply as soon as it's done. The panel counts as connected
// while its polls keep coming.
//
// One panel at a time: a hello from another panel (a reopened panel, another window) takes
// over, and requests the old one never answered go to the new one marked `resent`, so the panel
// can avoid acting twice on them (it never auto-creates an issue from a resent draft).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

const POLL_MS = 20_000;
/** A panel that hasn't polled for this long is gone (closed, or its computer asleep). */
const PANEL_GONE_MS = POLL_MS + 10_000;
/** How long a tool call waits for a panel that isn't connected yet. */
const CONNECT_WAIT_MS = 8_000;
const MAX_BODY = 64 * 1024 * 1024;
const EXTENSION_ORIGIN = /^(chrome-extension|moz-extension|safari-web-extension):\/\/[\w.-]+$/;
/** Marks every answer, so the panel can tell this connector from another program on the port. */
const MARK = { speqify: "connector" } as const;

export class BridgeError extends Error {}

interface Pending {
  id: number;
  method: string;
  params: unknown;
  sent: boolean;
  resent: boolean;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

interface Reply {
  id: number;
  result?: unknown;
  error?: string;
}

export class Bridge {
  private http: Server | null = null;
  private listenError: string | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private panel: string | null = null;
  private waiting: ServerResponse | null = null;
  private waitTimer: NodeJS.Timeout | null = null;
  private lastPoll = 0;
  private connectWaiters: (() => void)[] = [];

  constructor(
    private opts: { pair: string; port: number; version: string; clientName: () => string | null },
  ) {}

  start(): Promise<void> {
    return new Promise((resolve) => {
      const http = createServer((req, res) => void this.handle(req, res));
      http.on("error", (e: NodeJS.ErrnoException) => {
        this.listenError =
          e.code === "EADDRINUSE"
            ? `Port ${this.opts.port} is already in use, probably by the Speqify connector of another agent session. Close that session, or choose another port in Speqify's Settings (Voice & AI → Help → Advanced) and add the new command to your agent.`
            : `The Speqify connector can't listen on 127.0.0.1:${this.opts.port}: ${e.message}`;
        console.error(`speqify-mcp: ${this.listenError}`);
        resolve();
      });
      http.listen(this.opts.port, "127.0.0.1", () => {
        console.error(
          `speqify-mcp: waiting for Speqify's side panel on 127.0.0.1:${this.opts.port}`,
        );
        resolve();
      });
      this.http = http;
    });
  }

  stop(): void {
    this.http?.close();
    for (const p of this.pending.values()) p.reject(new BridgeError("The connector stopped."));
  }

  /** The panel polls continuously, except while it works on requests (a slow upload). */
  private get panelConnected(): boolean {
    const busy = [...this.pending.values()].some((p) => p.sent);
    return busy || Date.now() - this.lastPoll < PANEL_GONE_MS;
  }

  /** Ask the panel to do something and wait for its answer. */
  async ask(method: string, params: unknown, timeoutMs = 30_000): Promise<unknown> {
    if (this.listenError) throw new BridgeError(this.listenError);
    if (!this.panelConnected) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, CONNECT_WAIT_MS);
        this.connectWaiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
      if (!this.panelConnected) {
        throw new BridgeError(
          "Speqify isn't connected. Ask the user to open Speqify's side panel (Alt+S) and keep it open, " +
            'with "Your AI agent" chosen in Settings → Voice & AI and the same pairing code as this connector.',
        );
      }
    }
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new BridgeError("Speqify didn't answer in time. Is its side panel still open?"));
      }, timeoutMs);
      this.pending.set(id, {
        id,
        method,
        params,
        sent: false,
        resent: false,
        resolve,
        reject,
        timer,
      });
      this.flush();
    });
  }

  /** Answer the waiting poll with the requests not sent yet. */
  private flush(): void {
    const res = this.waiting;
    if (!res) return;
    const requests = [...this.pending.values()].filter((p) => !p.sent);
    if (!requests.length) return;
    for (const p of requests) p.sent = true;
    this.reply(res, 200, {
      requests: requests.map(({ id, method, params, resent }) => ({ id, method, params, resent })),
      ...this.status(),
    });
  }

  private reply(res: ServerResponse, status: number, body: object): void {
    if (res === this.waiting) {
      this.waiting = null;
      if (this.waitTimer) clearTimeout(this.waitTimer);
      this.waitTimer = null;
    }
    if (res.writableEnded) return;
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify({ ...MARK, ...body }));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Only Speqify's own pages, with the pairing code: a web page can't send the header without
    // a CORS preflight this server never answers, and can't fake an extension origin.
    if (!EXTENSION_ORIGIN.test(req.headers.origin ?? ""))
      return this.reply(res, 403, { error: "forbidden" });
    if (req.method !== "POST" || !["/poll", "/hello", "/reply"].includes(req.url ?? ""))
      return this.reply(res, 404, { error: "not found" });
    if (String(req.headers["x-speqify-pair"] ?? "").toUpperCase() !== this.opts.pair)
      return this.reply(res, 401, { error: "pairing code doesn't match" });
    const panel = String(req.headers["x-speqify-panel"] ?? "");
    if (!panel) return this.reply(res, 400, { error: "missing panel id" });

    if (req.url === "/hello") {
      if (panel !== this.panel) {
        // A new panel takes over: the old one's poll ends, and what it never answered goes to
        // the new one.
        if (this.waiting)
          this.reply(this.waiting, 409, { error: "another Speqify panel took over" });
        this.panel = panel;
        for (const p of this.pending.values())
          if (p.sent) {
            p.sent = false;
            p.resent = true;
          }
      } else {
        // The same panel lost its link: the poll that carried these may never have reached it.
        // It skips any it is already answering.
        for (const p of this.pending.values()) p.sent = false;
      }
      this.markPoll();
      return this.reply(res, 200, this.status());
    }

    let body: { replies?: Reply[] };
    try {
      body = JSON.parse((await readBody(req)) || "{}");
    } catch (e) {
      return this.reply(res, 400, { error: e instanceof Error ? e.message : "bad request" });
    }
    // A reply counts from any paired panel: one that was taken over may still finish its work.
    // Replies to requests already answered (or given up on) are ignored.
    for (const r of body.replies ?? []) {
      const p = this.pending.get(r.id);
      if (!p) continue;
      this.pending.delete(r.id);
      clearTimeout(p.timer);
      if (r.error) p.reject(new BridgeError(r.error));
      else p.resolve(r.result);
    }
    if (req.url === "/reply") return this.reply(res, 200, this.status());
    if (panel !== this.panel)
      return this.reply(res, 409, { error: "another Speqify panel is connected" });
    this.markPoll();

    if (this.waiting) this.reply(this.waiting, 200, { requests: [], ...this.status() });
    this.waiting = res;
    res.on("close", () => {
      if (this.waiting === res) this.waiting = null;
    });
    this.waitTimer = setTimeout(
      () => this.reply(res, 200, { requests: [], ...this.status() }),
      POLL_MS,
    );
    this.flush();
  }

  private markPoll(): void {
    this.lastPoll = Date.now();
    for (const w of this.connectWaiters.splice(0)) w();
  }

  private status() {
    return { connector: this.opts.version, client: this.opts.clientName() };
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("request too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
    req.on("error", reject);
  });
}
