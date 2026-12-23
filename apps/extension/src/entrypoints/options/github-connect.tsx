import { useCallback, useEffect, useId, useRef, useState } from "react";
import { browser } from "#imports";
import { Icons, Trackers } from "@speqify/ui";
import {
  GITHUB_MEDIA_BRANCH,
  githubLogin,
  listProjects,
  pollDeviceFlow,
  projectId,
  startDeviceFlow,
  withProject,
  type DeviceCode,
  type GithubConfig,
  type TrackerProject,
} from "@speqify/core";
import {
  GITHUB_APP,
  GITHUB_APP_INSTALL_URL,
  freshTracker,
  githubSignInAvailable,
  withLatestToken,
} from "@/lib/github-app";
import { ProjectPicker } from "@/panel/ProjectPicker";
import { Label } from "./ui";

type Auth = Pick<GithubConfig, "token" | "auth" | "login" | "refreshToken" | "expiresAt">;

/** Connect GitHub Issues: sign in with GitHub (or paste a personal access token), then pick the
 *  repository from a list. */
export function GithubConnect({
  initial,
  onSave,
  onCancel,
}: {
  initial?: GithubConfig;
  onSave: (cfg: GithubConfig) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [auth, setAuth] = useState<Auth | null>(() =>
    initial
      ? {
          token: initial.token,
          auth: initial.auth,
          login: initial.login,
          refreshToken: initial.refreshToken,
          expiresAt: initial.expiresAt,
        }
      : null,
  );
  const [repo, setRepo] = useState<TrackerProject | null>(() => {
    if (!initial) return null;
    const id = projectId(initial);
    return { id, name: id };
  });
  const [uploadMedia, setUploadMedia] = useState(Boolean(initial?.uploadMedia));
  const [usePat, setUsePat] = useState(
    // Sign-in first, unless the saved connection uses a token.
    () => !githubSignInAvailable || (initial !== undefined && initial.auth !== "app"),
  );
  const [patDraft, setPatDraft] = useState("");
  const authRef = useRef(auth);
  authRef.current = auth;

  // Read the list again only for another sign-in or token, not for a renewed app token.
  const authKey = auth ? (auth.auth === "app" ? `app:${auth.login}` : `pat:${auth.token}`) : "";
  const load = useCallback(async () => {
    const a = authRef.current;
    if (!a) return [];
    // An app token renews itself here too, so a Settings page left open stays signed in.
    const fresh = (await freshTracker({
      kind: "github",
      owner: "",
      repo: "",
      ...a,
    })) as GithubConfig;
    if (fresh.token !== a.token) setAuth({ ...a, ...fresh });
    return listProjects(fresh);
  }, [authKey]);

  const cfg: GithubConfig | null =
    auth && repo
      ? withProject<GithubConfig>(
          {
            kind: "github",
            owner: "",
            repo: "",
            token: auth.token,
            ...(auth.auth === "app"
              ? {
                  auth: "app" as const,
                  login: auth.login,
                  refreshToken: auth.refreshToken,
                  expiresAt: auth.expiresAt,
                }
              : {}),
            ...(uploadMedia ? { uploadMedia: true } : {}),
          },
          repo,
        )
      : null;

  return (
    <div
      style={{
        marginTop: 24,
        padding: 22,
        background: "var(--sp-surface)",
        border: "1px solid var(--sp-border)",
        borderRadius: 14,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 17 }}>
        <Trackers.GitHub size={26} />
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 650 }}>Connect GitHub Issues</h2>
      </div>

      {auth ? (
        <>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              fontSize: 14,
              marginBottom: 14,
            }}
          >
            <span className="sp-chip sp-chip-success">
              <Icons.Check size={12} stroke={2.4} />{" "}
              {auth.auth === "app"
                ? `Signed in as ${auth.login ?? "you"}`
                : "Personal access token"}
            </span>
            <button
              type="button"
              className="sp-btn sp-btn-ghost sp-btn-sm"
              onClick={() => {
                setAuth(null);
                setRepo(null);
                setPatDraft("");
              }}
            >
              {auth.auth === "app" ? "Sign out" : "Change token"}
            </button>
          </div>
          <Label id={`${id}-repo`}>Repository</Label>
          <div
            style={{ fontSize: 13, color: "var(--sp-text-3)", marginBottom: 8, lineHeight: 1.4 }}
          >
            New issues go here. You can switch to another repository on the panel's review screen
            too.
          </div>
          <ProjectPicker
            kind="github"
            load={load}
            value={repo}
            onPick={setRepo}
            installUrl={auth.auth === "app" ? GITHUB_APP_INSTALL_URL : undefined}
          />
          <div style={{ marginTop: 16 }}>
            <label
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 8,
                fontSize: 14,
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                style={{ marginTop: 3 }}
                aria-describedby={`${id}-media-hint`}
                checked={uploadMedia}
                onChange={(e) => setUploadMedia(e.target.checked)}
              />
              <span>
                Attach screenshots and recordings by committing them to the "{GITHUB_MEDIA_BRANCH}"
                branch
              </span>
            </label>
            <div
              id={`${id}-media-hint`}
              style={{ fontSize: 13, color: "var(--sp-text-4)", marginTop: 5, paddingLeft: 24 }}
            >
              GitHub's API can't attach files to an issue, so Speqify commits them to a branch of
              this repository and links them from the issue. Anyone who can read the repository can
              open them (everyone, in a public repository), and they stay after the issue is closed.
              {auth.auth !== "app" && " The token needs Contents: Read and write."}
            </div>
          </div>
        </>
      ) : (
        <>
          {githubSignInAvailable && !usePat && (
            <SignIn
              onSignedIn={(a) => {
                setAuth(a);
                setRepo(null);
              }}
            />
          )}
          {usePat ? (
            <div>
              <Label htmlFor={`${id}-pat`}>Personal access token</Label>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  id={`${id}-pat`}
                  className="sp-input"
                  type="password"
                  aria-describedby={`${id}-pat-hint`}
                  value={patDraft}
                  onChange={(e) => setPatDraft(e.target.value)}
                  style={{ flex: 1 }}
                />
                <button
                  type="button"
                  className="sp-btn sp-btn-secondary"
                  disabled={!patDraft.trim()}
                  onClick={() => setAuth({ token: patDraft.trim() })}
                >
                  Continue
                </button>
              </div>
              <div
                id={`${id}-pat-hint`}
                style={{ fontSize: 13, color: "var(--sp-text-4)", marginTop: 5 }}
              >
                Fine-grained token with Issues: Read and write on the repositories you want
                (attachments also need Contents: Read and write).
              </div>
              {githubSignInAvailable && (
                <button type="button" style={LINK_BUTTON} onClick={() => setUsePat(false)}>
                  Sign in with GitHub instead
                </button>
              )}
            </div>
          ) : (
            <button type="button" style={LINK_BUTTON} onClick={() => setUsePat(true)}>
              Use a personal access token instead
            </button>
          )}
        </>
      )}

      <div style={{ display: "flex", gap: 10, marginTop: 19 }}>
        <button className="sp-btn sp-btn-secondary" onClick={onCancel}>
          Cancel
        </button>
        <button
          className="sp-btn sp-btn-primary"
          disabled={!cfg}
          onClick={() => cfg && void withLatestToken(cfg).then(onSave)}
        >
          <Icons.Check size={16} /> Save &amp; connect
        </button>
      </div>
    </div>
  );
}

