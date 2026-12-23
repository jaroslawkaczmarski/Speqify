import type { CaptureContext, Ticket } from "@speqify/core";

// Captures kept on this device: the ones saved for later, the one being worked on (saved as it
// happens, so closing the panel loses nothing), and the agent's queue. They live in IndexedDB,
// not chrome.storage, because the recorded video is too large for chrome.storage.local.

/** Where a capture queued for the user's AI agent stands (docs/design/agent-mode/spec.md, 5.1). */
export type QueueState =
  | "transcribing"
  | "needsVoice"
  | "waiting"
  | "writing"
  | "ready"
  | "creating"
  | "created"
  | "failed";

export interface QueueItem {
  state: QueueState;
  /** The agent that wrote the draft, as it names itself ("Claude Code"). */
  agent?: string;
  /** What went wrong, for "failed". */
  failure?: "agent" | "invalid" | "transcribe" | "create";
  reason?: string;
  issueKey?: string;
  issueUrl?: string;
  /** Kept back while the user types a note for it on the end-of-capture screen. */
  held?: boolean;
}

/** The issue a capture was already filed as. */
export interface FiledIssue {
  key: string;
  url: string;
}

/** A capture the user can resume later. */
export interface DraftRecord {
  id: string;
  createdAt: number;
  title: string;
  ticket: Ticket;
  context?: CaptureContext;
  transcript: string;
  /** The recorded screen+voice webm, if any. */
  video: Blob | null;
  /** Set while the capture is in the agent's queue; plain saved drafts have none. */
  queue?: QueueItem;
  /** A screenshot's voice note, kept until it is transcribed (a recording's sound is in `video`). */
  audio?: Blob | null;
  /** The language Whisper heard in the note. */
  noteLang?: string;
  /** When the recording started and how long it ran, to take frames at the steps' moments. */
  recordedAt?: number;
  durationMs?: number;
  /** Saved by Speqify while the user works on it, not by "Save for later". */
  autosaved?: boolean;
  /** Its voice note hasn't been transcribed and drafted yet (the panel closed before that). */
  undrafted?: boolean;
  /** Being recorded right now: the video is still in pieces (see `appendPiece`). */
  recording?: boolean;
  /** What its pieces on disk are, when they were never joined: the panel closed while recording.
   *  Only this file looks at it; `video` or `audio` holds the joined file. */
  inPieces?: "video" | "audio";
  /** Its issue was created, but the capture is kept (a recording that couldn't be attached, or
   *  the panel closed before it finished). */
  filed?: FiledIssue;
}

const DB_NAME = "speqify";
/** Everything about a capture except its sound and video. */
const DRAFTS = "drafts";
/** A capture's sound and video, apart from the rest so that saving an edited title doesn't
 *  write a long recording to disk again. (Captures saved by 0.7 and earlier have them inline
 *  until their media next changes.) */
const MEDIA = "media";
/** A recording in progress, a second or so at a time. */
const PIECES = "pieces";
const VERSION = 2;

interface MediaRow {
  id: string;
  video: Blob | null;
  audio: Blob | null;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DRAFTS)) db.createObjectStore(DRAFTS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(MEDIA)) db.createObjectStore(MEDIA, { keyPath: "id" });
      if (!db.objectStoreNames.contains(PIECES))
        db.createObjectStore(PIECES, { keyPath: ["id", "n"] });
    };
    req.onsuccess = () => {
      // Let a newer version of the extension upgrade the database.
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
}

type Stores = Record<"drafts" | "media" | "pieces", IDBObjectStore>;

/** Run `fn` in one transaction over every store. Resolves to what `fn` last handed to `done`,
 *  and only once the browser has committed the transaction: a request can succeed and its
 *  transaction still fail (no space left). */
