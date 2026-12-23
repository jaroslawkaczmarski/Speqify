import { useCallback, useEffect, useState } from "react";
import { listDrafts, type DraftRecord } from "@/panel/drafts-db";

/** The captures saved on this device, and how to read them again after a change. One still being
 *  recorded isn't listed. */
export function useDrafts(): { drafts: DraftRecord[]; refresh: () => void } {
  const [drafts, setDrafts] = useState<DraftRecord[]>([]);
  const refresh = useCallback(() => {
    listDrafts().then(
      (all) => setDrafts(all.filter((d) => !d.recording)),
      (e: unknown) => console.warn("[speqify] Couldn't read the saved captures", e),
    );
  }, []);
  useEffect(refresh, [refresh]);
  return { drafts, refresh };
}
