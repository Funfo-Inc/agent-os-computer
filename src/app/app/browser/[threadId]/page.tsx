import { redirect } from "next/navigation";

import { BrowserLinkNoAccess, BrowserLinkNotFound, BrowserLinkView } from "@/components/browser/browser-link-view";
import { browserLinkAccess } from "@/lib/browser/browser-link-access";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const metadata = { title: "Agent OS", robots: { index: false, follow: false } };

/**
 * An agent's browser, live, as it is in one conversation: the page a button
 * under a chat-app reply opens (`browser_link`, docs/plans/browser-takeover.md
 * "Links from chat apps"). Signed-out visitors sign in first (the proxy sends
 * them to /login and back); who may look is `browserLinkAccess`.
 */
export default async function BrowserLinkPage({ params }: { params: Promise<{ threadId: string }> }) {
  const { threadId } = await params;
  const {
    data: { user },
  } = await (await supabaseServer()).auth.getUser();
  const access = await browserLinkAccess(threadId, user?.id ?? null);
  if (access.kind === "sign_in") redirect(`/login?next=${encodeURIComponent(`/app/browser/${threadId}`)}`);
  if (access.kind === "not_found") return <BrowserLinkNotFound />;
  if (access.kind === "forbidden") return <BrowserLinkNoAccess />;
  return (
    <BrowserLinkView
      workspaceSlug={access.workspaceSlug}
      agentSlug={access.agentSlug}
      agentName={access.agentName}
      threadId={access.threadId}
      title={access.title}
    />
  );
}
