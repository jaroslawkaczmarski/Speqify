import { useCallback, useEffect, useRef, useState } from "react";
import {
  listProjects,
  pickLabels,
  projectId,
  withProject,
  type Ticket,
  type TrackerProject,
} from "@speqify/core";
import { GITHUB_APP_INSTALL_URL, freshTracker } from "@/lib/github-app";
import { trackerLabels } from "@/lib/tracker-labels";
import { useSettings } from "@/store";
import { PROJECT_WORDS, ProjectPicker } from "./ProjectPicker";

/** Review's "Change" for the destination: pick another repository, project or team for this issue.
 *  The choice is saved, so the next issue goes there too. The draft keeps only the labels the new
 *  one has, as a draft never adds labels a tracker doesn't have. */
export function ProjectSwitch({
  draft,
  onChange,
}: {
  draft: Ticket;
  onChange: (t: Ticket) => void;
}) {
  const tracker = useSettings((s) => s.tracker);
  const autoLabels = useSettings((s) => s.ai.autoLabels);
  const setTracker = useSettings((s) => s.setTracker);
  const [open, setOpen] = useState(false);
  /** The one chosen in the list, applied with "Use this …" (arrow keys move the choice through
   *  the list, so choosing alone mustn't switch). */
  const [pending, setPending] = useState<TrackerProject | null>(null);
  const latest = useRef({ draft, onChange });
  latest.current = { draft, onChange };
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    // Back to "Change" after picking, for keyboard users.
    if (wasOpen.current && !open) button.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const load = useCallback(async () => {
    const t = useSettings.getState().tracker;
    return t ? listProjects(await freshTracker(t)) : [];
  }, []);

  if (!tracker) return null;
  const { one } = PROJECT_WORDS[tracker.kind];

  const apply = (project: TrackerProject) => {
    setOpen(false);
    if (project.id === projectId(tracker)) return;
    const next = withProject(tracker, project);
    setTracker(next);
    if (!autoLabels || !latest.current.draft.labels.length) return;
    void trackerLabels(next).then((known) => {
      const { draft: d, onChange: change } = latest.current;
      if (known.length) change({ ...d, labels: pickLabels(d.labels, known) });
    });
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className="sp-btn sp-btn-secondary sp-btn-sm"
        aria-expanded={open}
        onClick={() => {
          const id = projectId(tracker);
          setPending({ id, name: tracker.kind === "linear" ? (tracker.teamName ?? id) : id });
          setOpen((o) => !o);
        }}
      >
        Change
      </button>
      {open && (
        <div style={{ flexBasis: "100%", marginTop: 10 }}>
          <ProjectPicker
            kind={tracker.kind}
            compact
            load={load}
            value={pending}
            onPick={setPending}
            installUrl={
              tracker.kind === "github" && tracker.auth === "app"
                ? GITHUB_APP_INSTALL_URL
                : undefined
            }
          />
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button
              type="button"
              className="sp-btn sp-btn-primary sp-btn-sm"
              disabled={!pending}
              onClick={() => pending && apply(pending)}
            >
              Use this {one}
            </button>
            <button
              type="button"
              className="sp-btn sp-btn-ghost sp-btn-sm"
              onClick={() => setOpen(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </>
  );
}
