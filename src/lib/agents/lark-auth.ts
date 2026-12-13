import { connectionLanesForAgent, resolveTemplateLaneScope } from "@/lib/connections/lanes";

/**
 * UI-side helpers for the per-agent Lark authorization card
 * (`src/components/chat/lark-connect-card.tsx`).
 *
 * Lark is deliberately outside the member-oauth mechanism
 * (`src/lib/agents/member-oauth.ts`): its credential is the agent's own
 * lark-cli config on the runtime volume, granted through a scan-a-QR device
 * flow rather than a web-OAuth popup. The card drives the same runtime state
 * machine the in-chat `lark_auth_setup` / `lark_auth_confirm` tools use, via
 * `/api/admin/tenants/{id}/lark-auth`.
 *
 * Client-safe: templates.ts is free of `server-only` imports.
 */

/**
 * Should this agent show the Lark connect card? Yes for any agent carrying
 * the Lark tools or whose template declares the `lark` lane — including the
 * Lark specialist itself since 2026-08-19 (its carve-out was removed along
 * with the old checklist card; see `connectionLanesForAgent`).
 */
export function agentUsesLarkAuth(
  agent:
    | {
        tool_names?: readonly string[] | null;
        template_id?: string | null;
        slug?: string | null;
      }
    | null
    | undefined,
): boolean {
  return connectionLanesForAgent(agent).some((lane) => lane.id === "lark");
}

/**
 * Capability areas (lark-cli `--domain` names) the agent's job needs the USER
 * to authorize, resolved from its specialist template's `lark` lane scope —
 * e.g. `["sheets"]` for the sales-reconciliation specialist. The connect card
 * requests these right after app configuration in one scan (the device-flow
 * grant doubles as the user login), instead of the generic login stage.
 *
 * Pass the agent's stamped `template_id` when available — it wins over slug
 * inference, so an agent converted to another template (keeping its slug)
 * resolves the CURRENT template's domains, and template-less agents get none.
 */
export function larkAuthDomainsForAgent(
  agentSlug: string,
  templateId?: string | null,
): string[] {
  const scope = resolveTemplateLaneScope(agentSlug, templateId, "lark");
  return Array.isArray(scope) ? scope : [];
}

// lark-cli capability areas (`--domain` names) accepted by `lark_auth_setup`.
// Mirrors the whitelist in the runtime tool's instructions.
const LARK_AUTH_DOMAINS = new Set([
  "approval", "attendance", "base", "calendar", "contact", "docs", "drive",
  "event", "im", "mail", "markdown", "minutes", "okr", "sheets", "slides",
  "task", "vc", "wiki",
]);

/**
 * Capability domains implied by the agent's attached `lark-*` skills — the
 * official skill ids map 1:1 onto domain names (`lark-im` ⇒ `im`,
 * `lark-doc` ⇒ `docs`), so an agent's skill list is a truthful signal of the
 * surfaces its job touches. Used for the copyable "set yourself up" starter
 * prompt on template-less agents (a template's declared lane scope wins);
 * non-surface skills (`lark-shared`, `lark-skill-maker`, workflows) map to
 * nothing.
 */
export function larkDomainsFromSkills(
  skillNames: readonly string[] | null | undefined,
): string[] {
  const out = new Set<string>();
  for (const id of skillNames ?? []) {
    if (!id.startsWith("lark-")) continue;
    const stem = id.slice("lark-".length);
    const domain = stem === "doc" ? "docs" : stem;
    if (LARK_AUTH_DOMAINS.has(domain)) out.add(domain);
  }
  return [...out].sort();
}

/**
 * Heuristic "is this capability area already granted": lark-cli scope strings
 * are namespaced by area (e.g. `sheets:spreadsheet:read`), so a granted domain
 * shows up as a scope mentioning it. Used only to decide whether the connected
 * card should still offer a grant button — the authoritative check stays with
 * the runtime (a write that lacks scopes returns the missing ones).
 */
export function larkDomainLooksGranted(
  domain: string,
  userScopes: readonly string[],
): boolean {
  const needle = domain.toLowerCase();
  return userScopes.some((scope) => scope.toLowerCase().includes(needle));
}

/**
 * The ONE definition of "the lark lane is set up" (one-scan model, #273):
 * signed in with every template-declared capability area granted, or — when
 * the template declares none — the app bound (`login` stage: the bot identity
 * is live, and the user grant is the agent's job to ask for in chat). Both
 * the connections checklist card and the needs-authorization badge derive
 * from this so they can never disagree.
 */
export function larkLaneComplete(
  stage: string | null | undefined,
  domains: readonly string[],
  userScopes: readonly string[] | null | undefined,
): boolean {
  if (stage === "ready") {
    return domains.every((domain) => larkDomainLooksGranted(domain, userScopes ?? []));
  }
  return stage === "login" && domains.length === 0;
}

/**
 * Step-level variants for the two-row checklist presentation: when the agent
 * has capability areas to grant (template scope or `lark-*` skills), the lane
 * renders as step 1 "connect the app" + step 2 "grant permissions in chat".
 * `larkLaneComplete` stays the badge-level truth — the grant step showing
 * pending never by itself turns the needs-attention dot on.
 */
export function larkAppStepComplete(stage: string | null | undefined): boolean {
  // Every stage past `config` means the app is bound and the bot identity
  // is live — including the legacy `permissions` stage.
  return stage === "login" || stage === "permissions" || stage === "ready";
}

export function larkGrantStepComplete(
  stage: string | null | undefined,
  domains: readonly string[],
  userScopes: readonly string[] | null | undefined,
): boolean {
  return (
    stage === "ready" &&
    domains.every((domain) => larkDomainLooksGranted(domain, userScopes ?? []))
  );
}
