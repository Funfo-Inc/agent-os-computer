import type { RecordingMode, RecordingTrack } from "./recording";

/**
 * Where a recording's slices live until they're attached: the browser's own
 * IndexedDB, written every few seconds while recording. That is what makes a
 * closed tab, a crash or a reload lose seconds rather than the meeting — the
 * slices are still there next time, and the composer offers to attach them.
 * Nothing here leaves the browser; attaching uploads the joined files like any
 * other attachment, and the slices are deleted once that upload has finished.
 * Until then the recording stays here: a page closed or reloaded mid-upload
 * offers it again rather than losing the meeting (deleting at Stop did).
 *
 * A private window or blocked storage falls back to memory: recording still
 * works, only the crash recovery is lost.
 */

export type RecordingMeta = {
  id: string;
  workspaceSlug: string;
  agentSlug: string;
  mode: RecordingMode;
  /** The MediaRecorder MIME and the file type / extension it maps to. */
  mime: string;
  type: string;
  ext: string;
  tracks: RecordingTrack[];
  startedAt: number;
  /** How much audio has reached storage, in ms from the start. */
  savedMs: number;
  /** Last write; a stale one with no `endedAt` means the tab died mid-recording. */
  updatedAt: number;
  endedAt: number | null;
  endReason: "stopped" | "limit" | null;
};

export type RecordingStore = {
  putMeta(meta: RecordingMeta): Promise<void>;
  appendSlice(id: string, track: RecordingTrack, index: number, blob: Blob): Promise<void>;
  listMeta(): Promise<RecordingMeta[]>;
  /** One track's slices in order, joined. Slices of one MediaRecorder concatenate into a valid file. */
  trackBlob(id: string, track: RecordingTrack, type: string): Promise<Blob>;
  remove(id: string): Promise<void>;
};

// Existing rows hold Blobs. New rows hold bytes: WebKit can open an
// IndexedDB database yet abort transactions that write Blob-backed files.
type SliceRow = { key: string; recordingId: string; track: RecordingTrack; index: number; blob: Blob | ArrayBuffer };

const sliceKey = (id: string, track: RecordingTrack, index: number) =>
  `${id}:${track}:${String(index).padStart(6, "0")}`;

export function createMemoryRecordingStore(): RecordingStore {
  const metas = new Map<string, RecordingMeta>();
  const slices = new Map<string, SliceRow>();
  return {
    async putMeta(meta) {
      metas.set(meta.id, { ...meta });
    },
    async appendSlice(id, track, index, blob) {
      slices.set(sliceKey(id, track, index), { key: sliceKey(id, track, index), recordingId: id, track, index, blob });
    },
    async listMeta() {
      return [...metas.values()].map((meta) => ({ ...meta }));
    },
    async trackBlob(id, track, type) {
      const rows = [...slices.values()].filter((row) => row.recordingId === id && row.track === track);
      rows.sort((a, b) => a.index - b.index);
      return new Blob(rows.map((row) => row.blob), { type });
    },
    async remove(id) {
      metas.delete(id);
      for (const [key, row] of slices) if (row.recordingId === id) slices.delete(key);
    },
  };
}

// `agent-os:*` like every other piece of this product's browser storage.
const DB_NAME = "agent-os:meeting-recordings";
const DB_VERSION = 1;
const META = "recordings";
const SLICES = "slices";

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function openDb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = factory.open(DB_NAME, DB_VERSION);
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: "id" });
      if (!db.objectStoreNames.contains(SLICES)) {
        db.createObjectStore(SLICES, { keyPath: "key" }).createIndex("byRecording", "recordingId");
      }
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error("meeting recordings storage is blocked"));
  });
}

/** The IndexedDB store, or memory when IndexedDB isn't usable here. */
export async function openRecordingStore(factory: IDBFactory | undefined = globalThis.indexedDB): Promise<RecordingStore> {
  if (!factory) return createMemoryRecordingStore();
  let db: IDBDatabase;
  try {
    db = await openDb(factory);
  } catch {
    return createMemoryRecordingStore();
  }
  return {
    async putMeta(meta) {
      const tx = db.transaction(META, "readwrite");
      tx.objectStore(META).put(meta);
      await done(tx);
    },
    async appendSlice(id, track, index, blob) {
      // Read before opening the transaction so it stays active through put().
      const bytes = await blob.arrayBuffer();
      const tx = db.transaction(SLICES, "readwrite");
      const row: SliceRow = { key: sliceKey(id, track, index), recordingId: id, track, index, blob: bytes };
      tx.objectStore(SLICES).put(row);
      await done(tx);
    },
    async listMeta() {
      const tx = db.transaction(META, "readonly");
      return request(tx.objectStore(META).getAll() as IDBRequest<RecordingMeta[]>);
    },
    async trackBlob(id, track, type) {
      const tx = db.transaction(SLICES, "readonly");
      const rows = await request(
        tx.objectStore(SLICES).index("byRecording").getAll(id) as IDBRequest<SliceRow[]>,
      );
      const mine = rows.filter((row) => row.track === track).sort((a, b) => a.index - b.index);
      return new Blob(mine.map((row) => row.blob), { type });
    },
    async remove(id) {
      const tx = db.transaction([META, SLICES], "readwrite");
      tx.objectStore(META).delete(id);
      const slices = tx.objectStore(SLICES);
      const keys = await request(slices.index("byRecording").getAllKeys(id));
      for (const key of keys) slices.delete(key);
      await done(tx);
    },
  };
}

/**
 * Recordings in this browser that still need attaching or discarding, for one
 * agent's composer: ended ones, and ones whose tab died mid-recording (no write
 * for a while). A recording that is still being written — in this tab or
 * another — is not offered, nor one this tab has attached and is uploading
 * (`heldIds`): its chip is already in the composer.
 */
export function pendingRecordingsFor(
  metas: readonly RecordingMeta[],
  scope: {
    workspaceSlug: string;
    agentSlug: string;
    activeId: string | null;
    heldIds?: ReadonlySet<string>;
    now: number;
    staleMs: number;
  },
): RecordingMeta[] {
  return metas
    .filter((meta) => meta.workspaceSlug === scope.workspaceSlug && meta.agentSlug === scope.agentSlug)
    .filter((meta) => meta.id !== scope.activeId)
    .filter((meta) => !scope.heldIds?.has(meta.id))
    .filter((meta) => meta.endedAt !== null || scope.now - meta.updatedAt > scope.staleMs)
    .filter((meta) => meta.savedMs > 0)
    .sort((a, b) => b.startedAt - a.startedAt);
}
