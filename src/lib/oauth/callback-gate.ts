/**
 * The lookups behind the rules in `callback-rules.ts`: when the connection was
 * started, who is signed in, and the names the confirmation page shows.
 */
import { resolveAuthedUser } from "@/lib/api/current-tenant";
import { cardSignInUnderWay } from "@/lib/client-api/card-sign-in";
import { hasEmbedMapping } from "@/lib/embed/visitor-server";
import { supabaseAdmin } from "@/lib/supabase/server";

import {
  OAUTH_PAGE_COPY,
  oauthConfirmPage,
  oauthPageLocale,
  oauthRefusalPage,
  oauthStartVerdict,
  type OAuthStart,
} from "./callback-rules";

export { oauthCallbackUrl, type OAuthStart } from "./callback-rules";

async function displayName(userId: string): Promise<string | null> {
  const { data } = await supabaseAdmin().auth.admin.getUserById(userId);
  const meta = (data?.user?.user_metadata ?? {}) as Record<string, unknown>;
  for (const key of ["username", "full_name", "name"]) {
    const value = meta[key];
    if (typeof value === "string" && value.trim()) return value.trim().slice(0, 80);
  }
  // No name on the account. An address is not shown to someone who is not
  // signed in; the page says "a member" instead.
  return null;
}

function cardStarterName(card: { openedByName: string | null; appName: string | null }): string | null {
  const name = card.openedByName?.trim().slice(0, 80) || null;
  const app = card.appName?.trim().slice(0, 80) || null;
  return name && app ? `${name} (${app})` : (name ?? app);
}

/**
 * Run the three rules for one callback. Null means go ahead; otherwise the
 * page to answer with. A `start` the library could not read, or a connection
 * that is not pending, is left to the library, which already refuses those.
 */
export async function oauthCallbackGate(input: {
  request: Request;
  url: URL;
  start: OAuthStart | null;
  /** The provider's name as people know it, e.g. "Google Workspace". */
  providerLabel: string;
  /** The `postMessage` type this callback's own pages send to the opener. */
  messageType: string;
}): Promise<Response | null> {
  const { start } = input;
  if (!start) return null;
  const admin = supabaseAdmin();
  const locale = oauthPageLocale(input.request);
  const copy = OAUTH_PAGE_COPY[locale];

  let startedAt = start.startedAt ?? null;
  if (start.startedAt === undefined) {
    const pending = admin
      .from("tenant_llm_oauth_creds")
      .select("status, updated_at")
      .eq("tenant_id", start.tenantId)
      .eq("provider", start.provider);
    const { data: row } = await (start.agentId
      ? pending.eq("agent_id", start.agentId)
      : pending.eq("owner_user_id", start.starterUserId).is("agent_id", null)
    ).maybeSingle<{ status: string | null; updated_at: string | null }>();
    if (!row || row.status !== "pending") return null;
    startedAt = row.updated_at ? Date.parse(row.updated_at) : null;
  }

  const session = await resolveAuthedUser().catch(() => null);
  let sessionUserId = session?.user.id ?? null;
  // An embed account is signed in inside the embed's frame only: its session
  // never reaches this popup. So a different person's cookie here says nothing
  // about who started an embed connection (it is usually a staff member who
  // also uses the app directly), and the browser is asked to confirm instead
  // of being refused.
  if (sessionUserId && sessionUserId !== start.starterUserId) {
    const startedInEmbed = await hasEmbedMapping(start.tenantId, start.starterUserId).catch(() => false);
    if (startedInEmbed) sessionUserId = null;
  }
  // A connect card in another product's conversation starts its connection in
  // the agent computer owner's name, for a person who is nobody's member
  // (src/lib/client-api/cards.ts). The owner's session then says nothing about
  // who started it, so every browser confirms, the owner's included: a link
  // passed on to the owner must not connect the owner's account unasked.
  const card = start.agentId
    ? await cardSignInUnderWay(admin, { tenantId: start.tenantId, agentId: start.agentId, provider: start.provider }).catch(() => null)
    : null;
  if (card) sessionUserId = null;
  const verdict = oauthStartVerdict({
    startedAt,
    now: Date.now(),
    sessionUserId,
    starterUserId: start.starterUserId,
    confirmed: input.request.method === "POST" && input.url.searchParams.get("confirm") === "1",
  });
  if (verdict === "proceed") return null;
  if (verdict === "expired") {
    return oauthRefusalPage({ locale, title: copy.expiredTitle, message: copy.expired, messageType: input.messageType, close: copy.close });
  }
  if (verdict === "other_person") {
    return oauthRefusalPage({ locale, title: copy.otherTitle, message: copy.other, messageType: input.messageType, close: copy.close });
  }

  const [{ data: tenant }, agent, starterName] = await Promise.all([
    admin.from("tenants").select("name, slug").eq("id", start.tenantId).maybeSingle<{ name: string | null; slug: string }>(),
    start.agentId
      ? admin.from("agents").select("name, slug").eq("tenant_id", start.tenantId).eq("id", start.agentId).maybeSingle<{ name: string | null; slug: string }>()
      : Promise.resolve({ data: null }),
    // Who pressed the card, as the app named them, or the app: not the owner the connection is recorded under.
    card ? Promise.resolve(cardStarterName(card)) : displayName(start.starterUserId),
  ]);
  return oauthConfirmPage({
    locale,
    providerLabel: input.providerLabel,
    agentName: agent.data ? (agent.data.name ?? agent.data.slug) : null,
    computerName: tenant?.name ?? tenant?.slug ?? "Agent OS",
    starterName,
    params: input.url.searchParams,
    action: new URL(input.request.url).pathname,
  });
}
