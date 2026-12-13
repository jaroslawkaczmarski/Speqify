import { composeMarkdown } from "./format.js";
import { MAX_LABELS } from "./labels.js";
import { dataUrlToBlob, errorText, recordingName, screenshotName } from "./media.js";
import { TrackerError, type GithubConfig, type SubmitInput, type SubmitResult } from "./types.js";

/** The branch that holds screenshots and recordings when `uploadMedia` is on. GitHub's API has
 *  no upload for issue attachments (only its web UI does), so the files are committed instead. */
export const GITHUB_MEDIA_BRANCH = "speqify-attachments";

/** GitHub blocks files over 100 MB in a repository. */
const MAX_FILE_BYTES = 100 * 1024 * 1024;

export async function submitGithub(
  config: GithubConfig,
  input: SubmitInput,
): Promise<SubmitResult> {
  const body = composeMarkdown(input.ticket, input.context);
  const res = await api(config, "/issues", "POST", {
    title: input.ticket.title,
    body,
    labels: input.ticket.labels,
  });
  if (!res.ok) {
    throw new TrackerError(`GitHub rejected the issue: ${await errorText(res)}`, res.status);
  }
  const data = (await res.json()) as { id: number; number: number; html_url: string };
  // Only once the issue exists, commit the screenshot + recording and link them from it: files
  // committed for an issue that then failed would sit in the repository with nothing pointing
  // to them (readable by anyone, in a public repository).
  const warnings = config.uploadMedia ? await attachMedia(config, input, data.number, body) : [];
  return {
    url: data.html_url,
    id: String(data.id),
    key: `#${data.number}`,
    attachmentWarnings: warnings.length ? warnings : undefined,
  };
}

/** Commit the capture's files to `GITHUB_MEDIA_BRANCH` and add their links to the issue.
 *  Returns what couldn't be attached. */
async function attachMedia(
  config: GithubConfig,
  input: SubmitInput,
  issue: number,
  body: string,
): Promise<string[]> {
  const warnings: string[] = [];
  const files: MediaFile[] = [];
  const shot = input.context?.screenshot;
  if (shot) {
    const blob = dataUrlToBlob(shot);
    files.push({ role: "screenshot", name: screenshotName(blob.type), blob });
  }
  if (input.video) {
    if (input.video.size > MAX_FILE_BYTES) {
      warnings.push(
        "The screen recording wasn't attached: it is over 100 MB, more than GitHub takes for a file in a repository.",
      );
    } else {
      files.push({ role: "recording", name: recordingName(input.video.type), blob: input.video });
    }
  }
  if (!files.length) return warnings;
  try {
    const links = await commitMedia(config, files, issue, input.ticket.title);
    let withMedia = body;
    for (const f of files) {
      const link = links.get(f);
      if (!link) continue;
      withMedia +=
        f.role === "screenshot"
          ? `\n\n## Screenshot\n![Screenshot](${link.raw})`
          : `\n\n## Screen recording\n[${f.name}](${link.page})`;
    }
    const patched = await api(config, `/issues/${issue}`, "PATCH", { body: withMedia });
    if (!patched.ok) {
      warnings.push(
        `The screenshot and recording are on the ${GITHUB_MEDIA_BRANCH} branch, but GitHub didn't let Speqify link them from the issue: ${await errorText(patched)}`,
      );
    }
  } catch (e) {
    warnings.push(e instanceof Error ? e.message : String(e));
  }
  return warnings;
}

interface MediaFile {
  role: "screenshot" | "recording";
  name: string;
  blob: Blob;
}

/** The repository's labels, by name. */
export async function listGithubLabels(
  config: GithubConfig,
  signal?: AbortSignal,
): Promise<string[]> {
  const names: string[] = [];
  for (let page = 1; names.length < MAX_LABELS; page++) {
    const res = await api(config, `/labels?per_page=100&page=${page}`, "GET", undefined, signal);
    if (!res.ok)
      throw new TrackerError(`GitHub didn't list the labels: ${await errorText(res)}`, res.status);
    const batch = (await res.json()) as { name: string }[];
    names.push(...batch.map((l) => l.name));
    if (batch.length < 100) break;
  }
  return names;
}