const LINK_BUTTON = {
  marginTop: 12,
  background: "none",
  border: "none",
  padding: 0,
  font: "inherit",
  fontSize: 14,
  color: "var(--sp-indigo-600, #4F46E5)",
  textDecoration: "underline",
  cursor: "pointer",
} as const;

/** The device flow: GitHub shows a code, the user enters it on github.com, Speqify waits. */
function SignIn({ onSignedIn }: { onSignedIn: (a: Auth) => void }) {
  const [code, setCode] = useState<DeviceCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const start = async () => {
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const c = await startDeviceFlow(GITHUB_APP.clientId, ctrl.signal);
      setCode(c);
      await navigator.clipboard.writeText(c.userCode).then(
        () => setCopied(true),
        () => {},
      );
      void browser.tabs.create({ url: c.verificationUri });
      const tok = await pollDeviceFlow(GITHUB_APP.clientId, c, ctrl.signal);
      const login = await githubLogin(tok.token, ctrl.signal);
      onSignedIn({ ...tok, auth: "app", login });
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setError(e instanceof Error ? e.message : String(e));
      setCode(null);
    } finally {
      if (abort.current === ctrl) setBusy(false);
    }
  };

  if (code)
    return (
      <div
        style={{
          padding: 16,
          borderRadius: 12,
          background: "var(--sp-surface-2)",
          border: "1px solid var(--sp-border)",
        }}
      >
        <div style={{ fontSize: 14, marginBottom: 8 }}>
          On the GitHub page that just opened, enter this code and approve Speqify:
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <code
            style={{ fontSize: 24, fontWeight: 700, letterSpacing: "0.12em" }}
            aria-label={`Code ${code.userCode.split("").join(" ")}`}
          >
            {code.userCode}
          </code>
          <button
            type="button"
            className="sp-btn sp-btn-secondary sp-btn-sm"
            onClick={() =>
              void navigator.clipboard.writeText(code.userCode).then(() => setCopied(true))
            }
          >
            <Icons.Copy size={14} /> {copied ? "Copied" : "Copy code"}
          </button>
          <a
            className="sp-btn sp-btn-ghost sp-btn-sm"
            href={code.verificationUri}
            target="_blank"
            rel="noreferrer"
          >
            <Icons.External size={14} /> Open GitHub again
          </a>
        </div>
        <div role="status" style={{ fontSize: 13, color: "var(--sp-text-3)", marginTop: 10 }}>
          Waiting for GitHub… This page carries on by itself once you approve.
        </div>
        <button
          type="button"
          className="sp-btn sp-btn-ghost sp-btn-sm"
          style={{ marginTop: 8 }}
          onClick={() => {
            abort.current?.abort();
            setCode(null);
            setBusy(false);
          }}
        >
          Cancel sign-in
        </button>
      </div>
    );

  return (
    <div>
      <button type="button" className="sp-btn sp-btn-primary" onClick={start} disabled={busy}>
        <Trackers.GitHub size={16} /> Sign in with GitHub
      </button>
      <div style={{ fontSize: 13, color: "var(--sp-text-3)", marginTop: 8, lineHeight: 1.45 }}>
        GitHub shows you a code to confirm, then you choose which repositories Speqify may use.
        Speqify gets access to issues on those repositories only (and to their files, for the
        optional attachments). The sign-in stays in this browser.
      </div>
      {error && (
        <div role="alert" style={{ fontSize: 13, color: "var(--sp-danger)", marginTop: 8 }}>
          {error}
        </div>
      )}
    </div>
  );
}
