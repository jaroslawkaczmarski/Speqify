import type { TrackerKind, TrackerProject } from "@speqify/core";
import { Icons } from "@speqify/ui";
import { useCallback, useEffect, useId, useMemo, useState } from "react";

const same = (a: TrackerProject | null | undefined, b: TrackerProject) =>
  a?.id.toLowerCase() === b.id.toLowerCase();

/** What each tracker calls the place its issues go, and how one can be typed when the list
 *  doesn't have it (a token may reach a project its tracker doesn't list). */
export const PROJECT_WORDS: Record<
  TrackerKind,
  { one: string; many: string; find: string; parse?: (text: string) => string | undefined }
> = {
  github: {
    one: "repository",
    many: "repositories",
    find: "Find, or type owner/repo",
    parse: (text) =>
      text
        .replace(/^https?:\/\/github\.com\//i, "")
        .replace(/\.git$/i, "")
        .match(/^([\w.-]+\/[\w.-]+)\/?$/)?.[1],
  },
  jira: {
    one: "project",
    many: "projects",
    find: "Find, or type the project key",
    parse: (text) => text.match(/^[A-Za-z][A-Za-z0-9_]+$/)?.[0].toUpperCase(),
  },
  linear: { one: "team", many: "teams", find: "Find a team" },
  gitlab: {
    one: "project",
    many: "projects",
    find: "Find, or type group/project",
    parse: (text) =>
      text.match(/^\d+$/)?.[0] ??
      text.replace(/^https?:\/\/[^/]+\//i, "").match(/^[\w.-]+(\/[\w.-]+)+$/)?.[0],
  },
};

/** A searchable list of the repositories, projects or teams Speqify can create issues in. They
 *  are radio buttons, so the arrow keys move between them. */
export function ProjectPicker({
  kind,
  load,
  value,
  onPick,
  installUrl,
  compact,
}: {
  kind: TrackerKind;
  /** Reads the list; called again by "Reload". */
  load: () => Promise<TrackerProject[]>;
  value: TrackerProject | null;
  onPick: (p: TrackerProject) => void;
  /** Signed in with the GitHub App: where the user adds repositories to it. */
  installUrl?: string;
  /** The side panel's narrower layout. */
  compact?: boolean;
}) {
  const id = useId();
  const words = PROJECT_WORDS[kind];
  const [all, setAll] = useState<TrackerProject[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const reload = useCallback(() => {
    setError(null);
    setAll(null);
    load().then(setAll, (e: unknown) => {
      setAll([]);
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
    const list = all ?? [];
    const hits = q
      ? list.filter((p) => `${p.name} ${p.code ?? ""}`.toLowerCase().includes(q))
      : list;
    // Keep the current one in view even when the search hides it.
    return value && !hits.some((p) => same(value, p))
      ? [list.find((p) => same(value, p)) ?? value, ...hits]
      : hits;
  }, [all, query, value]);
  const typedId = words.parse?.(query.trim());
  const typed: TrackerProject | null = typedId ? { id: typedId, name: typedId } : null;
  const offerTyped = typed && ![...(all ?? []), ...shown].some((p) => same(typed, p));

  return (
    <div>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <label htmlFor={`${id}-q`} className="sp-sr-only">
          Find a {words.one}
        </label>
        <input
          id={`${id}-q`}
          className="sp-input"
          type="search"
          placeholder={words.find}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{ flex: 1 }}
        />
        <button
          type="button"
          className="sp-btn sp-btn-ghost sp-btn-sm"
          onClick={reload}
          disabled={all === null}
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
        aria-busy={all === null}
      >
        <legend className="sp-sr-only">{words.one[0]!.toUpperCase() + words.one.slice(1)}</legend>
        {all === null && (
          <div role="status" style={{ padding: 10, fontSize: 14, color: "var(--sp-text-3)" }}>
            Reading your {words.many}…
          </div>
        )}
        {all !== null && !shown.length && !offerTyped && (
          <div style={{ padding: 10, fontSize: 14, color: "var(--sp-text-3)", lineHeight: 1.45 }}>
            {query ? (
              `No ${words.one} matches.`
            ) : installUrl ? (
              <>
                Speqify can't use any repository yet.{" "}
                <a href={installUrl} target="_blank" rel="noreferrer" style={{ fontWeight: 600 }}>
                  Choose repositories on GitHub
                </a>
                , then come back here.
              </>
            ) : (
              `Speqify can't create issues in any ${words.one} with this connection.`
            )}
          </div>
        )}
        {shown.map((p) => (
          <ProjectOption
            key={p.id}
            name={id}
            project={p}
            checked={same(value, p)}
            onPick={onPick}
          />
        ))}
        {offerTyped && (
          <ProjectOption
            name={id}
            project={typed}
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
      {installUrl && all !== null && all.length > 0 && (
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

function ProjectOption({
  name,
  project,
  checked,
  onPick,
  note,
}: {
  name: string;
  project: TrackerProject;
  checked: boolean;
  onPick: (p: TrackerProject) => void;
  note?: string;
}) {
  // The owner or group matters less than the name after it.
  const slash = project.name.lastIndexOf("/") + 1;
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
      <input type="radio" name={name} checked={checked} onChange={() => onPick(project)} />
      <span
        style={{
          flex: 1,
          minWidth: 0,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        <span style={{ color: "var(--sp-text-3)" }}>{project.name.slice(0, slash)}</span>
        <span style={{ fontWeight: 600 }}>{project.name.slice(slash)}</span>
        {project.code && project.code !== project.name && (
          <span style={{ color: "var(--sp-text-3)" }}> · {project.code}</span>
        )}
        {note && <span style={{ color: "var(--sp-text-3)" }}> · {note}</span>}
      </span>
      {project.private && (
        <span title="Private" style={{ color: "var(--sp-text-4)", display: "inline-flex" }}>
          <Icons.Lock size={13} />
          <span className="sp-sr-only">Private</span>
        </span>
      )}
    </label>
  );
}
