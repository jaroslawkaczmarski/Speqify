import { matchPriorityLabel, matchTypeLabel } from "./fields.js";
import { composeMarkdown, type InWords } from "./format.js";
import { MAX_LABELS } from "./labels.js";
import { dataUrlToBlob, recordingName, screenshotName } from "./media.js";
import { isSafeEndpoint } from "../redact.js";
import { createIssue, getJson, tryUpload } from "./request.js";
import { TrackerError, type GitlabConfig, type SubmitInput, type SubmitResult } from "./types.js";

export function gitlabBase(config: GitlabConfig): string {
  const base = (config.baseUrl?.trim() || "https://gitlab.com").replace(/\/$/, "");
  if (!isSafeEndpoint(base)) {
    throw new TrackerError(`Refusing to send your token to a non-HTTPS GitLab URL: ${base}`);
  }
  return base;
}

/** The project's labels, its groups' labels included, by name. */
export async function listGitlabLabels(config: GitlabConfig, signal?: AbortSignal): Promise<string[]> {
  const base = gitlabBase(config);
  const names: string[] = [];
  for (let page = 1; names.length < MAX_LABELS; page++) {
    const batch = await getJson<{ name: string }[]>(
      "GitLab didn't list the labels",
      `${base}/api/v4/projects/${encodeURIComponent(config.projectId)}/labels?per_page=100&page=${page}`,
      { headers: { "private-token": config.token }, signal },
    );
    names.push(...batch.map((l) => l.name));
    if (batch.length < 100) break;
  }
  return names;
}

export async function submitGitlab(
  config: GitlabConfig,
  input: SubmitInput,
): Promise<SubmitResult> {
  const base = gitlabBase(config);
  const warnings: string[] = [];
  const { labels, inWords } = await typeAndPriority(config, input);
  let description = composeMarkdown(input.ticket, input.context, inWords);

  // Upload the screenshot + recording first, then reference them in the description.
  const shot = input.context?.screenshot;
  if (shot) {
    const blob = dataUrlToBlob(shot);
    const md = await tryUpload("screenshot", input, warnings, () =>
      uploadFile(base, config, blob, screenshotName(blob.type), input.signal),
    );
    if (md) description += `\n\n## Screenshot\n${md}`;
  }
  if (input.video) {
    const video = input.video;
    const md = await tryUpload("screen recording", input, warnings, () =>
      uploadFile(base, config, video, recordingName(video.type), input.signal),
    );
    if (md) description += `\n\n## Screen recording\n${md}`;
  }

  const res = await createIssue("GitLab", input, (signal) =>
    fetch(`${base}/api/v4/projects/${encodeURIComponent(config.projectId)}/issues`, {
      method: "POST",
      headers: { "private-token": config.token, "content-type": "application/json" },
      body: JSON.stringify({ title: input.ticket.title, description, labels: labels.join(",") }),
      signal,
    }),
  );
  const data = (await res.json()) as { id: number; iid: number; web_url: string };
  const issue: SubmitResult = {
    url: data.web_url,
    id: String(data.id),
    key: `#${data.iid}`,
    attachmentWarnings: warnings.length ? warnings : undefined,
  };
  input.onCreated?.(issue);
  return issue;
}

/** GitLab has no bug or feature type and no priority field: projects use labels for both. */
async function typeAndPriority(
  config: GitlabConfig,
  { ticket, signal }: SubmitInput,
): Promise<{ labels: string[]; inWords: InWords }> {
  const labels = [...ticket.labels];
  const inWords: InWords = {};
  const known = await listGitlabLabels(config, signal).catch(() => []);
  signal?.throwIfAborted();
  const add = (label: string | undefined) => {
    if (label && !labels.includes(label)) labels.push(label);
    return Boolean(label);
  };
  if (!add(matchTypeLabel(ticket.type, known))) inWords.type = ticket.type;
  if (ticket.priority && !add(matchPriorityLabel(ticket.priority, known)))
    inWords.priority = ticket.priority;
  return { labels, inWords };
}

/** Upload a file to the project; returns the markdown snippet GitLab gives back. */
async function uploadFile(
  base: string,
  config: GitlabConfig,
  blob: Blob,
  filename: string,
  signal?: AbortSignal,
): Promise<string> {
  const form = new FormData();
  form.append("file", blob, filename);
  const { markdown } = await getJson<{ markdown?: string }>(
    "GitLab didn't take the file",
    `${base}/api/v4/projects/${encodeURIComponent(config.projectId)}/uploads`,
    { method: "POST", headers: { "private-token": config.token }, body: form, signal },
  );
  if (!markdown) throw new TrackerError("GitLab didn't say where it put the file");
  return markdown;
}
