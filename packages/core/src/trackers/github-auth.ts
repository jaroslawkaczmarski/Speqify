import { errorText } from "./media.js";
import { TrackerError, type GithubConfig } from "./types.js";

/** Signing in to GitHub without a backend: the device flow needs only the app's public client
 *  id (no client secret), and so does refreshing a token it issued. A GitHub App's user token
 *  reaches only the repositories the app is installed on that the user can also reach. */

const LOGIN = "https://github.com/login";
const API = "https://api.github.com";
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
/** Renew a token this long before GitHub says it expires. */
const RENEW_MARGIN_MS = 5 * 60_000;

export interface DeviceCode {
  deviceCode: string;
  /** What the user types at `verificationUri`, e.g. "WDJB-MJHT". */
  userCode: string;
  verificationUri: string;
  /** When the code stops working (ms since the epoch). */
  expiresAt: number;
  /** The least time between two polls, in seconds. */
  interval: number;
}

/** A user token, as GitHub hands it out. `refreshToken`/`expiresAt` are absent when the app
 *  issues tokens that don't expire. */
export interface GithubToken {
  token: string;
  refreshToken?: string;
  expiresAt?: number;
}

export interface GithubRepo {
  owner: string;
  repo: string;
  private: boolean;
}

/** Step 1: ask GitHub for a code the user enters on github.com. */
export async function startDeviceFlow(clientId: string, signal?: AbortSignal): Promise<DeviceCode> {
  const data = await post<{
    device_code: string;
    user_code: string;
    verification_uri: string;
    expires_in: number;
    interval?: number;
  }>("/device/code", { client_id: clientId }, signal);
  return {
    deviceCode: data.device_code,
    userCode: data.user_code,
    verificationUri: data.verification_uri,
    expiresAt: Date.now() + data.expires_in * 1000,
    interval: data.interval ?? 5,
  };
}

/** Step 2: wait until the user has entered the code and approved Speqify (or turned it down,
 *  or let the code expire). Polls no faster than GitHub allows. */
export async function pollDeviceFlow(
  clientId: string,
  code: DeviceCode,
  signal?: AbortSignal,
  sleep: (ms: number) => Promise<void> = wait,
): Promise<GithubToken> {
  let interval = code.interval;
  for (;;) {
    await sleep(interval * 1000);
    if (signal?.aborted) throw new DOMException("Sign-in cancelled", "AbortError");
    const data = await post<TokenReply & { interval?: number }>(
      "/oauth/access_token",
      { client_id: clientId, device_code: code.deviceCode, grant_type: DEVICE_GRANT },
      signal,
    );
    switch (data.error) {
      case undefined:
        return toToken(data);
      case "authorization_pending":
        if (Date.now() > code.expiresAt)
          throw new TrackerError("The code expired before it was entered. Start again.");
        continue;
      case "slow_down":
        // GitHub adds five seconds and says the new interval.
        interval = data.interval ?? interval + 5;
        continue;
      case "expired_token":
        throw new TrackerError("The code expired before it was entered. Start again.");
      case "access_denied":
        throw new TrackerError("GitHub sign-in was cancelled.");
      default:
        throw new TrackerError(
          `GitHub didn't sign you in: ${data.error_description ?? data.error}`,
        );
    }
  }
}

/** Whether the token runs out within a few minutes and has a way to be renewed. */
export function githubTokenStale(config: GithubConfig, now = Date.now()): boolean {
  return Boolean(
    config.refreshToken && config.expiresAt && config.expiresAt - now < RENEW_MARGIN_MS,
  );
}

/** Trade the refresh token for a new pair. The old refresh token stops working. */
export async function refreshGithubToken(
  clientId: string,
  refreshToken: string,
  signal?: AbortSignal,
): Promise<GithubToken> {
  const data = await post<TokenReply>(
    "/oauth/access_token",
    { client_id: clientId, grant_type: "refresh_token", refresh_token: refreshToken },
    signal,
  );
  if (data.error)
    throw new TrackerError(
      "Your GitHub sign-in has expired. Sign in again in Settings → Integrations.",
      401,
    );
  return toToken(data);
}