async function tx<T>(
  mode: IDBTransactionMode,
  fn: (stores: Stores, done: (value: T) => void) => void,
): Promise<T | undefined> {
  const db = await openDb();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const t = db.transaction([DRAFTS, MEDIA, PIECES], mode);
      let result: T | undefined;
      t.oncomplete = () => resolve(result);
      t.onabort = () => reject(t.error ?? new Error("Couldn't save the capture"));
      fn(
        {
          drafts: t.objectStore(DRAFTS),
          media: t.objectStore(MEDIA),
          pieces: t.objectStore(PIECES),
        },
        (value) => {
          result = value;
        },
      );
    });
  } finally {
    db.close();
  }
}

const join = (row: DraftRecord, media: MediaRow | undefined): DraftRecord => ({
  ...row,
  video: media ? media.video : (row.video ?? null),
  audio: media ? media.audio : (row.audio ?? null),
});

interface PieceRow {
  id: string;
  n: number;
  piece: Blob;
}

const piecesOf = (id: string) => IDBKeyRange.bound([id, 0], [id, Infinity]);

/** Hand over the capture with its sound and video; `row` as it was read in this transaction. */
function withMedia(
  s: Stores,
  row: DraftRecord,
  media: MediaRow | undefined,
  got: (rec: DraftRecord) => void,
) {
  const kind = row.inPieces;
  if (!kind) return got(join(row, media));
  const req = s.pieces.getAll(piecesOf(row.id)) as IDBRequest<PieceRow[]>;
  req.onsuccess = () => {
    const pieces = req.result.map((p) => p.piece);
    const file = pieces[0] ? new Blob(pieces, { type: pieces[0].type }) : null;
    got({ ...row, video: null, audio: null, [kind]: file });
  };
}

function put(s: Stores, rec: DraftRecord, mediaChanged: boolean) {
  const row = { ...rec, video: null, audio: null };
  if (mediaChanged) delete row.inPieces; // from here on, it's in `media`
  s.drafts.put(row);
  if (!mediaChanged) return;
  if (!rec.recording) s.pieces.delete(piecesOf(rec.id)); // saved whole
  if (rec.video || rec.audio)
    s.media.put({
      id: rec.id,
      video: rec.video,
      audio: rec.audio ?? null,
    } satisfies MediaRow);
  else s.media.delete(rec.id);
}

export function newDraftId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `d_${Date.now()}_${Math.round(Math.random() * 1e9)}`;
}

export async function saveDraft(rec: DraftRecord): Promise<void> {
  await tx("readwrite", (s) => put(s, rec, true));
}

/**
 * Change a saved capture as it is now: read and write in one transaction, so two panels (or a
 * panel and the agent) can't overwrite each other's changes. `fn` runs inside the transaction,
 * so it can't await anything; it returns null to leave the capture alone. Resolves to what was
 * saved, or null when nothing was (deleted meanwhile, or `fn` declined).
 */
export async function updateDraft(
  id: string,
  fn: (d: DraftRecord) => DraftRecord | null,
): Promise<DraftRecord | null> {
  const saved = await tx<DraftRecord>("readwrite", (s, done) => {
    const row = s.drafts.get(id) as IDBRequest<DraftRecord | undefined>;
    const media = s.media.get(id) as IDBRequest<MediaRow | undefined>;
    media.onsuccess = () => {
      const { result } = row;
      if (!result) return;
      withMedia(s, result, media.result, (current) => {
        const next = fn(current);
        if (!next) return;
        const inline = Boolean(result.video || result.audio);
        put(s, next, inline || next.video !== current.video || next.audio !== current.audio);
        done(next);
      });
    };
  });
  return saved ?? null;
}

export async function getDraft(id: string): Promise<DraftRecord | null> {
  const found = await tx<DraftRecord>("readonly", (s, done) => {
    const row = s.drafts.get(id) as IDBRequest<DraftRecord | undefined>;
    const media = s.media.get(id) as IDBRequest<MediaRow | undefined>;
    media.onsuccess = () => {
      if (row.result) withMedia(s, row.result, media.result, done);
    };
  });
  return found ?? null;
}

