import { useEffect, useRef, useState } from "react";
import { Icons } from "@speqify/ui";
import { findSimilar, projectId, type SimilarIssue } from "@speqify/core";
import { freshTracker } from "@/lib/github-app";
import { useSettings } from "@/store";

type Search =
  | { state: "idle" }
  | { state: "searching" }
  | { state: "found"; issues: SimilarIssue[] }
  | { state: "failed"; reason: string };

/** "Look for similar issues" under the title: open issues in the destination that may already
 *  describe this. Only when asked, because the title goes to the tracker's search. */
export function SimilarIssues({ title }: { title: string }) {
  const tracker = useSettings((s) => s.tracker);
  const [search, setSearch] = useState<Search>({ state: "idle" });
  const running = useRef<AbortController | null>(null);
  const project = tracker && projectId(tracker);

  // What was found for another title or project says nothing about this one.
  useEffect(() => {
    setSearch({ state: "idle" });
    return () => running.current?.abort();
  }, [title, project]);

  if (!tracker) return null;

  const look = async () => {
    const ctrl = new AbortController();
    running.current = ctrl;
    setSearch({ state: "searching" });
    try {
      const issues = await findSimilar(await freshTracker(tracker), title, ctrl.signal);
      if (!ctrl.signal.aborted) setSearch({ state: "found", issues });
    } catch (e) {
      if (!ctrl.signal.aborted)
        setSearch({ state: "failed", reason: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div style={{ marginTop: 8, fontSize: 14 }}>
      {search.state !== "found" && (
        <button
          type="button"
          className="sp-btn sp-btn-ghost sp-btn-sm"
          disabled={!title.trim() || search.state === "searching"}
          onClick={() => void look()}
        >
          <Icons.Search size={14} />{" "}
          {search.state === "searching" ? "Looking…" : "Look for similar issues"}
        </button>
      )}
      <div role="status">
        {search.state === "found" &&
          (search.issues.length ? (
            <>
              <div style={{ color: "var(--sp-text-2)", marginBottom: 4 }}>
                Open issues that may be about the same thing:
              </div>
              <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.5 }}>
                {search.issues.map((i) => (
                  <li key={i.url}>
                    <a href={i.url} target="_blank" rel="noreferrer">
                      {i.key}
                    </a>{" "}
                    {i.title}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <span style={{ color: "var(--sp-text-3)" }}>No similar open issue found.</span>
          ))}
        {search.state === "failed" && (
          <span style={{ color: "var(--sp-danger)" }}>{search.reason}</span>
        )}
      </div>
    </div>
  );
}
