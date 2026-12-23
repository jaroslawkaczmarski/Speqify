import { gitlabBase } from "./gitlab.js";
import { listGithubRepos } from "./github-auth.js";
import { jiraRequest } from "./jira.js";
import { linearQuery } from "./linear.js";
import { getJson } from "./request.js";
import type { TrackerConfig } from "./types.js";

/** Somewhere issues go: a repository, a project or a team. */
export interface TrackerProject {
  /** What the connection stores: "owner/repo", a Jira project key, a Linear team id, a GitLab
   *  project path. */
  id: string;
  name: string;
  /** A short code people know it by, when it isn't the name (Jira and Linear keys). */
  code?: string;
  private?: boolean;
}

/** How many projects a list is read up to. */
const MAX_PROJECTS = 1000;

/** The projects the connection can create issues in, the likeliest first. */
export async function listProjects(
  config: TrackerConfig,
  signal?: AbortSignal,
): Promise<TrackerProject[]> {
  switch (config.kind) {
    case "github":
      return (await listGithubRepos(config, signal)).map((r) => {
        const id = `${r.owner}/${r.repo}`;
        return { id, name: id, private: r.private };
      });
    case "jira": {
      const { api, headers } = jiraRequest(config);
      const all: TrackerProject[] = [];
      while (all.length < MAX_PROJECTS) {
        const page = await getJson<{ values?: { key: string; name: string }[]; isLast?: boolean }>(
          "Jira didn't list the projects",
          `${api}/project/search?action=create&orderBy=name&maxResults=50&startAt=${all.length}`,
          { headers, signal },
        );
        const values = page.values ?? [];
        all.push(...values.map((p) => ({ id: p.key, name: p.name, code: p.key })));
        if (page.isLast !== false || !values.length) break;
      }
      return all;
    }
    case "linear": {
      const { teams } = await linearQuery<{
        teams: { nodes: { id: string; key: string; name: string }[] };
      }>(
        "Linear didn't list the teams",
        config,
        "query Teams { teams(first: 250) { nodes { id key name } } }",
        {},
        signal,
      );
      return teams.nodes.map((t) => ({ id: t.id, name: t.name, code: t.key }));
    }
    case "gitlab": {
      const base = gitlabBase(config);
      const all: TrackerProject[] = [];
      for (let page = 1; all.length < MAX_PROJECTS; page++) {
        const batch = await getJson<{ path_with_namespace: string }[]>(
          "GitLab didn't list the projects",
          `${base}/api/v4/projects?membership=true&simple=true&with_issues_enabled=true&archived=false&order_by=last_activity_at&per_page=100&page=${page}`,
          { headers: { "private-token": config.token }, signal },
        );
        all.push(...batch.map((p) => ({ id: p.path_with_namespace, name: p.path_with_namespace })));
        if (batch.length < 100) break;
      }
      return all;
    }
  }
}

/** The project the connection points at, as `TrackerProject.id`. */
export function projectId(config: TrackerConfig): string {
  switch (config.kind) {
    case "github":
      return `${config.owner}/${config.repo}`;
    case "jira":
      return config.projectKey;
    case "linear":
      return config.teamId;
    case "gitlab":
      return config.projectId;
  }
}

/** The same connection, pointed at another project. */
export function withProject<T extends TrackerConfig>(config: T, project: TrackerProject): T {
  switch (config.kind) {
    case "github": {
      const slash = project.id.indexOf("/");
      return { ...config, owner: project.id.slice(0, slash), repo: project.id.slice(slash + 1) };
    }
    case "jira":
      return { ...config, projectKey: project.id };
    case "linear":
      return { ...config, teamId: project.id, teamName: project.name };
    case "gitlab":
      return { ...config, projectId: project.id };
    default:
      return config;
  }
}