/** Every saved capture, newest first. */
export async function listDrafts(): Promise<DraftRecord[]> {
  const all = await tx<DraftRecord[]>("readonly", (s, done) => {
    const rows = s.drafts.getAll() as IDBRequest<DraftRecord[]>;
    const media = s.media.getAll() as IDBRequest<MediaRow[]>;
    media.onsuccess = () => {
      const byId = new Map(media.result.map((m) => [m.id, m]));
      const all: DraftRecord[] = [];
      done(all); // filled before the transaction ends
      for (const r of rows.result) withMedia(s, r, byId.get(r.id), (rec) => all.push(rec));
    };
  });
  return (all ?? []).sort((a, b) => b.createdAt - a.createdAt);
}

export async function deleteDraft(id: string): Promise<void> {
  await tx("readwrite", (s) => remove(s, id));
}

function remove(s: Stores, id: string) {
  s.drafts.delete(id);
  s.media.delete(id);
  s.pieces.delete(piecesOf(id));
}

// ── A recording in progress ────────────────────────────────────────────────
//
// While a capture is being recorded it is saved with `recording: true` and its file grows here
// piece by piece, so a panel that closes (or crashes) loses a second at most. Saving the capture
// without `recording` ends that.

/** Keep a piece of the recording. In order, the pieces are the file. A piece that comes after the
 *  recording was saved whole or thrown away is dropped. */
export async function appendPiece(id: string, n: number, piece: Blob): Promise<void> {
  await tx("readwrite", (s) => {
    const row = s.drafts.get(id) as IDBRequest<DraftRecord | undefined>;
    row.onsuccess = () => {
      if (row.result?.recording) s.pieces.put({ id, n, piece });
    };
  });
}

/** The panel recording a capture holds this lock, and loses it when it closes. */
const recordingLock = (id: string) => `speqify-recording-${id}`;

/** Mark a capture as being recorded by this panel. Resolves to the function that ends that. */
export function holdRecording(id: string): Promise<() => void> {
  return new Promise((held, failed) => {
    navigator.locks
      .request(recordingLock(id), () => new Promise<void>((release) => held(release)))
      .catch(failed);
  });
}

/**
 * Turn recordings cut short by the panel closing into saved drafts with what was recorded up to
 * then. A recording another window's panel is still making is left alone: that panel holds its
 * lock. The pieces stay where they are, so this works with no space left on the disk too.
 * Resolves to how many were rescued, and why others weren't.
 */
export async function rescueRecordings(): Promise<{ rescued: number; problem?: string }> {
  let rescued = 0;
  let problem: string | undefined;
  for (const { id } of (await listDrafts()).filter((d) => d.recording)) {
    try {
      await navigator.locks.request(recordingLock(id), { ifAvailable: true }, async (lock) => {
        if (lock && (await rescue(id))) rescued++;
      });
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
    }
  }
  return { rescued, problem };
}

/** Read and written in one transaction: since the list was read, the panel recording it may have
 *  saved it whole, or another one rescued it. */
async function rescue(id: string): Promise<boolean> {
  const kept = await tx<boolean>("readwrite", (s, done) => {
    const row = s.drafts.get(id) as IDBRequest<DraftRecord | undefined>;
    const first = s.pieces.get(piecesOf(id)) as IDBRequest<PieceRow | undefined>;
    first.onsuccess = () => {
      if (!row.result?.recording) return;
      const { recording: _, ...rec } = row.result;
      if (first.result) {
        // A voice note over a screenshot, or a screen recording.
        const inPieces = first.result.piece.type.startsWith("audio/") ? "audio" : "video";
        s.drafts.put({ ...rec, inPieces } satisfies DraftRecord);
      } else if (rec.context?.screenshot) {
        s.drafts.put({ ...rec, undrafted: undefined } satisfies DraftRecord);
      } else return remove(s, id); // closed before anything was recorded
      done(true);
    };
  });
  return kept ?? false;
}
