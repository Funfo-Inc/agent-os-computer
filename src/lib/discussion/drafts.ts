export type DraftAttachment = {
  key: string;
  filename: string;
  status: "ready" | "error";
  driveObjectId: string | null;
  mimeType?: string;
  sizeBytes?: number;
};
export type FailedDraft = {
  body: string;
  text: string;
  clientId: string;
  attachments: DraftAttachment[];
};
export type DiscussionDraft = {
  text: string;
  attachments: DraftAttachment[];
  failed?: FailedDraft | null;
};
type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * Where a task conversation's unsent message lives — per member, task, and
 * thread, in the same shape as a group's (`feedDraftKey`).
 */
export function ticketDraftKey(
  workspace: string,
  user: string | null,
  ticket: string,
  thread?: string | null,
): string | null {
  return user
    ? `agent-os:ticket-draft:${workspace}:${user}:${ticket}:${thread ?? "ticket"}`
    : null;
}

export function browserDraftStorage(): StorageLike {
  try {
    return window.localStorage;
  } catch {
    return {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    };
  }
}

function validAttachments(value: unknown[]): DraftAttachment[] {
  return value.filter(
    (a): a is DraftAttachment =>
      !!a &&
      typeof a === "object" &&
      "key" in a &&
      typeof a.key === "string" &&
      "filename" in a &&
      typeof a.filename === "string" &&
      "status" in a &&
      "driveObjectId" in a &&
      (a.status === "error" ||
        (a.status === "ready" && typeof a.driveObjectId === "string")),
  );
}

export function readDraft(storage: StorageLike, key: string): DiscussionDraft {
  try {
    const value = JSON.parse(storage.getItem(key) ?? "null");
    if (
      value &&
      typeof value.text === "string" &&
      Array.isArray(value.attachments)
    ) {
      return {
        text: value.text,
        attachments: validAttachments(value.attachments),
        failed:
          value.failed &&
          typeof value.failed.body === "string" &&
          typeof value.failed.text === "string" &&
          typeof value.failed.clientId === "string" &&
          Array.isArray(value.failed.attachments)
            ? {
                ...value.failed,
                attachments: validAttachments(value.failed.attachments),
              }
            : null,
      };
    }
  } catch {
    /* An unavailable store or an old draft must not prevent composing. */
  }
  return { text: "", attachments: [] };
}

export function writeDraft(
  storage: StorageLike,
  key: string,
  draft: DiscussionDraft,
): void {
  try {
    // A body of only whitespace (the newline an emptied editor leaves behind)
    // is no draft: keeping it would hide the placeholder on every later visit.
    if (!draft.text.trim() && draft.attachments.length === 0 && !draft.failed)
      storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(draft));
  } catch {
    /* Browsers can disable storage or exhaust its quota. */
  }
}

/** A failed request may finish after its composer unmounts or the user types again. */
export function retainFailedDraft(
  current: DiscussionDraft,
  failed: FailedDraft,
): DiscussionDraft {
  return { ...current, failed };
}
