import { resolveAgentEmbedEntry } from "@/lib/embed/public-agents";
import { resolveEmbedRender, resolveEmbedRenderSigned } from "@/lib/embed/session";
import { AgentEmbedShell } from "@/components/embed/agent-embed-shell";

/**
 * Public direct-agent embed — THE embed surface: a host links a visitor
 * straight to ONE public agent's chat.
 *
 *   /embed/team/{handle}/agent/{agentSlug}?email=&sig=
 *
 * The host's backend HMAC-signs `source|email` and puts it in the URL (or uses
 * the provision `?ticket=`). The page verifies, mints a cookie-free session for
 * the member, resolves the requested PUBLIC agent (and the member's clone of
 * it, if any), and hands off to the client shell: first visit shows the
 * agent's intro + agree dialog, which clones the agent for the member; after
 * that it's the regular chat. `frame-ancestors` is locked by the proxy
 * (src/proxy.ts) from the workspace's allowed origins via the
 * `/embed/team/<slug>` prefix match. It also works as a top-level page (a
 * plain link from the host).
 */

export const dynamic = "force-dynamic";

function Notice({ title, body }: { title: string; body: string }) {
  return (
    <div
      style={{
        fontFamily: "system-ui, sans-serif",
        display: "grid",
        placeItems: "center",
        minHeight: "90vh",
        margin: 0,
      }}
    >
      <div style={{ maxWidth: "28rem", textAlign: "center" }}>
        <h1 style={{ fontSize: "1.1rem" }}>{title}</h1>
        <p style={{ color: "#666", fontSize: ".9rem" }}>{body}</p>
      </div>
    </div>
  );
}

export default async function AgentEmbedPage({
  params,
  searchParams,
}: {
  params: Promise<{ handle: string; agentSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { handle, agentSlug } = await params;
  const sp = await searchParams;
  const ticket = typeof sp.ticket === "string" ? sp.ticket : "";
  const email = typeof sp.email === "string" ? sp.email : "";
  const sig = typeof sp.sig === "string" ? sp.sig : "";

  if (!ticket && !(email && sig)) {
    return (
      <Notice
        title="Unavailable"
        body="This embed link is missing its signed parameters."
      />
    );
  }

  // Signed URL takes precedence; fall back to the single-use ticket.
  const render =
    email && sig
      ? await resolveEmbedRenderSigned({ source: handle, email, sig })
      : await resolveEmbedRender(ticket);
  if (!render || render.source !== handle) {
    return (
      <Notice
        title="This session has expired"
        body="Reload the host page to open a fresh session."
      />
    );
  }

  const entry = await resolveAgentEmbedEntry(render.tenantId, agentSlug, render.userId);
  if (!entry) {
    return (
      <Notice
        title="Agent not available"
        body="This agent doesn't exist or isn't shared for embedding."
      />
    );
  }

  return (
    <AgentEmbedShell
      workspaceSlug={render.workspaceSlug}
      locale={render.locale}
      accessToken={render.session.accessToken}
      refreshToken={render.session.refreshToken}
      memberUserId={render.userId}
      memberEmail={render.userEmail}
      consented={render.consented}
      agent={entry.agent}
      memberAgentSlug={entry.memberAgentSlug}
    />
  );
}
