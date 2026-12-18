import { useCallback, useEffect, useRef, useState } from "react";
import { listGithubRepos, pickLabels, type Ticket } from "@speqify/core";
import { GITHUB_APP_INSTALL_URL, freshTracker } from "@/lib/github-app";
import { trackerLabels } from "@/lib/tracker-labels";
import { useSettings } from "@/store";
import { RepoPicker, type RepoRef } from "./RepoPicker";

/** Review's "Change" for a GitHub destination: pick another repository for this issue. The
 *  choice is saved, so the next issue goes there too. The draft keeps only the labels the new
 *  repository has, as a draft never adds labels a tracker doesn't have. */
export function RepoSwitch({ draft, onChange }: { draft: Ticket; onChange: (t: Ticket) => void }) {
  const tracker = useSettings((s) => s.tracker);
  const autoLabels = useSettings((s) => s.ai.autoLabels);
  const setTracker = useSettings((s) => s.setTracker);
  const [open, setOpen] = useState(false);
  /** The repository chosen in the list, applied with "Use this repository" (arrow keys move the
   *  choice through the list, so choosing alone mustn't switch). */
  const [pending, setPending] = useState<RepoRef | null>(null);
  const latest = useRef({ draft, onChange });
  latest.current = { draft, onChange };
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    // Back to "Change" after picking, for keyboard users.
    if (wasOpen.current && !open) button.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const github = tracker?.kind === "github" ? tracker : null;
  const authKey = github
    ? github.auth === "app"
      ? `app:${github.login}`
      : `pat:${github.token}`
    : "";
  const load = useCallback(async () => {
    const t = useSettings.getState().tracker;
    if (t?.kind !== "github") return [];
    const fresh = await freshTracker(t);
    return fresh.kind === "github" ? listGithubRepos(fresh) : [];
  }, [authKey]);

  if (!github) return null;

  const apply = (r: RepoRef) => {
    setOpen(false);
    if (r.owner === github.owner && r.repo === github.repo) return;
    const next = { ...github, owner: r.owner, repo: r.repo };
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
          setPending({ owner: github.owner, repo: github.repo });
          setOpen((o) => !o);
        }}
      >
        Change
      </button>
      {open && (
        <div style={{ flexBasis: "100%", marginTop: 10 }}>
          <RepoPicker
            compact
            load={load}
            value={pending}
            onPick={setPending}
            installUrl={github.auth === "app" ? GITHUB_APP_INSTALL_URL : undefined}
          />
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button
              type="button"
              className="sp-btn sp-btn-primary sp-btn-sm"
              disabled={!pending}
              onClick={() => pending && apply(pending)}
            >
              Use this repository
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
