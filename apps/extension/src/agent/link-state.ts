// The side panel holds the link to the user's agent; Settings only shows it. The panel publishes
// the link's state to storage.session (cleared when the browser closes) while it is open, and
// refreshes it every few seconds, so a state older than that means the panel is closed.
import { useEffect, useState } from "react";
import { browser } from "#imports";
import type { AgentLinkState } from "./channel";

export interface PublishedLink {
  link: AgentLinkState;
  /** Captures waiting for the agent. */
  waiting: number;
  /** When the panel last published: older than STALE_MS means the panel is closed. */
  at: number;
}

const KEY = "speqify-agent-link";
export const PUBLISH_EVERY_MS = 5000;
const STALE_MS = PUBLISH_EVERY_MS * 3;

type SessionArea = {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
};
const session = (): SessionArea | undefined =>
  (browser.storage as unknown as { session?: SessionArea }).session;

/** Called by the panel on every change and every PUBLISH_EVERY_MS while it is open. */
export async function publishLink(link: AgentLinkState, waiting: number): Promise<void> {
  try {
    await session()?.set({ [KEY]: { link, waiting, at: Date.now() } satisfies PublishedLink });
  } catch {
    /* not running as an extension */
  }
}

/** Called by the panel when it closes, so Settings says so at once. */
export async function clearLink(): Promise<void> {
  try {
    await session()?.remove(KEY);
  } catch {
    /* not running as an extension */
  }
}

/** The panel's link as Settings sees it: null while the panel is closed. */
export function useAgentLink(): PublishedLink | null {
  const [value, setValue] = useState<PublishedLink | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let alive = true;
    void session()
      ?.get(KEY)
      .then((r) => alive && setValue((r[KEY] as PublishedLink | undefined) ?? null))
      .catch(() => {});
    const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === "session" && KEY in changes)
        setValue((changes[KEY]?.newValue as PublishedLink | undefined) ?? null);
    };
    browser.storage.onChanged.addListener(onChanged);
    const tick = setInterval(() => setNow(Date.now()), PUBLISH_EVERY_MS);
    return () => {
      alive = false;
      browser.storage.onChanged.removeListener(onChanged);
      clearInterval(tick);
    };
  }, []);
  return value && now - value.at < STALE_MS ? value : null;
}