/** The signed-in user's login. */
export async function githubLogin(token: string, signal?: AbortSignal): Promise<string> {
  const res = await get(token, "/user", signal);
  return ((await res.json()) as { login: string }).login;
}

/** Repositories Speqify can create issues in, most recently pushed first. With a GitHub App
 *  sign-in these are the ones the app is installed on; with a personal access token, the ones
 *  the token reaches. Archived repositories and those with issues turned off are left out. */
export async function listGithubRepos(
  config: Pick<GithubConfig, "token" | "auth">,
  signal?: AbortSignal,
): Promise<GithubRepo[]> {
  const raw: RawRepo[] = [];
  if (config.auth === "app") {
    const inst = await pages<{ id: number }>(
      config.token,
      "/user/installations",
      (b) => (b as { installations: { id: number }[] }).installations,
      signal,
    );
    for (const i of inst) {
      raw.push(
        ...(await pages<RawRepo>(
          config.token,
          `/user/installations/${i.id}/repositories`,
          (b) => (b as { repositories: RawRepo[] }).repositories,
          signal,
        )),
      );
    }
  } else {
    raw.push(
      ...(await pages<RawRepo>(
        config.token,
        "/user/repos?sort=pushed",
        (b) => b as RawRepo[],
        signal,
      )),
    );
  }
  // A repository can come from two installations (the user's and an organisation's).
  const unique = new Map(raw.map((r) => [r.full_name.toLowerCase(), r]));
  return [...unique.values()]
    .filter((r) => !r.archived && r.has_issues !== false)
    .sort((a, b) => (b.pushed_at ?? "").localeCompare(a.pushed_at ?? ""))
    .map((r) => ({ owner: r.owner.login, repo: r.name, private: r.private }));
}

interface RawRepo {
  name: string;
  full_name: string;
  owner: { login: string };
  private: boolean;
  archived?: boolean;
  has_issues?: boolean;
  pushed_at?: string | null;
}

interface TokenReply {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  error?: string;
  error_description?: string;
}

function toToken(data: TokenReply): GithubToken {
  if (!data.access_token) throw new TrackerError("GitHub didn't send a token.");
  return {
    token: data.access_token,
    ...(data.refresh_token ? { refreshToken: data.refresh_token } : {}),
    ...(data.expires_in ? { expiresAt: Date.now() + data.expires_in * 1000 } : {}),
  };
}

/** github.com/login answers errors as HTTP 200 with an `error` field. */
async function post<T>(
  path: string,
  body: Record<string, string>,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(`${LOGIN}${path}`, {
    method: "POST",
    signal,
    cache: "no-store",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new TrackerError(`GitHub sign-in failed: ${await errorText(res)}`, res.status);
  return (await res.json()) as T;
}

async function get(token: string, path: string, signal?: AbortSignal): Promise<Response> {
  const res = await fetch(`${API}${path}`, {
    signal,
    cache: "no-store",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
    },
  });
  if (!res.ok)
    throw new TrackerError(
      res.status === 401
        ? "GitHub didn't accept the sign-in or token."
        : `GitHub didn't list the repositories: ${await errorText(res)}`,
      res.status,
    );
  return res;
}

/** Up to 1,000 items of a paged list. */
async function pages<T>(
  token: string,
  path: string,
  items: (body: unknown) => T[],
  signal?: AbortSignal,
): Promise<T[]> {
  const all: T[] = [];
  const sep = path.includes("?") ? "&" : "?";
  for (let page = 1; page <= 10; page++) {
    const batch = items(
      await (await get(token, `${path}${sep}per_page=100&page=${page}`, signal)).json(),
    );
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
