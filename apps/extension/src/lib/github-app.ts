import {
  githubTokenStale,
  refreshGithubToken,
  type GithubConfig,
  type TrackerConfig,
} from "@speqify/core";
import { useSettings } from "@/store";

/** Speqify's GitHub App, for "Sign in with GitHub" (device flow, no client secret). Its user
 *  tokens reach only the repositories the user installed the app on. */
export const GITHUB_APP = {
  clientId: "Iv23li1FadHLAZUD392m",
  slug: "speqify",
};

/** Where the user picks the repositories the app may use. */
export const GITHUB_APP_INSTALL_URL = `https://github.com/apps/${GITHUB_APP.slug}/installations/new`;

export const githubSignInAvailable = Boolean(GITHUB_APP.clientId);

/** The tracker with a GitHub sign-in token that is good for a while yet. Renews an app token
 *  that is about to expire and saves the new one. A refresh token works once, so the panel and
 *  the Settings page take turns (Web Locks) and the second one reuses what the first saved. */
export async function freshTracker(tracker: TrackerConfig): Promise<TrackerConfig> {
  if (tracker.kind !== "github" || !githubTokenStale(tracker)) return tracker;
  const renew = async (): Promise<GithubConfig> => {
    await useSettings.persist.rehydrate();
    const saved = useSettings.getState().tracker;
    const own =
      saved?.kind === "github" && saved.auth === "app" && saved.login === tracker.login
        ? saved
        : null;
    if (own && !githubTokenStale(own)) return { ...tracker, ...tokenOf(own) };
    const from = own ?? tracker;
    const next = await refreshGithubToken(GITHUB_APP.clientId, from.refreshToken!);
    const renewed = { ...tokenOf(from), ...next };
    if (own) useSettings.getState().setTracker({ ...own, ...renewed });
    return { ...tracker, ...renewed };
  };
  return typeof navigator !== "undefined" && navigator.locks
    ? navigator.locks.request("speqify-github-token", renew)
    : renew();
}

function tokenOf(c: GithubConfig): Pick<GithubConfig, "token" | "refreshToken" | "expiresAt"> {
  return { token: c.token, refreshToken: c.refreshToken, expiresAt: c.expiresAt };
}
