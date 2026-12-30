// The side panel's side of agent mode: keeps the link to the connector while the panel is open,
// answers the agent, transcribes queued captures in the background, and says what happened.
import { useEffect, useRef, useState } from "react";
import type { TrackerConfig } from "@speqify/core";
import { notUnderstood, transcribeAudio, transcribeReady } from "@/ai";
import { trackerLabels } from "@/lib/tracker-labels";
import { listDrafts, updateDraft, type DraftRecord } from "@/panel/drafts-db";
import { trackerDisplay, useSettings } from "@/store";
import { linkAgent, type AgentLinkState } from "./channel";
import { clientDisplayName } from "./constants";
import { agentHost } from "./host";
import { clearLink, publishLink, PUBLISH_EVERY_MS } from "./link-state";

export interface AgentMode {
  link: AgentLinkState;
  /** The connected agent's name ("Claude Code"), when it said. */
  agentName: string | null;
  /** The latest thing to announce to screen readers (spec 7). */
  announcement: string;
  say: (text: string) => void;
}

export function useAgentMode(opts: {
  enabled: boolean;
  drafts: DraftRecord[];
  refresh: () => void;
  /** Create the issue for a queued capture; resolves to its link and key. */
  create: (rec: DraftRecord) => Promise<{ url: string; key: string }>;
}): AgentMode {
  const ai = useSettings((s) => s.ai);
  const tracker = useSettings((s) => s.tracker);
  const templates = useSettings((s) => s.templates);
  const setAi = useSettings((s) => s.setAi);
  const [link, setLink] = useState<AgentLinkState>({ kind: "off" });
  const [announcement, setAnnouncement] = useState("");
  const agentName = link.kind === "connected" ? clientDisplayName(link.client) : null;

  // The handler runs long after this render: read everything through a ref.
  const latest = useRef({ ai, tracker, templates, agentName, opts });
  latest.current = { ai, tracker, templates, agentName, opts };

  const say = (text: string) => setAnnouncement(text);
  // Several drafts arriving together are announced once.
  const readyBatch = useRef<{ n: number; title: string; timer?: ReturnType<typeof setTimeout> }>({
    n: 0,
    title: "",
  });

  // This panel holds the link (another window's panel may be the one doing the work otherwise).
  const owner = link.kind !== "off" && link.kind !== "elsewhere";

  // Once per panel session, once this panel holds the link: whatever an earlier panel left half
  // done goes back to where it can continue (spec 5.7).
  const recovered = useRef(false);
  useEffect(() => {
    if (!opts.enabled || !owner || recovered.current) return;
    recovered.current = true;
    void (async () => {
      for (const { id } of await listDrafts())
        await patchQueued(id, (d) => {
          const q = d.queue!;
          // The panel closed after the tracker had the issue, before everything was uploaded.
          if (d.filed && q.state !== "created")
            return {
              ...d,
              filed: undefined,
              queue: {
                state: "created",
                agent: q.agent,
                issueKey: d.filed.key,
                issueUrl: d.filed.url,
                reason: "The panel closed before everything was attached to the issue.",
              },
            };
          if (q.state === "writing") return { ...d, queue: { ...q, state: "waiting" } };
          if (q.state === "creating") return { ...d, queue: { ...q, state: "ready" } };
          return q.held ? { ...d, queue: { ...q, held: false } } : null;
        });
      latest.current.opts.refresh();
    })();
  }, [opts.enabled, owner]);

  // The link itself: restarted when the code or port changes.
  const { pairingCode, port } = ai.agent;
  useEffect(() => {
    if (!opts.enabled || !pairingCode) {
      setLink({ kind: "off" });
      return;
    }
    const host = agentHost({
      tracker: () => latest.current.tracker,
      trackerName: () => {
        const d = trackerDisplay(latest.current.tracker);
        return d ? `${d.name} · ${d.sub}` : null;
      },
      labels: async () => {
        const { tracker: t, ai: a } = latest.current;
        return t && a.autoLabels ? trackerLabels(t as TrackerConfig) : undefined;
      },
      templates: () => latest.current.templates,
      translateTo: () => latest.current.ai.translateTo,
      autoCreate: () => latest.current.ai.agent.autoCreate,
      autoLabels: () => latest.current.ai.autoLabels,
      agentName: () => latest.current.agentName,
      create: (rec) => latest.current.opts.create(rec),
      changed: (event) => {
        latest.current.opts.refresh();
        if (!event) return;
        if (event.kind === "ready") {
          const b = readyBatch.current;
          b.n += 1;
          b.title = event.title;
          clearTimeout(b.timer);
          b.timer = setTimeout(() => {
            say(b.n > 1 ? `${b.n} drafts ready to review.` : `Draft ready to review: ${b.title}.`);
            b.n = 0;
          }, 2000);
        } else if (event.kind === "created") say(`Issue created: ${event.detail}, ${event.title}.`);
        else say(`Couldn’t finish “${event.title}”: ${event.detail}`);
      },
    });
    let wasConnected = false;
    const stop = linkAgent({ pair: pairingCode, port }, host, (s) => {
      setLink(s);
      if (s.kind === "connected") {
        if (!wasConnected) say(`Connected to ${clientDisplayName(s.client) ?? "your agent"}.`);
        wasConnected = true;
        const a = latest.current.ai;
        if (!a.agent.paired) setAi({ agent: { ...a.agent, paired: true } });
      } else if (s.kind !== "off") {
        if (wasConnected) {
          say("Agent disconnected. Captures will wait.");
          void releaseWriting().then(() => latest.current.opts.refresh());
        }
        if (s.kind === "wrongCode") say("Your agent’s connector uses a different pairing code.");
        wasConnected = false;
      }
    });
    return () => {
      stop();
      void clearLink();
    };
  }, [opts.enabled, pairingCode, port]);

  // Tell Settings how the link is doing, while the panel is open.
  const waiting = opts.drafts.filter((d) => d.queue?.state === "waiting" && !d.queue.held).length;
  useEffect(() => {
    if (!opts.enabled) return;
    void publishLink(link, waiting);
    const id = setInterval(() => void publishLink(link, waiting), PUBLISH_EVERY_MS);
    const gone = () => void clearLink();
    window.addEventListener("pagehide", gone);
    return () => {
      clearInterval(id);
      window.removeEventListener("pagehide", gone);
    };
  }, [opts.enabled, link, waiting]);

  // Transcribe queued captures one at a time, oldest first, while the panel is open. Every write
  // checks the capture's state, so a second window's panel can't undo or repeat the work.
  const busy = useRef(false);
  const voiceReady = transcribeReady(ai);
  useEffect(() => {
    if (!opts.enabled || busy.current) return;
    const next = [...opts.drafts]
      .sort((a, b) => a.createdAt - b.createdAt)
      .find(
        (d) => d.queue?.state === "transcribing" || (d.queue?.state === "needsVoice" && voiceReady),
      );
    if (!next) return;
    busy.current = true;
    // `drafts` may be a render behind: every write checks the capture's current state.
    const transcribing = (d: DraftRecord) => d.queue?.state === "transcribing";
    void (async () => {
      try {
        const started = await patchQueued(next.id, (d) =>
          transcribing(d) || d.queue?.state === "needsVoice"
            ? { ...d, queue: { ...d.queue!, state: voiceReady ? "transcribing" : "needsVoice" } }
            : null,
        );
        if (!started || !voiceReady) return;
        const note = await transcribeAudio(latest.current.ai, started.audio ?? started.video);
        const problem = notUnderstood(note);
        if (problem) throw new Error(`${problem} and try again.`);
        await patchQueued(next.id, (d) =>
          transcribing(d)
            ? {
                ...d,
                // A note typed while it was transcribing goes first.
                transcript: [d.transcript.trim(), note.text.trim()].filter(Boolean).join("\n\n"),
                noteLang: note.lang,
                audio: null,
                queue: { ...d.queue!, state: "waiting" },
              }
            : null,
        );
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        await patchQueued(next.id, (d) =>
          transcribing(d)
            ? { ...d, queue: { ...d.queue!, state: "failed", failure: "transcribe", reason } }
            : null,
        );
      } finally {
        busy.current = false;
        latest.current.opts.refresh();
      }
    })();
  }, [opts.enabled, opts.drafts, voiceReady]);

  return { link, agentName, announcement, say };
}

/** Change a capture that is still in the queue (see `updateDraft`). */
const patchQueued = (id: string, fn: (d: DraftRecord) => DraftRecord | null) =>
  updateDraft(id, (d) => (d.queue ? fn(d) : null));

/** The agent went away: what it was writing waits for the next one. */
async function releaseWriting(): Promise<void> {
  for (const { id } of await listDrafts())
    await patchQueued(id, (d) =>
      d.queue?.state === "writing" ? { ...d, queue: { ...d.queue, state: "waiting" } } : null,
    );
}
