import type { CaptureContext } from "../capture.js";
import type { Ticket } from "../ticket.js";

export type TrackerKind = "github" | "jira" | "linear" | "gitlab";

export interface GithubConfig {
  kind: "github";
  /** A personal access token, or the user token from "Sign in with GitHub" (`auth: "app"`). */
  token: string;
  owner: string;
  repo: string;
  /** "app": signed in with Speqify's GitHub App (device flow); absent: a personal access token. */
  auth?: "app";
  /** The signed-in GitHub user, shown in Settings. */
  login?: string;
  /** Renews an expiring app token (see github-auth.ts). */
  refreshToken?: string;
  /** When `token` expires, in ms since the epoch. */
  expiresAt?: number;
  /** Commit the screenshot and recording to a branch of the repository and link them from the
   *  issue (GitHub's API has no attachment upload). Off by default: it writes to the repository
   *  and needs a token with Contents: Read and write. */
  uploadMedia?: boolean;
}

export interface JiraConfig {
  kind: "jira";
  /** e.g. "your-team" for your-team.atlassian.net, or a full host. */
  site: string;
  email: string;
  token: string;
  projectKey: string;
  /** The issue type every issue gets, by name. Empty: the project's type that matches the
   *  ticket's (bug, feature, task, improvement). */
  issueType: string;
}

export interface LinearConfig {
  kind: "linear";
  apiKey: string;
  teamId: string;
  /** The team's name, shown instead of its id. */
  teamName?: string;
}

export interface GitlabConfig {
  kind: "gitlab";
  /** Defaults to https://gitlab.com */
  baseUrl?: string;
  token: string;
  /** URL-encoded "group/project" path or numeric id. */
  projectId: string;
}

export type TrackerConfig = GithubConfig | JiraConfig | LinearConfig | GitlabConfig;

export interface SubmitResult {
  /** Web URL of the created issue. */
  url: string;
  /** Tracker-native id. */
  id: string;
  /** Human key where applicable (e.g. "PROJ-123", "#42"). */
  key?: string;
  /** Non-fatal warnings — e.g. a screenshot/recording upload failed after the issue was created. */
  attachmentWarnings?: string[];
  /** What the tracker couldn't set (labels). The issue and its attachments are fine. */
  labelWarnings?: string[];
}

export interface SubmitInput {
  ticket: Ticket;
  context?: CaptureContext;
  /** The recorded screen+voice webm, attached where the tracker supports uploads. */
  video?: Blob | null;
  /**
   * Stops the submit. Before the issue is created, it is then never created and the submit
   * rejects with the signal's reason. Once the request to create it has left there is no way
   * back: the submit resolves with the issue, only without the attachments not yet uploaded.
   */
  signal?: AbortSignal;
  /** The issue exists now; attachments may still be uploading. */
  onCreated?: (issue: SubmitResult) => void;
}

export class TrackerError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "TrackerError";
  }
}
