import { matchTypeLabel } from "./fields.js";
import { composeMarkdown, type InWords } from "./format.js";
import { pickLabels } from "./labels.js";
import { dataUrlToBlob, errorText, recordingName, screenshotName } from "./media.js";
import type { Ticket } from "../ticket.js";
import { createIssue, tryUpload } from "./request.js";
import { TrackerError, type LinearConfig, type SubmitInput, type SubmitResult } from "./types.js";

const MUTATION = `mutation Create($input: IssueCreateInput!) {
  issueCreate(input: $input) {
    success
    issue { id identifier url }
  }
}`;

// Workspace labels and the team's own; group labels only hold others and can't be set.
const LABELS = `query Labels($teamId: ID!) {
  issueLabels(first: 250, filter: { or: [{ team: { null: true } }, { team: { id: { eq: $teamId } } }] }) {
    nodes { id name isGroup parent { id } }
  }
}`;

interface LinearLabel {
  id: string;
  name: string;
  /** The label group it belongs to: an issue takes one label per group. */
  group: string | null;
}

const FILE_UPLOAD = `mutation FileUpload($contentType: String!, $filename: String!, $size: Int!) {
  fileUpload(contentType: $contentType, filename: $filename, size: $size) {
    success
    uploadFile { uploadUrl assetUrl headers { key value } }
  }
}`;

/** Linear priority: 0 none, 1 urgent, 2 high, 3 normal, 4 low. */
function priorityValue(ticket: Ticket): number | undefined {
  switch (ticket.priority) {
    case "urgent":
      return 1;
    case "high":
      return 2;
    case "medium":
      return 3;
    case "low":
      return 4;
    default:
      return undefined;
  }
}

const ENDPOINT = "https://api.linear.app/graphql";

