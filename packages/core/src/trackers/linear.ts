import { composeMarkdown } from "./format.js";
import { pickLabels } from "./labels.js";
import { dataUrlToBlob, errorText, recordingName, screenshotName } from "./media.js";
import type { Ticket } from "../ticket.js";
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

async function linearLabels(config: LinearConfig, signal?: AbortSignal): Promise<LinearLabel[]> {
  const res = await fetch("https://api.linear.app/graphql", {
    method: "POST",
    headers: { authorization: config.apiKey, "content-type": "application/json" },
    body: JSON.stringify({ query: LABELS, variables: { teamId: config.teamId } }),
    signal,
  });
  if (!res.ok)
    throw new TrackerError(`Linear didn't list the labels: ${await errorText(res)}`, res.status);
  const data = (await res.json()) as {
    data?: {
      issueLabels?: {
        nodes: { id: string; name: string; isGroup?: boolean; parent?: { id: string } | null }[];
      };
    };
    errors?: { message: string }[];
  };
  if (data.errors?.length) {
    throw new TrackerError(
      `Linear didn't list the labels: ${data.errors.map((e) => e.message).join("; ")}`,
    );
  }
  return (data.data?.issueLabels?.nodes ?? [])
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
  const labelWarnings: string[] = [];
  let description = composeMarkdown(input.ticket, input.context);
  const shot = input.context?.screenshot;
  if (shot) {
    const blob = dataUrlToBlob(shot);
    const assetUrl = await uploadFile(config, blob, screenshotName(blob.type)).catch(() => null);
    if (assetUrl) description += `\n\n## Screenshot\n![screenshot](${assetUrl})`;
    else warnings.push("Screenshot upload failed.");
  }
  if (input.video) {
    const assetUrl = await uploadFile(config, input.video, recordingName(input.video.type)).catch(
      () => null,
    );
    if (assetUrl)
      description += `\n\n## Screen recording\n[${recordingName(input.video.type)}](${assetUrl})`;
    else warnings.push("Screen-recording upload failed.");
  }

  const variables: { input: Record<string, unknown> } = {
    input: {
      teamId: config.teamId,
      title: input.ticket.title,
      description,
    },
  };
  const priority = priorityValue(input.ticket);
  if (priority !== undefined) variables.input.priority = priority;
  // Linear takes label ids, not names: set the ones the team has.
  if (input.ticket.labels.length) {
    try {
      const known = await linearLabels(config);
      const picked = pickLabels(
        input.ticket.labels,
        known.map((l) => l.name),
      );
      // Linear refuses the whole issue when two of its labels are in the same group: keep the
      // first label of each group.
      const groups = new Set<string>();
      const chosen: LinearLabel[] = [];
      const dropped: string[] = [];
      for (const name of picked) {
        const label = known.find((l) => l.name === name)!;
        if (label.group && groups.has(label.group)) dropped.push(name);
        else {
          if (label.group) groups.add(label.group);
          chosen.push(label);
        }
      }
      if (chosen.length) variables.input.labelIds = chosen.map((l) => l.id);
      const missing = input.ticket.labels.filter((l) => !pickLabels([l], picked).length);
      if (missing.length)
        labelWarnings.push(
          `Linear has no label named ${missing.map((l) => `"${l}"`).join(", ")} in this team, so it wasn't set.`,
        );
      if (dropped.length)
        labelWarnings.push(
          `${dropped.map((l) => `"${l}"`).join(", ")} wasn't set: Linear takes one label from each label group.`,
        );
    } catch (e) {
      labelWarnings.push(`Labels weren't set: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // Linear requires no "Bearer" prefix on the personal API key.
  const res = await fetch("https://api.linear.app/graphql", {
    method: "POST",
    headers: { authorization: config.apiKey, "content-type": "application/json" },
    body: JSON.stringify({ query: MUTATION, variables }),
  });
  if (!res.ok) {
    throw new TrackerError(`Linear rejected the issue: ${await errorText(res)}`, res.status);
  }
  const data = (await res.json()) as {
    data?: {
      issueCreate?: { success: boolean; issue?: { id: string; identifier: string; url: string } };
    };
    errors?: { message: string }[];
  };
  if (data.errors?.length) {
    throw new TrackerError(`Linear error: ${data.errors.map((e) => e.message).join("; ")}`);
  }
  const issue = data.data?.issueCreate?.issue;
  if (!data.data?.issueCreate?.success || !issue) {
    throw new TrackerError("Linear did not create the issue");
  }
  return {
    url: issue.url,
    id: issue.id,
    key: issue.identifier,
    attachmentWarnings: warnings.length ? warnings : undefined,
    labelWarnings: labelWarnings.length ? labelWarnings : undefined,
  };
}

/** Request a signed URL from Linear, PUT the file to it, return the public asset URL. */
async function uploadFile(
  config: LinearConfig,
  blob: Blob,
  filename: string,
): Promise<string | null> {
  const res = await fetch("https://api.linear.app/graphql", {
    method: "POST",
    headers: { authorization: config.apiKey, "content-type": "application/json" },
    body: JSON.stringify({
      query: FILE_UPLOAD,
      variables: { contentType: blob.type, filename, size: blob.size },
    }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    data?: {
      fileUpload?: {
        success: boolean;
        uploadFile?: {
          uploadUrl: string;
          assetUrl: string;
          headers: { key: string; value: string }[];
        };
      };
    };
  };
  const file = data.data?.fileUpload?.uploadFile;
  if (!data.data?.fileUpload?.success || !file) return null;

  const headers: Record<string, string> = { "content-type": blob.type };
  for (const h of file.headers) headers[h.key] = h.value;
  const put = await fetch(file.uploadUrl, { method: "PUT", headers, body: blob });
  return put.ok ? file.assetUrl : null;
}
