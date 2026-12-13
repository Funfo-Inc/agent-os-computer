import toast from "react-hot-toast";

import { pickRenderer } from "./dispatch";

/**
 * Shared "Copy contents" behavior for workspace files — used by the
 * workspace tree's context menu, the preview modal, and the standalone
 * preview page so all three copy the same way.
 */

/**
 * True when the file's bytes are text we can put on the clipboard as-is.
 * Reuses the preview dispatcher's extension logic: anything the markdown /
 * html / code renderers would show is text. CSV/TSV dispatch to the sheet
 * renderer alongside xlsx, so they're allowed explicitly — on disk they're
 * plain text.
 */
export function isTextWorkspaceFile(file: { name: string; path: string }): boolean {
  const kind = pickRenderer({ name: file.name, path: file.path });
  if (kind === "markdown" || kind === "html" || kind === "code") return true;
  const lower = file.name.toLowerCase();
  return lower.endsWith(".csv") || lower.endsWith(".tsv");
}

/**
 * Fetch a workspace file's raw bytes (mode=inline, so nothing is truncated
 * the way the JSON preview body is) and put them on the clipboard, with a
 * loading toast that morphs into the success/error toast when the write
 * settles (the fetch round-trips to the runtime, so larger files take a
 * moment).
 */
export function copyWorkspaceFileContents(opts: {
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>;
  agentSlug: string;
  path: string;
  t: (key: string, vars?: Record<string, string | number>) => string;
}): void {
  const { apiFetch, agentSlug, path, t } = opts;
  const fetchText = async (): Promise<string> => {
    const res = await apiFetch(
      `/api/workspace/file?agent=${encodeURIComponent(agentSlug)}&path=${encodeURIComponent(path)}&mode=inline`,
      { cache: "no-store" },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  };
  const toastId = toast.loading(t("Copying contents…"));
  void (async () => {
    try {
      // Safari only honors clipboard writes while the click's user
      // activation is alive — gone by the time an awaited fetch settles.
      // ClipboardItem accepts a promise, so hand the clipboard the
      // pending fetch synchronously where supported; otherwise fall
      // back to fetch-then-writeText.
      if (
        typeof ClipboardItem !== "undefined" &&
        typeof navigator.clipboard?.write === "function"
      ) {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": fetchText().then(
              (text) => new Blob([text], { type: "text/plain" }),
            ),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(await fetchText());
      }
      toast.success(t("Contents copied"), { id: toastId });
    } catch (err) {
      toast.error(
        t("Copy failed: {message}", {
          message: err instanceof Error ? err.message : String(err),
        }),
        { id: toastId },
      );
    }
  })();
}