function api(
  config: GithubConfig,
  path: string,
  method = "GET",
  json?: unknown,
  signal?: AbortSignal,
): Promise<Response> {
  return fetch(
    `https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}${path}`,
    {
      method,
      signal,
      // GitHub sends `Cache-Control: private, max-age=60`: a cached branch head would make the
      // next attachment commit build on a stale parent and fail.
      cache: "no-store",
      headers: {
        authorization: `Bearer ${config.token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        ...(json === undefined ? {} : { "content-type": "application/json" }),
      },
      body: json === undefined ? undefined : JSON.stringify(json),
    },
  );
}

/** Why committing failed: a hint the user can act on, then GitHub's own answer. */
async function uploadError(res: Response): Promise<Error> {
  const hint =
    res.status === 403 || res.status === 404
      ? " Check that the token has Contents: Read and write (fine-grained token) or the repo scope (classic token), or turn off attachments in Settings."
      : res.status === 409
        ? " An empty repository can't take them: push a first commit."
        : "";
  return new Error(
    `The screenshot and recording weren't attached.${hint} GitHub said: ${await errorText(res)}`,
  );
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw await uploadError(res);
  return (await res.json()) as T;
}

/** Commit the files to `GITHUB_MEDIA_BRANCH` in one commit (creating the branch on first use,
 *  with no history shared with the code) and return each file's links. */
async function commitMedia(
  config: GithubConfig,
  files: MediaFile[],
  issue: number,
  title: string,
): Promise<Map<MediaFile, { raw: string; page: string }>> {
  const folder = `${new Date().toISOString().slice(0, 10)}-${randomId()}`;
  const entries = await Promise.all(
    files.map(async (f) => {
      const blob = await json<{ sha: string }>(
        await api(config, "/git/blobs", "POST", {
          content: await base64(f.blob),
          encoding: "base64",
        }),
      );
      return { file: f, path: `${folder}/${f.name}`, sha: blob.sha };
    }),
  );

  // The branch head moves if someone else commits at the same time: then build on the new head.
  for (let attempt = 0; ; attempt++) {
    const ref = await api(config, `/git/ref/heads/${GITHUB_MEDIA_BRANCH}`);
    if (!ref.ok && ref.status !== 404) throw await uploadError(ref);
    const parent = ref.ok ? ((await ref.json()).object.sha as string) : null;
    const baseTree = parent
      ? (await json<{ tree: { sha: string } }>(await api(config, `/git/commits/${parent}`))).tree
          .sha
      : undefined;
    const tree = await json<{ sha: string }>(
      await api(config, "/git/trees", "POST", {
        ...(baseTree ? { base_tree: baseTree } : {}),
        tree: entries.map((e) => ({ path: e.path, mode: "100644", type: "blob", sha: e.sha })),
      }),
    );
    const commit = await json<{ sha: string }>(
      await api(config, "/git/commits", "POST", {
        message: `Speqify attachments for #${issue}: ${title}`.slice(0, 120),
        tree: tree.sha,
        parents: parent ? [parent] : [],
      }),
    );
    const moved = parent
      ? await api(config, `/git/refs/heads/${GITHUB_MEDIA_BRANCH}`, "PATCH", {
          sha: commit.sha,
          force: false,
        })
      : await api(config, "/git/refs", "POST", {
          ref: `refs/heads/${GITHUB_MEDIA_BRANCH}`,
          sha: commit.sha,
        });
    if (moved.ok) break;
    // 422: the head moved (or the branch appeared) since we read it.
    if (moved.status !== 422 || attempt >= 2) throw await uploadError(moved);
  }

  const repoUrl = `https://github.com/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}`;
  const links = new Map<MediaFile, { raw: string; page: string }>();
  for (const e of entries) {
    const page = `${repoUrl}/blob/${GITHUB_MEDIA_BRANCH}/${e.path.split("/").map(encodeURIComponent).join("/")}`;
    // `?raw=true` on github.com, not raw.githubusercontent.com: it also renders for people who
    // can see a private repository.
    links.set(e.file, { raw: `${page}?raw=true`, page });
  }
  return links;
}

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function base64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}
