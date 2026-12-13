import "server-only";
import { posix } from "node:path";
import { ownerWorkspaceSegments } from "@/lib/api/workspace-file-paths";
import { getSessionAccess } from "@/lib/chat/session-access";
import { tiktokPostArgs } from "./post-settings";
import { canRunAgentById } from "@/lib/agents/run-access";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";

export async function loadTiktokPostForm(id: string) {
  const { data: { user } } = await (await supabaseServer()).auth.getUser();
  if (!user) return { ok: false as const, status: 401 };
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false as const, status: 404 };
  const admin = supabaseAdmin();
  const { data: form } = await admin.from("tiktok_post_forms").select("*").eq("id", id).maybeSingle();
  if (!form) return { ok: false as const, status: 404 };
  const { data: member } = await admin.from("tenant_members").select("role").eq("tenant_id", form.tenant_id).eq("user_id", user.id).maybeSingle();
  if (!member || !await canRunAgentById(form.tenant_id, form.agent_id, user.id)) return { ok: false as const, status: 403 };
  if (Date.now() - Date.parse(form.created_at) > 24 * 60 * 60_000) return { ok: false as const, status: 410 };
  const { data: agent } = await admin.from("agents").select("slug").eq("tenant_id", form.tenant_id).eq("id", form.agent_id).single();
  if (!agent) return { ok: false as const, status: 404 };
  // Derive authority from this signed-in browser on every read and submit.
  // A forwarded form link alone must never open another member's attachment.
  const args = tiktokPostArgs(form.input);
  if (!args) return { ok: false as const, status: 404 };
  const segments = ownerWorkspaceSegments(user.id, user.email ?? null);
  const [top, person, folder, thread] = posix.normalize(args.video).split("/");
  let workspaceScope: { kind: "person"; person: string } | { kind: "conversation"; conversation: string };
  if (top !== "users" || segments.has(person)) {
    workspaceScope = { kind: "person", person: segments.has(person) ? person : [...segments][0]! };
  } else {
    if (folder !== "workspace" || !/^[0-9a-f-]{36}$/i.test(thread ?? "")) return { ok: false as const, status: 403 };
    const session = await getSessionAccess(admin, { tenantId: form.tenant_id, userId: user.id, sessionId: thread, tenantRole: member.role === "owner" || member.role === "admin" ? member.role : "member" });
    if (!session.ok || session.access.agentId !== form.agent_id || session.access.runSurface || session.access.channelPlatform) return { ok: false as const, status: 403 };
    workspaceScope = { kind: "conversation", conversation: thread };
  }
  return { ok: true as const, form, userId: user.id, agentSlug: agent.slug, workspaceScope };
}
