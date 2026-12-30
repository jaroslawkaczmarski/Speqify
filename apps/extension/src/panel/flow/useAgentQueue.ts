import { useEffect, useState } from "react";
import { attachesRecording, submitTicket, type TrackerConfig } from "@speqify/core";
import { aiReason } from "@/ai";
import { useAgentMode, type AgentMode } from "@/agent/useAgent";
import { freshTracker } from "@/lib/github-app";
import { deleteDraft, saveDraft, updateDraft, type DraftRecord } from "@/panel/drafts-db";
import type { PanelView } from "@/panel/Shell";
import { useSettings } from "@/store";
import { filedItem, stubDraft } from "./run";
import type { CaptureFlow } from "./useCaptureFlow";

/** Create the issue for a queued capture as Review would with its defaults ("Create issues
 *  without asking me"). */
async function fileQueued(
  tracker: TrackerConfig | null,
  rec: DraftRecord,
): Promise<{ url: string; key: string }> {
  if (!tracker) throw new Error("No tracker is connected");
  const video = attachesRecording(tracker) ? rec.video : null;
  const res = await submitTicket(await freshTracker(tracker), {
    ticket: rec.ticket,
    context: rec.context,
    video,
    // If the panel closes during the upload, the next one mustn't create the issue again.
    onCreated: (issue) =>
      void updateDraft(rec.id, (d) => ({
        ...d,
        filed: { key: issue.key ?? issue.id, url: issue.url },
      })),
  });
  await saveDraft(filedItem(rec, res, Boolean(video)));
  return { url: res.url, key: res.key ?? res.id };
}

/** The link to the user's AI agent (nothing happens unless agent mode is on). */
export function useAgentLink(drafts: DraftRecord[], refresh: () => void): AgentMode {
  const enabled = useSettings((s) => s.hydrated && s.ai.draftWriter === "agent");
  return useAgentMode({
    enabled,
    drafts,
    refresh,
    create: (rec) => fileQueued(useSettings.getState().tracker, rec),
  });
}

