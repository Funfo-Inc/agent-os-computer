import { redirect } from "next/navigation";

import { workspaceMembershipBySlug } from "@/lib/api/current-tenant";

import { WorkspaceFilePreviewPageClient } from "./preview-client";

export const dynamic = "force-dynamic";

/**
 * Standalone fullscreen workspace-file preview. Lives at
 * `/[workspaceSlug]/workspace/preview` so it overrides the catch-all
 * `[[...slug]]/page.tsx` (static segments outrank dynamic catch-alls in
 * Next.js's route resolution) — the catch-all would otherwise re-render
 * the entire chat shell here, which defeats the purpose of an "open in
 * new tab" target.
 *
 * Server-side this page only validates that the caller is a member of
 * the workspace. The actual viewer + auth-scoped fetches run on the
 * client via `useWorkspaceApi` / `useWorkspaceSlug`, which read the slug
 * from `useParams` — same plumbing the modal uses, so we don't fork the
 * fetch helpers for the new-tab case.
 */
export default async function WorkspaceFilePreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspaceSlug } = await params;
  const membership = await workspaceMembershipBySlug(workspaceSlug);
  if (!membership.ok) {
    redirect("/app");
  }

  const search = await searchParams;
  const single = (value: string | string[] | undefined): string | undefined => {
    if (Array.isArray(value)) return value[0];
    return value;
  };

  const agent = single(search.agent);
  const path = single(search.path);
  const name = single(search.name);
  const displayPath = single(search.displayPath);
  const thread = single(search.thread);

  return (
    <WorkspaceFilePreviewPageClient
      agentSlug={agent ?? ""}
      filePath={path ?? ""}
      name={name ?? deriveFileName(path)}
      displayPath={displayPath ?? path ?? ""}
      threadId={thread}
    />
  );
}

function deriveFileName(path?: string): string {
  if (!path) return "File";
  const segs = path.split("/").filter(Boolean);
  return segs[segs.length - 1] ?? path;
}
