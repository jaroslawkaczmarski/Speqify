import { composeAdf } from "./adf.js";
import { MAX_LABELS } from "./labels.js";
import { dataUrlToBlob, errorText, recordingName, screenshotName } from "./media.js";
import { TrackerError, type JiraConfig, type SubmitInput, type SubmitResult } from "./types.js";

function hostOf(site: string): string {
  const s = site.trim().replace(/^https?:\/\//, "").replace(/\/$/, "");
  return s.includes(".") ? s : `${s}.atlassian.net`;
}

/** Jira labels may not contain spaces. */
function sanitizeLabels(labels: string[]): string[] {
  return labels.map((l) => l.trim().replace(/\s+/g, "-")).filter(Boolean);
}

/** Labels used anywhere on the Jira site (Jira has no per-project list), by name. */
export async function listJiraLabels(config: JiraConfig, signal?: AbortSignal): Promise<string[]> {
  const host = hostOf(config.site);
  const auth = btoa(`${config.email}:${config.token}`);
  const names: string[] = [];
  for (let startAt = 0; names.length < MAX_LABELS; ) {
    const res = await fetch(`https://${host}/rest/api/3/label?startAt=${startAt}&maxResults=${MAX_LABELS}`, {
      headers: { authorization: `Basic ${auth}`, accept: "application/json" },
      signal,
    });
    if (!res.ok) throw new TrackerError(`Jira didn't list the labels: ${await errorText(res)}`, res.status);
    const page = (await res.json()) as { values?: string[]; isLast?: boolean };
    const values = page.values ?? [];
    names.push(...values);
    if (page.isLast !== false || !values.length) break;
    startAt += values.length;
  }
  return names.slice(0, MAX_LABELS);
}

export async function submitJira(config: JiraConfig, input: SubmitInput): Promise<SubmitResult> {
  const host = hostOf(config.site);
  const auth = btoa(`${config.email}:${config.token}`);
  const res = await fetch(`https://${host}/rest/api/3/issue`, {
    method: "POST",
    headers: {
      authorization: `Basic ${auth}`,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      fields: {
        project: { key: config.projectKey },
        // Jira's summary field maxes out at 255 chars; trim to stay safely under it.
        summary: input.ticket.title.slice(0, 254),
        issuetype: { name: config.issueType || "Task" },
        description: composeAdf(input.ticket, input.context),
        labels: sanitizeLabels(input.ticket.labels),
      },
    }),
  });
  if (!res.ok) {
    throw new TrackerError(`Jira rejected the issue: ${await errorText(res)}`, res.status);
  }
  const data = (await res.json()) as { id: string; key: string };

  // Attach the screenshot and recording to the created issue (best-effort, reported).
  const warnings: string[] = [];
  const shot = input.context?.screenshot;
  if (shot) {
    const blob = dataUrlToBlob(shot);
    if (!(await attachFile(host, auth, data.key, blob, screenshotName(blob.type)))) warnings.push("Screenshot upload failed.");
  }
  if (input.video) {
    if (!(await attachFile(host, auth, data.key, input.video, recordingName(input.video.type)))) warnings.push("Screen-recording upload failed.");
  }

  return {
    url: `https://${host}/browse/${data.key}`,
    id: data.id,
    key: data.key,
    attachmentWarnings: warnings.length ? warnings : undefined,
  };
}

async function attachFile(host: string, auth: string, key: string, blob: Blob, filename: string): Promise<boolean> {
  try {
    const form = new FormData();
    form.append("file", blob, filename);
    const res = await fetch(`https://${host}/rest/api/3/issue/${encodeURIComponent(key)}/attachments`, {
      method: "POST",
      headers: { authorization: `Basic ${auth}`, "X-Atlassian-Token": "no-check" },
      body: form,
    });
    return res.ok;
  } catch {
    return false;
  }
}
