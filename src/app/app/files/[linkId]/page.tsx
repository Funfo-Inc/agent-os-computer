import { notFound, redirect } from "next/navigation";

import { FileLinkExpired, FileLinkView, MemberFileLinkNoAccess } from "@/components/workspace-preview/public-file-view";
import { agentFileLinkViewPath, validAgentFileLinkId } from "@/lib/api/agent-file-links-core";
import { fileLinkAccess } from "@/lib/api/agent-file-links";
import { supabaseServer } from "@/lib/supabase/server";
import { googleMapsConfig } from "@/lib/maps/google-maps-config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const metadata = { title: "Agent OS", robots: { index: false, follow: false } };

/**
 * A page or file an agent linked, usually in a Lark/Slack/LINE chat
 * (docs/channels/file-links.md). Members-only by default: a signed-out
 * visitor signs in first and comes back. A public page opens for anyone on
 * this same URL, which is why the proxy lets `/app/files/*` through and this
 * page does its own gating. A file link stops working after 30 days.
 */
export default async function AgentFileLinkPage({ params }: { params: Promise<{ linkId: string }> }) {
  const { linkId } = await params;
  if (!validAgentFileLinkId(linkId)) notFound();
  const { data: { user } } = await (await supabaseServer()).auth.getUser();
  const access = await fileLinkAccess(linkId, user?.id ?? null);
  if (access.kind === "not_found") notFound();
  if (access.kind === "sign_in") redirect(`/login?next=${encodeURIComponent(agentFileLinkViewPath(linkId))}`);
  if (access.kind === "forbidden") return <MemberFileLinkNoAccess />;
  if (access.kind === "expired") return <FileLinkExpired />;
  const { link } = access;
  return (
    <FileLinkView
      linkId={linkId}
      name={link.filename}
      title={link.title}
      size={link.size_bytes}
      contentType={link.mime_type}
      createdAt={link.created_at}
      expiresAt={link.expires_at}
      agentName={access.agentName}
      computerName={access.computerName}
      visibility={link.visibility === "public" ? "public" : "members"}
      member={access.member}
      madePublicByAgent={link.visibility === "public" && link.visibility_changed_by === "agent"}
      mapsConfig={googleMapsConfig()}
    />
  );
}
