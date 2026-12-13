// What the side panel does for the agent: list the queued captures, hand one over, and take the
// draft the agent wrote. Issues are created here, with Speqify's own tracker connection, so the
// agent never sees a tracker token and the screenshot and recording are attached as usual.
import {
  attachesRecording,
  attachesScreenshot,
  pickLabels,
  TicketSchema,
  type TicketType,
  type TrackerConfig,
} from "@speqify/core";
import { listDrafts, saveDraft, type DraftRecord, type QueueItem } from "@/panel/drafts-db";
import { agentReport } from "./report";
import type { AgentRequest } from "./channel";

export interface HostDeps {
  tracker: () => TrackerConfig | null;
  /** "GitHub Issues · acme/web" */
  trackerName: () => string | null;
  /** The tracker's labels, or undefined when auto-labels are off or they can't be read. */
  labels: () => Promise<readonly string[] | undefined>;
  /** "Auto-suggest labels & type": off means the issue gets no labels from the agent. */
  autoLabels: () => boolean;
  templates: () => Partial<Record<TicketType, string>>;
  translateTo: () => string | undefined;
  autoCreate: () => boolean;
  /** The connected agent's display name. */
  agentName: () => string | null;
  /** Create the issue for a queued capture with the user's tracker (the panel's own path,
   *  with the same include defaults as Review). */
  create: (rec: DraftRecord) => Promise<{ url: string; key: string }>;
  /** The queue changed: refresh what the panel shows. */
  changed: (event?: {
    kind: "ready" | "created" | "failed";
    title: string;
    detail?: string;
  }) => void;
}

const SubmitSchema = TicketSchema.pick({ type: true, title: true, description: true }).extend({
  id: TicketSchema.shape.title,
  labels: TicketSchema.shape.labels,
});

/** How long submit waits for the issue to be created before answering: some agents give up on
 *  a tool after 60 s (Codex), and uploading a long recording takes longer. */
const CREATE_WAIT_MS = 40_000;

/** Captures the agent can work on: in the queue, transcribed, and not held on the panel while
 *  the user types a note. */
const available = (d: DraftRecord) => d.queue && !d.queue.held;