/** What the user can do with the captures in the agent's queue. */
export function useAgentQueue({
  drafts,
  refresh,
  agent,
  flow,
  goTo,
  openSettings,
}: {
  drafts: DraftRecord[];
  refresh: () => void;
  agent: AgentMode;
  flow: CaptureFlow;
  goTo: (view: PanelView) => void;
  openSettings: (section: string) => void;
}) {
  const ai = useSettings((s) => s.ai);
  const tracker = useSettings((s) => s.tracker);
  /** "Write it myself" waits for this capture's transcription to finish. */
  const [waitingFor, setWaitingFor] = useState<string | null>(null);

  const change = (id: string, fn: (d: DraftRecord) => DraftRecord | null) =>
    updateDraft(id, fn).then(
      (saved) => {
        refresh();
        return saved;
      },
      (e: unknown) => {
        flow.setError(e instanceof Error ? e.message : String(e));
        return null;
      },
    );

  /** Open an item the agent wrote (or whose creation failed) in Review. */
  const review = (rec: DraftRecord) => {
    flow.resume(rec);
    if (rec.queue?.failure === "create" && rec.queue.reason) flow.setError(rec.queue.reason);
  };

  /** "Write it myself": out of the queue, into Review with the transcript as the description. A
   *  note still being transcribed is waited for first. `note` is what the user typed on the
   *  end-of-capture screen for a capture without a voice note. */
  const writeMyself = async (id: string, note?: string) => {
    let taken: DraftRecord | null;
    let problem: string | undefined;
    try {
      taken = await updateDraft(id, (d) => {
        const rec = note !== undefined && d.queue?.held ? { ...d, transcript: note.trim() } : d;
        if (rec.queue?.state === "transcribing")
          return { ...rec, queue: { ...rec.queue, held: true } };
        const ticket = stubDraft(rec.context, rec.transcript);
        const title = rec.title || ticket.title;
        // A note that isn't text yet can still become text later, unless the user writes now.
        const failed = rec.queue?.failure === "transcribe";
        const undrafted = failed || rec.queue?.state === "needsVoice" || undefined;
        problem = failed ? rec.queue?.reason : undefined;
        return { ...rec, title, ticket, queue: undefined, undrafted };
      });
    } catch (e) {
      // It is still in the agent's queue, so it isn't the user's to write yet. The
      // end-of-capture screen stays, with the note typed there.
      if (flow.state === "transcribing") flow.reset();
      flow.setError(
        `Speqify couldn’t take this capture out of the agent’s queue: ${e instanceof Error ? e.message : String(e)}`,
      );
      return goTo("home");
    }
    refresh();
    if (!taken) return flow.reset(); // deleted meanwhile
    if (!taken.queue) {
      flow.resume(taken, true);
      if (problem) flow.setError(problem);
      return;
    }
    flow.waitForNote();
    setWaitingFor(id);
  };
  useEffect(() => {
    if (!waitingFor || drafts.some((d) => d.id === waitingFor && d.queue?.state === "transcribing"))
      return;
    setWaitingFor(null);
    void writeMyself(waitingFor);
  }, [waitingFor, drafts]);

  const ready = drafts
    .filter((d) => d.queue?.state === "ready")
    .sort((a, b) => a.createdAt - b.createdAt);
  const attention = drafts.filter(
    (d) => d.queue?.state === "failed" || d.queue?.state === "needsVoice",
  ).length;

  /** What keeps the agent from working, if anything, and where to fix it. */
  const notice = (() => {
    const voice = aiReason(ai);
    if (voice) return { text: voice, link: "Open Voice & AI settings →", section: "voice" };
    if (agent.link.kind === "wrongCode")
      return {
        text: "Your agent’s Speqify connector uses a different pairing code, so it can’t read your captures.",
        link: "Fix it in Settings →",
        section: "voice:agent",
      };
    if (agent.link.kind === "foreign")
      return {
        text: `Another program is using port ${ai.agent.port}, so Speqify can’t reach your agent.`,
        link: "Change the port in Settings →",
        section: "voice:agent",
      };
    if (!tracker)
      return {
        text: "No tracker is connected. Your agent can write the drafts, but Speqify can’t create the issues.",
        link: "Connect a tracker →",
        section: "integrations",
      };
    return null;
  })();

  return {
    ready,
    /** Captures the agent hasn't started on. */
    waitingCount: drafts.filter((d) => d.queue?.state === "waiting" && !d.queue.held).length,
    /** Captures that don't have an issue yet. */
    unwrittenCount: drafts.filter((d) =>
      ["transcribing", "needsVoice", "waiting", "writing"].includes(d.queue?.state ?? ""),
    ).length,
    badge: ready.length + attention,
    label: [
      "Agent queue",
      ready.length ? `${ready.length} ready to review` : "",
      attention ? `${attention} ${attention === 1 ? "needs" : "need"} attention` : "",
    ]
      .filter(Boolean)
      .join(", "),
    notice: notice && { ...notice, onOpen: () => openSettings(notice.section) },

    review,
    writeMyself,
    waiting: waitingFor !== null,
    /** Cancel "Write it myself" while it waits: back in the queue for the agent. */
    stopWaiting: () => {
      if (waitingFor)
        void change(waitingFor, (d) =>
          d.queue ? { ...d, queue: { ...d.queue, held: false } } : null,
        );
      setWaitingFor(null);
      flow.reset();
    },
    /** Hand the open item back to the agent. */
    askAgain: () => {
      const run = flow.reset();
      goTo("queue");
      void run
        ?.update({
          title: "",
          ticket: stubDraft(run.record.context, run.record.transcript),
          queue: { state: "waiting" },
        })
        .then(refresh);
    },
    sendAgain: (rec: DraftRecord) =>
      void change(rec.id, (d) =>
        d.queue?.state === "failed"
          ? {
              ...d,
              queue: { state: d.queue.failure === "transcribe" ? "transcribing" : "waiting" },
            }
          : null,
      ),
    /** Leaving the end-of-capture screen: offer a capture without a voice note to the agent,
     *  with the note the user typed. Captures with a voice note were never held. */
    release: (id: string, note: string) =>
      void change(id, (d) =>
        d.queue?.held
          ? { ...d, transcript: note.trim(), queue: { ...d.queue, held: false } }
          : null,
      ),
    /** Clear the created issues, but not one whose recording couldn't be attached: it holds the
     *  only copy. */
    clearCreated: () =>
      void Promise.all(
        drafts
          .filter((d) => d.queue?.state === "created" && !(d.queue.reason && d.video))
          .map((d) => deleteDraft(d.id)),
      ).then(() => {
        refresh();
        agent.say("Created issues cleared from the list.");
      }),
    /** A created issue whose recording couldn't be attached: hand the user the file. */
    saveRecording: (d: DraftRecord) => {
      if (!d.video) return;
      const url = URL.createObjectURL(d.video);
      const a = document.createElement("a");
      a.href = url;
      a.download = `speqify-${(d.queue?.issueKey ?? d.id).replace(/[^\w-]+/g, "")}.webm`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
  };
}
