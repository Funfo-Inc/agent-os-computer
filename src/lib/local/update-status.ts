import type { ActiveWork } from "@/lib/runtime/update-guard";

/**
 * Updating the Mac app: what the process that runs the VM says about it
 * (`local/mac/vm/Sources/agentos-vm/Update.swift`, GET /update on the bridge).
 *
 * On a Mac the person's copy holds the web app, the agent computer and the
 * database, so "the latest version" is a whole release, moved to in one step.
 * `off` is every other edition: the cloud, and a local edition with no Mac
 * app around it (`local/up.sh`).
 */
export type LocalUpdatePhase =
  | "off"
  /** Nothing newer is known. */
  | "idle"
  | "checking"
  /** A newer release exists and nothing has been fetched yet. */
  | "available"
  | "downloading"
  /** Unpacking the new version beside the one in use. */
  | "preparing"
  /** Only the restart is left. */
  | "ready"
  /** Restarting into the new version. */
  | "applying"
  | "failed";

export type LocalUpdateNote = { id: string; date: string; title: Record<string, string> };

export type LocalUpdateStatus = {
  phase: LocalUpdatePhase;
  installed: { version?: string | null; build?: number | null };
  latest?: { version: string; build?: number | null; bytes: number; notes: LocalUpdateNote[] } | null;
  progress?: { done: number; total: number } | null;
  /** Fetch a new version without being asked. The restart is always asked for. */
  automatic: boolean;
  checkedAt?: string | null;
  error?: string | null;
  /** The new version needs a newer Mac app than the one installed. */
  needsApp: boolean;
  /** The person pressed the button before the version was ready. */
  applyRequested: boolean;
  /** With `failed`: the person has to know. Without it the failure mends itself. */
  attention?: boolean;
  /** How the last update went. */
  last?: {
    kind: "updated" | "rolledBack";
    version: string;
    build: number;
    from?: string | null;
    at: string;
    error?: string | null;
  } | null;
};

/** What `/api/local/update` answers. */
export type LocalUpdateAnswer = {
  update: LocalUpdateStatus;
  /** What a restart would end right now. Null when it could not be counted. */
  activeWork: ActiveWork | null;
};

export const LOCAL_UPDATE_OFF: LocalUpdateStatus = {
  phase: "off",
  installed: {},
  automatic: true,
  needsApp: false,
  applyRequested: false,
};

/**
 * What the rail shows. Most of an update happens without a word: a new
 * version is fetched and made ready behind the app, and the person hears of it
 * when only the restart is left.
 */
export type LocalUpdatePrompt =
  | "none"
  /** One press away. */
  | "ready"
  /** Found, and this Mac fetches only when asked. */
  | "available"
  /** The person asked, and it is still being fetched or made ready. */
  | "working"
  | "restarting"
  | "failed"
  | "needs-app";

export function localUpdatePrompt(status: LocalUpdateStatus): LocalUpdatePrompt {
  switch (status.phase) {
    case "ready":
      return "ready";
    case "applying":
      return "restarting";
    case "available":
      if (status.needsApp) return "needs-app";
      return status.automatic ? "none" : "available";
    case "downloading":
    case "preparing":
      return status.applyRequested ? "working" : "none";
    case "failed":
      return status.attention ? "failed" : "none";
    default:
      return "none";
  }
}

/**
 * The release notes this copy of the app has never seen: the new version's
 * notes without the ones this version already carries. Newest first, as the
 * release lists them.
 */
export function unseenUpdateNotes(
  notes: readonly LocalUpdateNote[] | null | undefined,
  knownIds: ReadonlySet<string>,
): LocalUpdateNote[] {
  return (notes ?? []).filter((note) => !knownIds.has(note.id));
}

/** A note's title in the person's language, English when it has none. */
export function updateNoteTitle(note: LocalUpdateNote, locale: string): string {
  return note.title[locale] ?? note.title.en ?? "";
}

/** "46 MB", "1.2 GB". */
export function formatUpdateSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}