export function agentHost(deps: HostDeps) {
  /** Issues are created one at a time: GitHub attachments are commits to one branch, and two
   *  at once would collide. Reading and listing stay concurrent. */
  let creations: Promise<unknown> = Promise.resolve();
  /** Captures whose submit is being handled: a second submit for one waits its turn. */
  const submitting = new Set<string>();
  const all = async () => (await listDrafts()).filter(available);
  const find = async (id: unknown): Promise<DraftRecord | undefined> =>
    (await listDrafts()).find((d) => d.id === id);

  const setQueue = async (rec: DraftRecord, queue: QueueItem, patch: Partial<DraftRecord> = {}) => {
    const next = { ...rec, ...patch, queue };
    await saveDraft(next);
    return next;
  };
  /** Change a capture only if it is still in the queue: reading a report or the tracker's labels
   *  takes seconds, in which the user may delete it or take it out to write it themselves. */
  const updateQueued = async (id: string, fn: (d: DraftRecord) => DraftRecord | null) => {
    const fresh = await find(id);
    const next = fresh?.queue ? fn(fresh) : null;
    if (next) await saveDraft(next);
    return next;
  };

  const list = async () => {
    const items = (await all()).sort((a, b) => a.createdAt - b.createdAt);
    if (!items.length)
      return {
        text: "No captures are queued in Speqify. The user records them in Speqify's side panel first.",
      };
    const lines = items.map((d) => {
      const q = d.queue!;
      const status = STATUS[q.state];
      const issue = q.issueUrl ? ` ${q.issueUrl}` : "";
      const host = hostOf(d.context?.page.url);
      return `- ${d.id} · ${status}${issue} · ${new Date(d.createdAt).toISOString()}${host ? ` · ${host}` : ""}`;
    });
    // An item an earlier, interrupted run started on still needs an issue.
    const waiting = items.filter((d) => ["waiting", "writing"].includes(d.queue!.state)).length;
    return {
      text: [
        `${items.length} capture${items.length === 1 ? "" : "s"} in Speqify, oldest first; ${waiting} waiting for an issue.`,
        'Write an issue for each "waiting" one (get_bug, then submit_issue). Others need nothing from you.',
        ...lines,
      ].join("\n"),
    };
  };

  const get = async (params: unknown) => {
    const rec = await find((params as { id?: unknown })?.id);
    if (!rec || !available(rec))
      throw new Error(
        "There is no such capture in Speqify's queue. Call list_bugs for the current ones.",
      );
    const state = rec.queue!.state;
    if (state === "transcribing" || state === "needsVoice")
      throw new Error(
        "Speqify hasn't transcribed this capture's voice note yet. Skip it for now and come back to it later.",
      );
    // A failed transcription or a tracker error is the user's to sort out in Speqify.
    if (state === "failed")
      throw new Error("This capture needs the user's attention in Speqify first. Skip it.");
    const tracker = deps.tracker();
    const report = await agentReport(rec, {
      tracker: deps.trackerName(),
      labels: tracker ? await deps.labels().catch(() => undefined) : undefined,
      templates: deps.templates(),
      translateTo: deps.translateTo(),
      autoCreate: deps.autoCreate() && Boolean(tracker),
      attaches: {
        screenshot: tracker ? attachesScreenshot(tracker) : false,
        recording: tracker ? attachesRecording(tracker) : false,
      },
    });
    if (state === "waiting") {
      const moved = await updateQueued(rec.id, (d) =>
        d.queue?.state === "waiting" && !d.queue.held
          ? { ...d, queue: { state: "writing", agent: deps.agentName() ?? undefined } }
          : null,
      );
      if (moved) deps.changed();
    }
    return report;
  };

  const submit = async (req: AgentRequest) => {
    const id = (req.params as { id?: unknown } | null)?.id;
    if (typeof id === "string" && submitting.has(id))
      return {
        text: "Speqify is already handling an issue for this capture. Nothing more to do for it.",
      };
    if (typeof id === "string") submitting.add(id);
    try {
      return await submitOnce(req);
    } finally {
      if (typeof id === "string") submitting.delete(id);
    }
  };

  const submitOnce = async (req: AgentRequest) => {
    const parsed = SubmitSchema.safeParse(req.params);
    if (!parsed.success) {
      throw new Error(
        `The issue isn't complete: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
      );
    }
    const { id, ...fields } = parsed.data;
    // Read the labels first, so the capture is read (and written) right after.
    const tracker = deps.tracker();
    const known = tracker ? await deps.labels().catch(() => undefined) : undefined;
    const rec = await find(id);
    // The user deleted it, or took it out of the queue to write it themselves.
    if (!rec || !rec.queue || rec.queue.held)
      return {
        text: "The user took this capture out of the queue, so Speqify didn't keep your issue. Nothing more to do for it.",
      };
    const state = rec.queue.state;
    if (state === "ready")
      return {
        text: `Speqify already has an issue for this capture, waiting for the user's review: "${rec.title}".`,
      };
    if (state === "creating" || state === "created")
      return {
        text: `This capture is already filed${rec.queue.issueUrl ? ` as ${rec.queue.issueUrl}` : ""}.`,
      };
    if (state === "failed" || state === "transcribing" || state === "needsVoice")
      return {
        text: "This capture needs the user's attention in Speqify first, so Speqify didn't keep your issue.",
      };
    const ticket = {
      ...rec.ticket,
      ...fields,
      labels: !deps.autoLabels() ? [] : known ? pickLabels(fields.labels, known) : fields.labels,
    };
    const agent = deps.agentName() ?? rec.queue.agent;
    const drafted = { ...rec, title: ticket.title, ticket };

    // A draft sent again after the panel reloaded may already have been filed by the panel that
    // went away: keep it for review rather than risk a second issue.
    if (!deps.autoCreate() || !tracker || req.resent) {
      await setQueue(drafted, { state: "ready", agent });
      deps.changed({ kind: "ready", title: ticket.title });
      return {
        text: tracker
          ? `Saved in Speqify for the user to review and create: "${ticket.title}".`
          : `Saved in Speqify: "${ticket.title}". No tracker is connected there yet, so the user creates the issue after connecting one.`,
      };
    }

    // Marked "creating" before it waits its turn, so nothing files it a second time meanwhile.
    const marked = await setQueue(drafted, { state: "creating", agent });
    deps.changed();
    const creating = creations.then(() => createNow(drafted, marked, agent));
    creations = creating.catch(() => {});
    const answer = await Promise.race([
      creating,
      new Promise<null>((r) => setTimeout(() => r(null), CREATE_WAIT_MS)),
    ]);
    return {
      text:
        answer ??
        `Speqify is still creating "${ticket.title}" (uploading the recording). Call list_bugs later for its link.`,
    };
  };

  /** Create the issue for a capture already marked "creating". */
  const createNow = async (
    rec: DraftRecord,
    creating: DraftRecord,
    agent: string | undefined,
  ): Promise<string> => {
    try {
      const { url, key } = await deps.create(creating);
      deps.changed({ kind: "created", title: rec.title, detail: key });
      return `Created ${url} ("${rec.title}").`;
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      await setQueue(rec, { state: "failed", failure: "create", reason, agent });
      deps.changed({ kind: "failed", title: rec.title, detail: reason });
      return `Speqify couldn't create "${rec.title}": ${reason}. It's kept in Speqify for the user to fix and create.`;
    }
  };

  return async (req: AgentRequest): Promise<unknown> => {
    switch (req.method) {
      case "list":
        return list();
      case "get":
        return get(req.params);
      case "submit":
        return submit(req);
      default:
        throw new Error(
          `Speqify doesn't know "${req.method}". Update the Speqify extension and the connector.`,
        );
    }
  };
}

const STATUS: Record<QueueItem["state"], string> = {
  transcribing: "not ready (transcribing)",
  needsVoice: "not ready (can't transcribe yet)",
  waiting: "waiting",
  writing: "waiting (an earlier run started on it; write it unless you're doing so now)",
  ready: "issue written, waiting for the user's review",
  creating: "being created",
  created: "created",
  failed: "needs the user's attention in Speqify (skip it)",
};

function hostOf(url?: string): string {
  try {
    return url ? new URL(url).host : "";
  } catch {
    return "";
  }
}
