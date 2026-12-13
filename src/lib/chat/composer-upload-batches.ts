/**
 * Files added to the composer together whose sender wants to know how their
 * upload ends: all uploaded, or let go first. A meeting recording is the one
 * that asks: the browser keeps its copy until the files are in Drive, and
 * offers it again if the composer goes away before that (the page closed,
 * the person moved to another chat, a send aborted the rest).
 */
export type UploadBatch = {
  /** Composer ids of the files added together. */
  ids: readonly string[];
  /** Every file is uploaded. */
  onUploaded?: () => void;
  /** The composer let go of them before every file was uploaded. */
  onAbandoned?: () => void;
};

/**
 * Split batches into those whose files are all uploaded now and those still
 * waiting. A failed file keeps its batch waiting: Retry can still finish it.
 */
export function settleUploadBatches(
  batches: readonly UploadBatch[],
  items: readonly { id: string; status: "uploading" | "ready" | "failed" }[],
): { uploaded: UploadBatch[]; waiting: UploadBatch[] } {
  const ready = new Set(items.filter((item) => item.status === "ready").map((item) => item.id));
  const uploaded: UploadBatch[] = [];
  const waiting: UploadBatch[] = [];
  for (const batch of batches) {
    (batch.ids.every((id) => ready.has(id)) ? uploaded : waiting).push(batch);
  }
  return { uploaded, waiting };
}
