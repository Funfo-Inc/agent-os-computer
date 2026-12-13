import type { WorkspaceEntry, WorkspaceListResponse } from "@/components/shell/types";

export type ThreadFileSort = "newest" | "oldest" | "name";

export function sortThreadFiles(files: WorkspaceEntry[], order: ThreadFileSort, locale: string): WorkspaceEntry[] {
  const names = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  function dateRank(file: WorkspaceEntry) {
    const time = Date.parse(file.modifiedAt ?? "");
    if (!Number.isFinite(time)) return Infinity;
    return order === "oldest" ? time : -time;
  }
  return [...files].sort((a, b) => {
    const byDate = order === "name" ? 0 : dateRank(a) - dateRank(b);
    return byDate || names.compare(a.displayName ?? a.name, b.displayName ?? b.name) || a.path.localeCompare(b.path);
  });
}

type Listing = WorkspaceListResponse & { restricted?: boolean };

/** Only the contents of this thread count. Inputs staged by chat and its
 * housekeeping files remain accessible through the folder tree. */
function generatedFiles(entries: WorkspaceEntry[], root: string): WorkspaceEntry[] {
  const files: WorkspaceEntry[] = [];
  function collect(nodes: WorkspaceEntry[]) {
    for (const entry of nodes) {
      if (!entry.path.startsWith(root + "/")) continue;
      const relative = entry.path.slice(root.length + 1);
      if (relative.split("/").some((part) => !part || part.startsWith("."))) continue;
      if (relative === "attachments" || relative.startsWith("attachments/") || relative === "COMPACT.md") continue;
      if (entry.type === "file") files.push(entry);
      else if (entry.children) collect(entry.children);
    }
  }
  collect(entries);
  return files;
}

/** List each authorized thread directory directly so other conversations
 * cannot use up the agent-wide tree's entry budget. Older files can live
 * under the member id alongside newer files under the email-derived path. */
export async function loadWorkspaceFiles(
  apiFetch: typeof fetch,
  agentSlug: string,
  threadRoots: string[] | null,
  signal: AbortSignal,
): Promise<Listing> {
  async function list(path: string): Promise<Listing> {
    const query = new URLSearchParams({ agent: agentSlug });
    if (path) query.set("path", path);
    const response = await apiFetch(`/api/workspace?${query}`, { cache: "no-store", signal });
    const body: WorkspaceListResponse = await response.json();
    if (response.ok || body.asleep) return body;
    if (response.status === 403 || response.status === 404) return { restricted: true };
    throw new Error(body.error ?? `HTTP ${response.status}`);
  }
  if (!threadRoots) return list("");
  const listings = await Promise.all(threadRoots.map(list));
  const unavailable = listings.find((listing) => listing.asleep || listing.restricted);
  if (unavailable) return unavailable;
  const files = listings.flatMap((listing, i) => generatedFiles(listing.entries ?? [], threadRoots[i]!));
  return { entries: files };
}
