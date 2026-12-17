import type { GithubRepo } from "@speqify/core";
import { Icons } from "@speqify/ui";
import { useCallback, useEffect, useId, useMemo, useState } from "react";

export interface RepoRef {
  owner: string;
  repo: string;
}

const same = (a: RepoRef | null | undefined, b: RepoRef) =>
  Boolean(a) &&
  a!.owner.toLowerCase() === b.owner.toLowerCase() &&
  a!.repo.toLowerCase() === b.repo.toLowerCase();

/** "owner/repo" typed in full, or a github.com URL of a repository. */
function parseRepo(text: string): RepoRef | null {
  const m = text
    .trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\.git$/i, "")
    .match(/^([\w.-]+)\/([\w.-]+)\/?$/);
  return m ? { owner: m[1]!, repo: m[2]! } : null;
}

/** A searchable list of the GitHub repositories Speqify can create issues in. The repositories
 *  are radio buttons, so the arrow keys move between them; typing "owner/repo" offers one that
 *  isn't listed (a token may reach a repository GitHub doesn't list for it). */
export function RepoPicker({
  load,
  value,
  onPick,
  installUrl,
  compact,
}: {
  /** Reads the repositories; called again by "Reload". */
  load: () => Promise<GithubRepo[]>;
  value: RepoRef | null;
  onPick: (r: RepoRef) => void;
  /** Signed in with the GitHub App: where the user adds repositories to it. */
  installUrl?: string;
  /** The side panel's narrower layout. */
  compact?: boolean;
}) {
  const id = useId();
  const [repos, setRepos] = useState<GithubRepo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const reload = useCallback(() => {
    setError(null);
    setRepos(null);
    load().then(setRepos, (e: unknown) => {
      setRepos([]);
      setError(e instanceof Error ? e.message : String(e));
    });
  }, [load]);
  useEffect(reload, [reload]);

  // Reload when the user comes back from adding repositories on github.com.
  useEffect(() => {
    if (!installUrl) return;
    const onFocus = () => reload();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [installUrl, reload]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = repos ?? [];
    const hits = q ? list.filter((r) => `${r.owner}/${r.repo}`.toLowerCase().includes(q)) : list;
    // Keep the current repository in view even when the search hides it.
    return value && !hits.some((r) => same(value, r))
      ? [{ ...value, private: list.find((r) => same(value, r))?.private ?? false }, ...hits]
      : hits;
  }, [repos, query, value]);
  const typed = parseRepo(query);
  const offerTyped = typed && !(repos ?? []).some((r) => same(typed, r));

  return (
    <div>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <label htmlFor={`${id}-q`} className="sp-sr-only">
          Find a repository
        </label>
        <input
          id={`${id}-q`}
          className="sp-input"
          type="search"
          placeholder="Find a repository, or type owner/repo"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{ flex: 1 }}
        />
        <button
          type="button"
          className="sp-btn sp-btn-ghost sp-btn-sm"
          onClick={reload}
          disabled={repos === null}
        >
          Reload
        </button>
      </div>

      <fieldset
        style={{
          margin: "8px 0 0",
          padding: 4,
          border: "1px solid var(--sp-border)",
          borderRadius: 10,
          maxHeight: compact ? 220 : 280,
          overflowY: "auto",
          background: "var(--sp-surface)",
        }}
        aria-busy={repos === null}
      >
        <legend className="sp-sr-only">Repository</legend>
        {repos === null && (
          <div role="status" style={{ padding: 10, fontSize: 14, color: "var(--sp-text-3)" }}>
            Reading your repositories…
          </div>
        )}
        {repos !== null && !shown.length && !offerTyped && (
          <div style={{ padding: 10, fontSize: 14, color: "var(--sp-text-3)", lineHeight: 1.45 }}>
            {query ? (
              "No repository matches."
            ) : installUrl ? (
              <>
                Speqify can't use any repository yet.{" "}
                <a href={installUrl} target="_blank" rel="noreferrer" style={{ fontWeight: 600 }}>
                  Choose repositories on GitHub
                </a>
                , then come back here.
              </>
            ) : (
              "The token doesn't reach any repository with issues."
            )}
          </div>
        )}
        {shown.map((r) => (
          <RepoOption
            key={`${r.owner}/${r.repo}`}
            name={id}
            repo={r}
            checked={same(value, r)}
            onPick={onPick}
          />
        ))}
        {offerTyped && (
          <RepoOption
            name={id}
            repo={{ ...typed, private: false }}
            checked={same(value, typed)}
            onPick={onPick}
            note="not in the list"
          />
        )}
      </fieldset>

      {error && (
        <div
          role="alert"
          style={{ fontSize: 13, color: "var(--sp-danger, #B91C1C)", marginTop: 6 }}
        >
          {error}
        </div>
      )}
      {installUrl && repos !== null && repos.length > 0 && (
        <div style={{ fontSize: 13, color: "var(--sp-text-3)", marginTop: 6, lineHeight: 1.45 }}>
          Missing a repository?{" "}
          <a href={installUrl} target="_blank" rel="noreferrer">
            Choose which repositories Speqify can use on GitHub
          </a>
          , then come back here.
        </div>
      )}
    </div>
  );
}

function RepoOption({
  name,
  repo,
  checked,
  onPick,
  note,
}: {
  name: string;
  repo: GithubRepo;
  checked: boolean;
  onPick: (r: RepoRef) => void;
  note?: string;
}) {
  return (
    <label
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "7px 8px",
        borderRadius: 7,
        cursor: "pointer",
        fontSize: 14,
        background: checked ? "var(--sp-indigo-50)" : undefined,
      }}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={() => onPick({ owner: repo.owner, repo: repo.repo })}
      />
      <span
        style={{
          flex: 1,
          minWidth: 0,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        <span style={{ color: "var(--sp-text-3)" }}>{repo.owner}/</span>
        <span style={{ fontWeight: 600 }}>{repo.repo}</span>
        {note && <span style={{ color: "var(--sp-text-4)" }}> · {note}</span>}
      </span>
      {repo.private && (
        <span title="Private" style={{ color: "var(--sp-text-4)", display: "inline-flex" }}>
          <Icons.Lock size={13} />
          <span className="sp-sr-only">Private</span>
        </span>
      )}
    </label>
  );
}
