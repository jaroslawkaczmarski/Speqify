import { composeAdf } from "./adf.js";
import { matchPriority, matchType } from "./fields.js";
import type { InWords } from "./format.js";
import { MAX_LABELS } from "./labels.js";
import { dataUrlToBlob, errorText, recordingName, screenshotName } from "./media.js";
import { createIssue, getJson, STOPPED_UPLOAD, tryUpload } from "./request.js";
import { TrackerError, type JiraConfig, type SubmitInput, type SubmitResult } from "./types.js";

function hostOf(site: string): string {
  const s = site.trim().replace(/^https?:\/\//, "").replace(/\/$/, "");
  return s.includes(".") ? s : `${s}.atlassian.net`;
}

/** Address and headers for a request to the site's REST API. */
export function jiraRequest(config: Pick<JiraConfig, "site" | "email" | "token">) {
  const host = hostOf(config.site);
  return {
    host,
    api: `https://${host}/rest/api/3`,
    headers: {
      authorization: `Basic ${btoa(`${config.email}:${config.token}`)}`,
      accept: "application/json",
    },
  };
}

/** Jira labels may not contain spaces. */
function sanitizeLabels(labels: string[]): string[] {
  return labels.map((l) => l.trim().replace(/\s+/g, "-")).filter(Boolean);
}

/** Labels used anywhere on the Jira site (Jira has no per-project list), by name. */
export async function listJiraLabels(config: JiraConfig, signal?: AbortSignal): Promise<string[]> {
  const { api, headers } = jiraRequest(config);
  const names: string[] = [];
  for (let startAt = 0; names.length < MAX_LABELS; ) {
    const page = await getJson<{ values?: string[]; isLast?: boolean }>(
      "Jira didn't list the labels",
      `${api}/label?startAt=${startAt}&maxResults=${MAX_LABELS}`,
      { headers, signal },
    );
    const values = page.values ?? [];
    names.push(...values);
    if (page.isLast !== false || !values.length) break;
    startAt += values.length;
  }
  return names.slice(0, MAX_LABELS);
}

export async function submitJira(config: JiraConfig, input: SubmitInput): Promise<SubmitResult> {
  const { host, api, headers } = jiraRequest(config);
  const { ticket } = input;
  const plan = await planFields(config, input);
  const labelWarnings: string[] = [];
  const labels = sanitizeLabels(ticket.labels);
  if (labels.length && !plan.takesLabels)
    labelWarnings.push(
      "The labels weren't set: this Jira project has no Labels field when an issue is created.",
    );
  const res = await createIssue("Jira", input, (signal) =>
    fetch(`${api}/issue`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({
        fields: {
          project: { key: config.projectKey },
          // Jira's summary field maxes out at 255 chars; trim to stay safely under it.
          summary: ticket.title.slice(0, 254),
          issuetype: plan.type,
          description: composeAdf(ticket, input.context, plan.inWords),
          ...(labels.length && plan.takesLabels ? { labels } : {}),
          ...(plan.priority ? { priority: plan.priority } : {}),
        },
      }),
      signal,
    }),
  );
  const data = (await res.json()) as { id: string; key: string };
  const issue: SubmitResult = {
    url: `https://${host}/browse/${data.key}`,
    id: data.id,
    key: data.key,
    labelWarnings: labelWarnings.length ? labelWarnings : undefined,
  };
  input.onCreated?.(issue);

  // Attach the screenshot and recording to the created issue (best-effort, reported).
  const warnings: string[] = [];
  const attach = (blob: Blob, name: string) => attachFile(config, data.key, blob, name, input.signal);
  const shot = input.context?.screenshot;
  if (shot) {
    const blob = dataUrlToBlob(shot);
    await tryUpload("screenshot", input, warnings, () => attach(blob, screenshotName(blob.type)));
  }
  if (input.video) {
    const video = input.video;
    await tryUpload("screen recording", input, warnings, () =>
      attach(video, recordingName(video.type)),
    );
  }
  if (input.signal?.aborted && (shot || input.video)) warnings.push(STOPPED_UPLOAD);
  return { ...issue, attachmentWarnings: warnings.length ? warnings : undefined };
}

interface FieldPlan {
  type: { id: string } | { name: string };
  priority?: { id: string };
  takesLabels: boolean;
  inWords: InWords;
}

/** What the project accepts for this ticket. Jira refuses an issue over one field that isn't on
 *  the project's "create" screen or a type it doesn't have, so look before sending. */
async function planFields(config: JiraConfig, { ticket, signal }: SubmitInput): Promise<FieldPlan> {
  const { api, headers } = jiraRequest(config);
  const meta = `${api}/issue/createmeta/${encodeURIComponent(config.projectKey)}/issuetypes`;
  const wanted = config.issueType.trim();
  const inWords: InWords = {};
  try {
    const { issueTypes = [] } = await getJson<{ issueTypes?: JiraType[] }>(
      "Jira didn't list the issue types",
      `${meta}?maxResults=100`,
      { headers, signal },
    );
    const types = issueTypes.filter((t) => !t.subtask);
    const byName = (name: string | undefined) =>
      types.find((t) => t.name.toLowerCase() === name?.toLowerCase());
    const names = types.map((t) => t.name);
    const matched = byName(matchType(ticket.type, names));
    const type = byName(wanted) ?? matched ?? byName(matchType("task", names)) ?? types[0];
    if (!type) throw new TrackerError(`Jira project ${config.projectKey} has no issue types`);
    if (type !== matched) inWords.type = ticket.type;

    const { fields = [] } = await getJson<{ fields?: JiraField[] }>(
      "Jira didn't list the fields",
      `${meta}/${encodeURIComponent(type.id)}?maxResults=200`,
      { headers, signal },
    );
    let priority: { id: string } | undefined;
    if (ticket.priority) {
      const values = fields.find((f) => f.fieldId === "priority")?.allowedValues ?? [];
      const name = matchPriority(
        ticket.priority,
        values.map((v) => v.name ?? ""),
      );
      const value = values.find((v) => v.name === name);
      if (value) priority = { id: value.id };
      else inWords.priority = ticket.priority;
    }
    return {
      type: { id: type.id },
      priority,
      takesLabels: !fields.length || fields.some((f) => f.fieldId === "labels"),
      inWords,
    };
  } catch {
    signal?.throwIfAborted();
    // The list needs a permission some tokens lack: send what works almost everywhere, and let
    // Jira's own answer say what is wrong when it doesn't.
    if (ticket.priority) inWords.priority = ticket.priority;
    if (wanted || ticket.type !== "bug") inWords.type = ticket.type;
    return {
      type: { name: wanted || (ticket.type === "bug" ? "Bug" : "Task") },
      takesLabels: true,
      inWords,
    };
  }
}

interface JiraType {
  id: string;
  name: string;
  subtask?: boolean;
}

interface JiraField {
  fieldId: string;
  allowedValues?: { id: string; name?: string }[];
}

async function attachFile(
  config: JiraConfig,
  key: string,
  blob: Blob,
  filename: string,
  signal?: AbortSignal,
): Promise<void> {
  const { api, headers } = jiraRequest(config);
  const form = new FormData();
  form.append("file", blob, filename);
  const res = await fetch(`${api}/issue/${encodeURIComponent(key)}/attachments`, {
    method: "POST",
    headers: { ...headers, "X-Atlassian-Token": "no-check" },
    body: form,
    signal,
  });
  if (!res.ok) throw new TrackerError(`Jira said: ${await errorText(res)}`, res.status);
}
