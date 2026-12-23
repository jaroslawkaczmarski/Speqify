import { listGithubLabels, submitGithub } from "./github.js";
import { listGitlabLabels, submitGitlab } from "./gitlab.js";
import { listJiraLabels, submitJira } from "./jira.js";
import { listLinearLabels, submitLinear } from "./linear.js";
import { TrackerError, type SubmitInput, type SubmitResult, type TrackerConfig } from "./types.js";

export * from "./types.js";
export { composeAgentPrompt, composeMarkdown } from "./format.js";
export { composeAdf } from "./adf.js";
export { attachesRecording, attachesScreenshot, extFromMime } from "./media.js";
export { GITHUB_MEDIA_BRANCH } from "./github.js";
export {
  githubLogin,
  githubTokenStale,
  listGithubRepos,
  pollDeviceFlow,
  refreshGithubToken,
  startDeviceFlow,
  type DeviceCode,
  type GithubRepo,
  type GithubToken,
} from "./github-auth.js";
export { MAX_LABELS, pickLabels } from "./labels.js";
export { listProjects, projectId, withProject, type TrackerProject } from "./projects.js";
export { findSimilar, type SimilarIssue } from "./similar.js";

/** The labels the tracker already has, by name, so a draft can stick to them. */
export function listLabels(config: TrackerConfig, signal?: AbortSignal): Promise<string[]> {
  switch (config.kind) {
    case "github":
      return listGithubLabels(config, signal);
    case "jira":
      return listJiraLabels(config, signal);
    case "linear":
      return listLinearLabels(config, signal);
    case "gitlab":
      return listGitlabLabels(config, signal);
    default: {
      const _exhaustive: never = config;
      throw new TrackerError(`Unknown tracker: ${JSON.stringify(_exhaustive)}`);
    }
  }
}

/** Submit a ticket to whichever tracker the config selects. */
export function submitTicket(config: TrackerConfig, input: SubmitInput): Promise<SubmitResult> {
  switch (config.kind) {
    case "github":
      return submitGithub(config, input);
    case "jira":
      return submitJira(config, input);
    case "linear":
      return submitLinear(config, input);
    case "gitlab":
      return submitGitlab(config, input);
    default: {
      const _exhaustive: never = config;
      throw new TrackerError(`Unknown tracker: ${JSON.stringify(_exhaustive)}`);
    }
  }
}
