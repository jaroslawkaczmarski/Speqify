import { useEffect, useRef, useState } from "react";
import { browser } from "#imports";
import { attachesRecording, attachesScreenshot } from "@speqify/core";
import { trackerDisplay, useSettings } from "@/store";
import { aiReady, aiReason } from "@/ai";
import { probeNano } from "@/ai/chrome-ai";
import type { PanelRequest } from "@/messaging";
import { deleteDraft, rescueRecordings } from "@/panel/drafts-db";
import { Shell, type PanelView } from "@/panel/Shell";
import { Onboarding } from "@/panel/Onboarding";
import { Notice, SourcePicker } from "@/panel/SourcePicker";
import { Recording } from "@/panel/Recording";
import { Review } from "@/panel/Review";
import { Drafts } from "@/panel/Drafts";
import { ArmedConfirm } from "@/panel/ArmedConfirm";
import { AgentQueue, ConnectionLine, Queued } from "@/panel/AgentScreens";
import { Sending, Success, Transcribing, VoiceNote } from "@/panel/FlowStates";
import { hostOf } from "@/panel/flow/run";
import { useAgentLink, useAgentQueue } from "@/panel/flow/useAgentQueue";
import { useCaptureFlow } from "@/panel/flow/useCaptureFlow";
import { useDrafts } from "@/panel/flow/useDrafts";

// The panel's screens. What they do is in panel/flow: the capture itself (useCaptureFlow) and
// the agent's queue (useAgentQueue).

