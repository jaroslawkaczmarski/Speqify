import { githubHeaders } from "./github.js";
import { gitlabBase } from "./gitlab.js";
import { jiraRequest } from "./jira.js";
import { linearQuery } from "./linear.js";
import { errorText } from "./media.js";
import { getJson } from "./request.js";
import { TrackerError, type TrackerConfig } from "./types.js";

/** An open issue that may already describe the same thing. */
export interface SimilarIssue {
  key: string;
  title: string;
  url: string;
}

const MAX_RESULTS = 5;

/** Open issues in the connection's project that look like `title`, the closest first. */
export async function findSimilar(
  config: TrackerConfig,
  title: string,
  signal?: AbortSignal,
): Promise<SimilarIssue[]> {
  const words = keywords(title);
  if (!words.length) return [];
  switch (config.kind) {
    case "github": {
      // GitHub ranks by meaning as well as by words, so its own order stands.
      const scope = `repo:${config.owner}/${config.repo} is:issue is:open`;
      const search = (q: string, type?: string) =>
        fetch(
          `https://api.github.com/search/issues?per_page=${MAX_RESULTS}&q=${encodeURIComponent(q)}${type ? `&search_type=${type}` : ""}`,
          { headers: githubHeaders(config), cache: "no-store", signal },
        );
      let res = await search(`${scope} ${title.replace(/["\\:]/g, " ").slice(0, 150)}`, "hybrid");
      // Where search by meaning isn't available: any of the words, GitHub allows five ORs.
      if (!res.ok) res = await search(`${scope} in:title ${words.slice(0, 5).join(" OR ")}`);
      const { items = [] } = await readSearch(res);
      return items.map((i) => ({ key: `#${i.number}`, title: i.title, url: i.html_url }));
    }
    case "linear": {
      const { searchIssues } = await linearQuery<{
        searchIssues: { nodes: { identifier: string; title: string; url: string }[] };
      }>(
        "Linear didn't search the issues",
        config,
        `query Similar($term: String!, $teamId: String) {
          searchIssues(term: $term, teamId: $teamId, first: ${MAX_RESULTS},
            filter: { completedAt: { null: true }, canceledAt: { null: true } }) {
            nodes { identifier title url }
          }
        }`,
        { term: title.slice(0, 500), teamId: config.teamId },
        signal,
      );
      return searchIssues.nodes.map((i) => ({ key: i.identifier, title: i.title, url: i.url }));
    }
    case "jira": {
      const { api, headers, host } = jiraRequest(config);
      const any = words.map((w) => `summary ~ "${w}"`).join(" OR ");
      const jql = `project = "${config.projectKey.replace(/["\\]/g, "")}" AND statusCategory != Done AND (${any}) ORDER BY updated DESC`;
      const { issues = [] } = await getJson<{
        issues?: { key: string; fields?: { summary?: string } }[];
      }>(
        "Jira didn't search the issues",
        `${api}/search/jql?fields=summary&maxResults=100&jql=${encodeURIComponent(jql)}`,
        { headers, signal },
      );
      return closest(
        title,
        issues.map((i) => ({
          key: i.key,
          title: i.fields?.summary ?? "",
          url: `https://${host}/browse/${i.key}`,
        })),
      );
    }
    case "gitlab": {
      // GitLab wants every word of a search in the issue, so ask for the longest ones singly.
      const base = gitlabBase(config);
      const longest = [...words].sort((a, b) => b.length - a.length).slice(0, 3);
      const found = await Promise.all(
        longest.map((w) =>
          getJson<{ iid: number; title: string; web_url: string }[]>(
            "GitLab didn't search the issues",
            `${base}/api/v4/projects/${encodeURIComponent(config.projectId)}/issues?state=opened&in=title&per_page=50&search=${encodeURIComponent(w)}`,
            { headers: { "private-token": config.token }, signal },
          ),
        ),
      );
      const unique = new Map(found.flat().map((i) => [i.iid, i]));
      return closest(
        title,
        [...unique.values()].map((i) => ({ key: `#${i.iid}`, title: i.title, url: i.web_url })),
      );
    }
  }
}

async function readSearch(
  res: Response,
): Promise<{ items?: { number: number; title: string; html_url: string }[] }> {
  if (!res.ok)
    throw new TrackerError(`GitHub didn't search the issues: ${await errorText(res)}`, res.status);
  return res.json();
}

/** Words too common to say what an issue is about. */
const STOP_WORDS = new Set(
  (
    "the and for with from that this when then than not are was were has have had does doesn " +
    "don can cannot could should would into onto after before while about page issue bug " +
    "jest nie się sie jak przy dla oraz ale czy tylko gdy kiedy błąd strona stronie " +
    "der die das und nicht mit von bei une les des pas dans pour los las del con para que"
  ).split(" "),
);

/** The words of a title worth searching for. */
export function keywords(title: string): string[] {
  const words = title.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return [...new Set(words)].filter((w) => !STOP_WORDS.has(w)).slice(0, 8);
}

/** The issues that share the most words with `title`; those with next to nothing in common are
 *  left out. Words match by their beginning, so other forms of a word count. */
function closest(title: string, issues: SimilarIssue[]): SimilarIssue[] {
  const stem = (w: string) => w.slice(0, 5);
  const wanted = new Set(keywords(title).map(stem));
  const needed = Math.min(2, wanted.size);
  return issues
    .map((issue) => ({
      issue,
      shared: [...new Set(keywords(issue.title).map(stem))].filter((s) => wanted.has(s)).length,
    }))
    .filter((s) => s.shared >= needed)
    .sort((a, b) => b.shared - a.shared)
    .slice(0, MAX_RESULTS)
    .map((s) => s.issue);
}