/** The body and headers of a request. Linear takes a personal API key without "Bearer". */
function graphql(
  config: Pick<LinearConfig, "apiKey">,
  query: string,
  variables: object,
): RequestInit {
  return {
    method: "POST",
    headers: { authorization: config.apiKey, "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
  };
}

/** Read something from Linear, which answers most errors with status 200 and a message. */
export async function linearQuery<T>(
  what: string,
  config: Pick<LinearConfig, "apiKey">,
  query: string,
  variables: object = {},
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(ENDPOINT, { ...graphql(config, query, variables), signal });
  if (!res.ok) throw new TrackerError(`${what}: ${await errorText(res)}`, res.status);
  const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
  if (body.errors?.length || !body.data)
    throw new TrackerError(`${what}: ${errorsOf(body.errors)}`);
  return body.data;
}

const errorsOf = (errors: { message: string }[] | undefined) =>
  errors?.map((e) => e.message).join("; ") || "empty answer";

async function linearLabels(config: LinearConfig, signal?: AbortSignal): Promise<LinearLabel[]> {
  const data = await linearQuery<{
    issueLabels?: {
      nodes: { id: string; name: string; isGroup?: boolean; parent?: { id: string } | null }[];
    };
  }>("Linear didn't list the labels", config, LABELS, { teamId: config.teamId }, signal);
  return (data.issueLabels?.nodes ?? [])
    .filter((l) => !l.isGroup)
    .map((l) => ({ id: l.id, name: l.name, group: l.parent?.id ?? null }));
}

/** The labels issues in the team can get (workspace and team labels), by name. */
export async function listLinearLabels(
  config: LinearConfig,
  signal?: AbortSignal,
): Promise<string[]> {
  return (await linearLabels(config, signal)).map((l) => l.name);
}

export async function submitLinear(
  config: LinearConfig,
  input: SubmitInput,
): Promise<SubmitResult> {
  const warnings: string[] = [];
  const { labelIds, inWords, labelWarnings } = await chooseLabels(config, input);
  let description = composeMarkdown(input.ticket, input.context, inWords);
  const shot = input.context?.screenshot;
  if (shot) {
    const blob = dataUrlToBlob(shot);
    const assetUrl = await tryUpload("screenshot", input, warnings, () =>
      uploadFile(config, blob, screenshotName(blob.type), input.signal),
    );
    if (assetUrl) description += `\n\n## Screenshot\n![screenshot](${assetUrl})`;
  }
  if (input.video) {
    const video = input.video;
    const name = recordingName(video.type);
    const assetUrl = await tryUpload("screen recording", input, warnings, () =>
      uploadFile(config, video, name, input.signal),
    );
    if (assetUrl) description += `\n\n## Screen recording\n[${name}](${assetUrl})`;
  }

  const priority = priorityValue(input.ticket);
  const res = await createIssue("Linear", input, (signal) =>
    fetch(ENDPOINT, {
      ...graphql(config, MUTATION, {
        input: {
          teamId: config.teamId,
          title: input.ticket.title,
          description,
          ...(priority === undefined ? {} : { priority }),
          ...(labelIds.length ? { labelIds } : {}),
        },
      }),
      signal,
    }),
  );
  const { data, errors } = (await res.json()) as {
    data?: {
      issueCreate?: { success: boolean; issue?: { id: string; identifier: string; url: string } };
    };
    errors?: { message: string }[];
  };
  const created = data?.issueCreate?.issue;
  if (errors?.length || !data?.issueCreate?.success || !created)
    throw new TrackerError(`Linear rejected the issue: ${errorsOf(errors)}`);
  const issue: SubmitResult = {
    url: created.url,
    id: created.id,
    key: created.identifier,
    attachmentWarnings: warnings.length ? warnings : undefined,
    labelWarnings: labelWarnings.length ? labelWarnings : undefined,
  };
  input.onCreated?.(issue);
  return issue;
}

/** Linear takes label ids, not names, and only labels the team has. Its issues have no type, so
 *  the ticket's type is a label too (every new workspace has Bug, Feature and Improvement). */
async function chooseLabels(
  config: LinearConfig,
  { ticket, signal }: SubmitInput,
): Promise<{ labelIds: string[]; inWords: InWords; labelWarnings: string[] }> {
  const labelWarnings: string[] = [];
  let known: LinearLabel[];
  try {
    known = await linearLabels(config, signal);
  } catch (e) {
    signal?.throwIfAborted();
    if (ticket.labels.length)
      labelWarnings.push(`Labels weren't set: ${e instanceof Error ? e.message : String(e)}`);
    return { labelIds: [], inWords: { type: ticket.type }, labelWarnings };
  }
  const names = known.map((l) => l.name);
  const picked = pickLabels(ticket.labels, names);
  // Linear refuses the whole issue when two of its labels are in the same group: keep the
  // first label of each group.
  const groups = new Set<string>();
  const chosen: LinearLabel[] = [];
  const choose = (name: string): boolean => {
    const label = known.find((l) => l.name === name)!;
    if (chosen.includes(label)) return true;
    if (label.group && groups.has(label.group)) return false;
    if (label.group) groups.add(label.group);
    chosen.push(label);
    return true;
  };
  const quoted = (list: string[]) => list.map((l) => `"${l}"`).join(", ");
  const dropped = picked.filter((name) => !choose(name));
  const missing = ticket.labels.filter((l) => !pickLabels([l], picked).length);
  if (missing.length)
    labelWarnings.push(
      `Linear has no label named ${quoted(missing)} in this team, so it wasn't set.`,
    );
  if (dropped.length)
    labelWarnings.push(
      `${quoted(dropped)} wasn't set: Linear takes one label from each label group.`,
    );
  const typeLabel = matchTypeLabel(ticket.type, names);
  const typed = typeLabel !== undefined && choose(typeLabel);
  return {
    labelIds: chosen.map((l) => l.id),
    inWords: typed ? {} : { type: ticket.type },
    labelWarnings,
  };
}

/** Request a signed URL from Linear, PUT the file to it, return the public asset URL. */
async function uploadFile(
  config: LinearConfig,
  blob: Blob,
  filename: string,
  signal?: AbortSignal,
): Promise<string> {
  const { fileUpload } = await linearQuery<{
    fileUpload?: {
      success: boolean;
      uploadFile?: {
        uploadUrl: string;
        assetUrl: string;
        headers: { key: string; value: string }[];
      };
    };
  }>(
    "Linear didn't take the file",
    config,
    FILE_UPLOAD,
    { contentType: blob.type, filename, size: blob.size },
    signal,
  );
  const file = fileUpload?.uploadFile;
  if (!fileUpload?.success || !file) throw new TrackerError("Linear didn't take the file");

  const headers: Record<string, string> = { "content-type": blob.type };
  for (const h of file.headers) headers[h.key] = h.value;
  const put = await fetch(file.uploadUrl, { method: "PUT", headers, body: blob, signal });
  if (!put.ok) throw new TrackerError(`Linear's storage said: ${await errorText(put)}`, put.status);
  return file.assetUrl;
}