export function App() {
  const hydrated = useSettings((s) => s.hydrated);
  const onboarded = useSettings((s) => s.onboarded);
  const setOnboarded = useSettings((s) => s.setOnboarded);
  const tracker = useSettings((s) => s.tracker);
  const ai = useSettings((s) => s.ai);
  const capture = useSettings((s) => s.capture);

  const [view, setView] = useState<PanelView>("home");
  const { drafts, refresh } = useDrafts();
  const agent = useAgentLink(drafts, refresh);
  const flow = useCaptureFlow({ refresh, goTo: setView, say: agent.say });
  const queue = useAgentQueue({ drafts, refresh, agent, flow, goTo: setView, openSettings });
  const { state, draft, error } = flow;

  const dest = trackerDisplay(tracker);
  const inFlow = state !== "idle";
  const agentMode = ai.draftWriter === "agent";
  /** The open capture is one from the agent's queue. */
  const queueItem = agentMode && flow.record?.queue ? flow.record : null;

  // A recording cut short by the panel closing becomes a draft with what there is of it.
  useEffect(() => {
    rescueRecordings().then(
      ({ rescued, problem }) => {
        if (problem)
          flow.setError(
            `Speqify was closed while it was recording, and couldn’t put that recording in your drafts (${problem}). If storage is full, delete drafts you don’t need and open Speqify again.`,
          );
        if (!rescued) return;
        refresh();
        flow.setNotice(
          "Speqify was closed while it was recording. What it had recorded is in your drafts.",
        );
      },
      (e: unknown) => console.warn("[speqify] Couldn't check for interrupted recordings", e),
    );
  }, []);

  // Probe Chrome's built-in Gemini Nano so drafting can prefer it when present.
  // Re-render once it resolves so the "AI not ready" banner reflects Nano readiness
  // (nanoUsable() is a cached, non-reactive flag otherwise).
  const [, bumpNano] = useState(0);
  useEffect(() => void probeNano().then(() => bumpNano((n) => n + 1)), []);

  // Each screen replaces the one whose button was just pressed, which drops keyboard focus to
  // the page: move it to the new screen's heading, so keyboard and screen-reader users land on
  // it. The first screen keeps the browser's own focus.
  const shownScreen = useRef<string | null>(null);
  useEffect(() => {
    const screen = `${view}:${state}`;
    if (shownScreen.current !== null && shownScreen.current !== screen) {
      const heading = document.querySelector<HTMLElement>("main h1");
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
    }
    shownScreen.current = screen;
  }, [view, state]);

  const connectionLine = (
    <ConnectionLine
      link={agent.link}
      agentName={agent.agentName}
      waiting={queue.waitingCount}
      onOpen={() => openSettings("voice:agent")}
    />
  );

  const onDeleteDraft = (id: string) => {
    void deleteDraft(id).then(refresh, (e: unknown) => flow.setError(String(e)));
  };

  /** Leave the open capture where it is: Escape, or Cancel while it's being transcribed. */
  const leave = queue.waiting ? queue.stopWaiting : flow.leave;

  // Panel-wide shortcuts: Esc leaves the capture, mod+Enter creates the issue on Review.
  // The actions live in a ref (refreshed every render) so the single listener never
  // captures a stale draft/closure.
  const shortcutsRef = useRef<{ esc: (() => void) | null; submit: (() => void) | null }>({
    esc: null,
    submit: null,
  });
  shortcutsRef.current = {
    esc: {
      idle: null,
      sending: null,
      queued: null,
      armed: flow.discard,
      recording: flow.discard,
      voicenote: flow.discard,
      transcribing: leave,
      review: leave,
      success: flow.reset,
    }[state],
    submit: state === "review" && dest && draft.title.trim() ? flow.send : null,
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // While a modal dialog (a preview) is open, Escape closes it, not the capture behind it.
        if (!e.defaultPrevented && !document.querySelector("dialog:modal"))
          shortcutsRef.current.esc?.();
      } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && shortcutsRef.current.submit) {
        e.preventDefault();
        shortcutsRef.current.submit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The Stop shortcut, pressed while the page (or another window) has the keyboard.
  const stopRef = useRef(flow.stopRecording);
  stopRef.current = flow.stopRecording;
  useEffect(() => {
    const onMessage = (msg: unknown) => {
      if ((msg as PanelRequest | null)?.type === "SPEQIFY_STOP") stopRef.current();
    };
    browser.runtime.onMessage.addListener(onMessage);
    return () => browser.runtime.onMessage.removeListener(onMessage);
  }, []);

  if (!hydrated) {
    return (
      <div className="sp" style={{ padding: 19, fontSize: 16, color: "var(--sp-text-3)" }}>
        Loading…
      </div>
    );
  }

  if (!onboarded) {
    return <Onboarding onFinish={() => setOnboarded(true)} onOpenSettings={openSettings} />;
  }

  const time = `${Math.floor(flow.elapsed / 60)}:${String(flow.elapsed % 60).padStart(2, "0")}`;

  const savedDrafts = drafts.filter((d) => d.queue?.state !== "created");
  const nextReady = queue.ready.filter((d) => d.id !== queueItem?.id);

  return (
    <Shell status={agent.announcement}>
      {!inFlow && view === "home" && (
        <SourcePicker
          onStart={() => void flow.start()}
          onCancel={() => window.close()}
          onDrafts={() => setView(agentMode ? "queue" : "drafts")}
          onSettings={openSettings}
          draftsCount={savedDrafts.length}
          error={error}
          notice={flow.notice}
          aiNotReady={aiReady(ai) ? null : aiReason(ai)}
          agent={
            agentMode
              ? {
                  badge: queue.badge,
                  label: queue.label,
                  connection: connectionLine,
                  notice: queue.notice,
                }
              : undefined
          }
        />
      )}
      {!inFlow && view === "queue" && (
        <AgentQueue
          items={drafts}
          link={agent.link}
          agentName={agent.agentName}
          connection={connectionLine}
          notice={
            queue.notice && (
              <Notice
                text={queue.notice.text}
                link={queue.notice.link}
                onClick={queue.notice.onOpen}
              />
            )
          }
          onReview={queue.review}
          onOpenIssue={(url) => void browser.tabs.create({ url })}
          onDelete={(d) => onDeleteDraft(d.id)}
          onSendAgain={queue.sendAgain}
          onWriteMyself={(d) => void queue.writeMyself(d.id)}
          onResume={flow.resume}
          onClearCreated={queue.clearCreated}
          onSaveRecording={queue.saveRecording}
          onOpenVoiceSettings={() => openSettings("voice")}
          onSettings={() => openSettings()}
          onCapture={() => setView("home")}
          onBack={() => setView("home")}
        />
      )}
      {!inFlow && view === "drafts" && (
        <Drafts
          drafts={savedDrafts}
          onResume={flow.resume}
          onDelete={onDeleteDraft}
          onBack={() => setView("home")}
        />
      )}

      {state === "armed" && (
        <ArmedConfirm
          crop={flow.crop}
          source={capture.source}
          onStart={flow.startArmed}
          onReselect={flow.pickAgain}
          onCancel={flow.discard}
        />
      )}

      {inFlow && state !== "armed" && (
        <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
          {state === "recording" && (
            <Recording
              time={time}
              analyser={flow.analyser}
              displayStream={flow.displayStream}
              micAvailable={flow.micAvailable}
              cursor={capture.cursor}
              repro={capture.repro}
              onStop={flow.stopRecording}
              onCancel={flow.discard}
              onMicChange={flow.setMic}
            />
          )}
          {state === "voicenote" && (
            <VoiceNote
              time={time}
              analyser={flow.analyser}
              onStop={flow.stopRecording}
              onCancel={flow.discard}
            />
          )}
          {state === "transcribing" && (
            <Transcribing phase={flow.phase} writing={flow.writing} onCancel={leave} />
          )}
          {state === "queued" && (
            <Queued
              item={drafts.find((d) => d.id === flow.record?.id) ?? null}
              waitingCount={queue.unwrittenCount}
              link={agent.link}
              agentName={agent.agentName}
              error={error}
              onNote={(note) => flow.record && queue.release(flow.record.id, note)}
              onNext={() => void flow.start()}
              onDone={() => {
                flow.reset();
                setView("queue");
              }}
              onWriteMyself={(note) => flow.record && void queue.writeMyself(flow.record.id, note)}
              onOpenSettings={() => openSettings("voice:agent")}
            />
          )}
          {state === "review" && (
            <>
              {error && (
                <p
                  className="sp"
                  style={{
                    margin: "14px 19px 0",
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "var(--sp-danger-bg)",
                    border: "1px solid #FECACA",
                    color: "var(--sp-danger)",
                    fontSize: 14,
                  }}
                >
                  {error}
                </p>
              )}
              <Review
                draft={draft}
                onChange={flow.edit}
                onSend={() => void flow.send()}
                onBack={flow.discard}
                onSaveDraft={() => void flow.saveForLater()}
                filed={flow.filed}
                destination={dest}
                onSettings={openSettings}
                fromQueue={
                  queueItem
                    ? {
                        agent: queueItem.queue?.agent ?? null,
                        onBackToQueue: flow.leave,
                        onAskAgain: queue.askAgain,
                      }
                    : undefined
                }
                recordingUrl={flow.videoUrl}
                videoSupported={tracker ? attachesRecording(tracker) : false}
                screenshotSupported={tracker ? attachesScreenshot(tracker) : false}
                includeVideo={flow.includeVideo}
                onIncludeVideo={flow.setIncludeVideo}
                context={flow.context}
                onScreenshot={(screenshot) =>
                  flow.context && flow.editContext({ ...flow.context, screenshot })
                }
                include={flow.include}
                onInclude={flow.setInclude}
                attachment={
                  flow.context
                    ? {
                        label: `Capture · ${hostOf(flow.context.page.url)}`,
                        sub: flow.context.page.url || "Screenshot + context",
                      }
                    : undefined
                }
              />
            </>
          )}
          {state === "sending" && dest && (
            <Sending
              kind={dest.kind}
              name={dest.name}
              sub={dest.sub}
              stopping={flow.stopping}
              onCancel={flow.stopSending}
            />
          )}
          {state === "success" && dest && flow.result && (
            <Success
              kind={dest.kind}
              name={dest.name}
              sub={dest.sub}
              issueKey={flow.result.key ?? flow.result.id}
              url={flow.result.url}
              title={draft.title}
              warnings={flow.result.attachmentWarnings}
              keptAsDraft={flow.keptAsDraft}
              notes={flow.result.labelWarnings}
              onNew={flow.reset}
              queue={
                queueItem
                  ? {
                      readyLeft: nextReady.length,
                      onNextReady: () => nextReady[0] && queue.review(nextReady[0]),
                      onQueue: () => {
                        flow.reset();
                        setView("queue");
                      },
                    }
                  : undefined
              }
            />
          )}
        </div>
      )}
    </Shell>
  );
}

/** Open the options page, optionally deep-linked to a section (e.g. "voice"). Reuses an open
 *  settings tab, so they don't pile up. */
function openSettings(section?: string): void {
  const base = browser.runtime.getURL("/options.html");
  const url = section ? `${base}#${section}` : base;
  browser.tabs
    .query({})
    .then((tabs) => {
      const existing = tabs.find((t) => t.url?.startsWith(base));
      if (existing?.id != null) {
        void browser.tabs.update(existing.id, { url, active: true });
        if (existing.windowId != null)
          void browser.windows.update(existing.windowId, { focused: true });
      } else {
        void browser.tabs.create({ url });
      }
    })
    .catch(
      () =>
        void browser.runtime
          .openOptionsPage()
          .catch((err) => console.warn("[speqify] openOptionsPage", err)),
    );
}
