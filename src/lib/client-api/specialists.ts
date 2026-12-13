import { specialistMarkSvg } from "@/components/agent-art/blob";
import { connectionLaneById } from "@/lib/connections/lanes";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/locales";
import { getMcpCatalogEntry } from "@/lib/mcp/catalog";
import { getSpecialistTemplate, HUB_SPECIALIST_TEMPLATES } from "@/lib/specialists/templates";
import type { SpecialistTemplate } from "@/lib/specialists/types";

/**
 * The pre-built agents a client can offer its organizations
 * (docs/client-api.md): the specialists of the Talent pool, described for a
 * picker in another product. The list is the Talent pool's own
 * (`HUB_SPECIALIST_TEMPLATES`), so a specialist we ship is in a client's list
 * on the same deploy, with nothing to keep in step. The two coding
 * specialists and Business Profile Ray are the exceptions (`keptOutOfTheApi`).
 *
 * Pure: the routes, the agent list and the tests use it.
 */

export type PublicSpecialist = {
  /** What `POST …/agents` takes as `specialist`. */
  id: string;
  name: string;
  description: string;
  category: string;
  avatar_url: string;
  /** Accounts it works with. Empty: it needs none. */
  connections: { service: string; label: string }[];
  /** Keys its owner adds to the agent computer's Keychain, beyond the model key. */
  keys: { name: string; required: boolean }[];
  /** `install`: adding it first installs its command-line tool, which takes minutes. */
  setup: "instant" | "install";
};

/**
 * The tools that sign a coding command-line tool in on a person's own
 * subscription: Claude Code Cody's and Codex Ada's.
 */
const SUBSCRIPTION_SIGN_IN_TOOLS: readonly string[] = ["claude_code_pull_token", "codex_pull_token"];

/**
 * Does an agent with these tools run a coding tool on a person's own Claude
 * or ChatGPT subscription? Such an agent is not reachable through the API at
 * all: its specialist is not in the list and cannot be added, and an agent
 * that holds one of the tools is not offered to a client's conversations even
 * when its owner shares it with everyone.
 *
 * The owner's decision of 2026-11-20. Neither runs on a model key, one
 * person's subscription would answer everyone in a client's conversation, and
 * how the two sign in is being settled for the Mac app and the cloud first
 * (docs/coding-tool-sign-in.md). By the tool, not the specialist's id: the
 * tool is what makes an agent one of these, in a copy or a hand-made agent too.
 */
export function runsOnAPersonalSubscription(toolNames: readonly string[] | null | undefined): boolean {
  return (toolNames ?? []).some((tool) => SUBSCRIPTION_SIGN_IN_TOOLS.includes(tool));
}

/**
 * Does an agent with these tools work with a Google Business Profile? Such an
 * agent is not reachable through the API either, by the same three doors
 * (Business Profile Ray is not in the list and cannot be added, and an agent
 * that holds one of the tools is not offered to a client's conversations).
 *
 * The owner's decision of 2026-11-27. Google's Business Profile API policies
 * forbid giving another company's software access through our project, and
 * reading is access too; the connection is the agent's, so everyone in a
 * client's conversation would reach the business's profile
 * (docs/integrations/google-business-profile.md). By the tool, as above: the
 * `gbp_*` tools travel as one bundle, on a copy or a hand-made agent too.
 */
export function usesGoogleBusinessProfile(toolNames: readonly string[] | null | undefined): boolean {
  return (toolNames ?? []).some((tool) => tool.startsWith("gbp_"));
}

/** An agent with these tools is not reachable through the API at all. */
export function keptOutOfTheApi(toolNames: readonly string[] | null | undefined): boolean {
  return runsOnAPersonalSubscription(toolNames) || usesGoogleBusinessProfile(toolNames);
}

export function clientSpecialistTemplates(): SpecialistTemplate[] {
  return HUB_SPECIALIST_TEMPLATES.filter((template) => !template.comingSoon && !keptOutOfTheApi(template.toolNames));
}

/**
 * The specialist a client named, by its current id only. A slug a specialist
 * was renamed away from still resolves inside the app, for agents installed
 * under it, but the list never showed it to a client.
 */
export function clientSpecialistTemplate(id: unknown): SpecialistTemplate | null {
  if (typeof id !== "string") return null;
  return clientSpecialistTemplates().find((template) => template.slug === id) ?? null;
}

/** `openai/gpt-…` is `openai`. */
export function modelProvider(model: string): string {
  const slash = model.indexOf("/");
  return slash > 0 ? model.slice(0, slash) : model;
}

export function specialistAvatarUrl(origin: string, specialistId: string): string {
  return `${origin}/api/v1/specialists/${encodeURIComponent(specialistId)}/avatar`;
}

/** The picture of an agent that came from a specialist; null for one an organization made itself. */
export function agentAvatarUrl(origin: string, agent: { templateId: string | null }): string | null {
  if (!agent.templateId) return null;
  // Through the template, so an agent installed under a slug its specialist was
  // renamed away from wears the specialist's picture of today.
  const template = getSpecialistTemplate(agent.templateId);
  // Only a specialist of the list has a picture at that address.
  return template && clientSpecialistTemplate(template.slug) ? specialistAvatarUrl(origin, template.slug) : null;
}

function specialistConnections(template: SpecialistTemplate): PublicSpecialist["connections"] {
  const found: PublicSpecialist["connections"] = [];
  for (const ref of template.lanes ?? []) {
    found.push({ service: ref.lane, label: connectionLaneById(ref.lane)?.brand ?? ref.lane });
  }
  for (const connection of template.connections) {
    if (connection.kind === "mcp") {
      found.push({ service: connection.catalogId, label: getMcpCatalogEntry(connection.catalogId)?.name ?? connection.catalogId });
    } else {
      found.push({ service: connection.provider, label: connectionLaneById(connection.provider)?.brand ?? connection.provider });
    }
  }
  // One specialist can reach one service two ways (freee: its data tools and
  // its receipt upload). A picker shows the service once.
  const seen = new Set<string>();
  return found.filter((connection) => {
    const key = connection.label.toLowerCase();
    if (seen.has(connection.service) || seen.has(key)) return false;
    seen.add(connection.service);
    seen.add(key);
    return true;
  });
}

export function publicSpecialist(template: SpecialistTemplate, locale: Locale, origin: string): PublicSpecialist {
  const copy = template.copy[locale] ?? template.copy[DEFAULT_LOCALE];
  return {
    id: template.slug,
    name: copy.name,
    description: copy.description,
    category: template.category,
    avatar_url: specialistAvatarUrl(origin, template.slug),
    connections: specialistConnections(template),
    keys: (template.requiredSecrets ?? []).map((secret) => ({ name: secret.key, required: secret.optional !== true })),
    setup: template.provision.kind === "cli" ? "install" : "instant",
  };
}

export function listPublicSpecialists(locale: Locale, origin: string): PublicSpecialist[] {
  return clientSpecialistTemplates().map((template) => publicSpecialist(template, locale, origin));
}

/**
 * A specialist's mark as a picture file. The app inlines this markup into its
 * own pages, where it needs no namespace and takes its size from the page; a
 * file opened by itself needs both.
 */
export function specialistAvatarSvg(specialistId: string): string | null {
  const template = clientSpecialistTemplate(specialistId);
  if (!template) return null;
  return specialistMarkSvg(template.slug).replace(
    "<svg ",
    '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" role="img" ',
  );
}

// ---------------------------------------------------------------------------
// Adding one to an agent computer

/** An agent row as the add decision reads it. */
export type AgentForAdd = {
  slug: string;
  name: string;
  kind: string;
  run_visibility: string;
  template_id: string | null;
  created_at: string;
};

export type AddAgentPlan =
  /** The agent computer already has it, shared with everyone: that agent is the answer. */
  | { kind: "existing"; slug: string }
  /** It has this specialist where a new one would go, and its owner has not shared it with everyone. */
  | { kind: "not_shared"; slug: string }
  /** An agent that is not this specialist is where a new one would go. */
  | { kind: "taken"; slug: string }
  /** Make it: `slug` is the id it gets. */
  | { kind: "create"; slug: string };

function shared(agent: AgentForAdd): boolean {
  return agent.kind === "standard" && agent.run_visibility === "public";
}

/**
 * An agent a client's conversations may use: one that runs on the agent
 * computer, that its owner shares with everyone there, and that is not kept
 * out of the API (`keptOutOfTheApi`: a person's own subscription, a Google
 * Business Profile). A private agent is its owner's; nobody outside the agent
 * computer gets to run it.
 */
export function agentOpenToClients(agent: {
  kind: string;
  run_visibility: string;
  tool_names?: readonly string[] | null;
}): boolean {
  return agent.kind === "standard" && agent.run_visibility === "public" && !keptOutOfTheApi(agent.tool_names);
}

/**
 * What adding `template` to an agent computer should do, from the agents on
 * record there.
 *
 * An agent added through the API is the one the whole agent computer shares,
 * so it takes the specialist's own id as its slug, not a member's
 * `<id>-<hash>` copy. A member's private copy is left alone: adding the
 * specialist never shares it, and never rewrites it. Nor is any other agent
 * that already sits where the new one would go.
 *
 * `adoptsByName` is for the one installer that finds its agent by name when
 * asked for the shared one (Lark's): an agent it would take over, and reset,
 * must stop the add.
 *
 * The record does not say whether an agent was archived: that is known only on
 * the agent computer. An archived agent reads as there.
 */
export function planAddAgent(
  agents: readonly AgentForAdd[],
  template: Pick<SpecialistTemplate, "slug" | "legacySlugs">,
  adoptsByName: (agent: Pick<AgentForAdd, "slug" | "name">) => boolean = () => false,
): AddAgentPlan {
  const ids = new Set([template.slug, ...(template.legacySlugs ?? [])]);
  const isThis = (agent: AgentForAdd) => agent.template_id !== null && ids.has(agent.template_id);
  const own = agents.find((agent) => agent.slug === template.slug);
  if (own) {
    if (!isThis(own)) return { kind: "taken", slug: own.slug };
    return shared(own) ? { kind: "existing", slug: own.slug } : { kind: "not_shared", slug: own.slug };
  }
  const sharedCopy = agents
    .filter((agent) => isThis(agent) && shared(agent))
    .sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
  if (sharedCopy) return { kind: "existing", slug: sharedCopy.slug };
  const adopted = agents.find(adoptsByName);
  if (adopted) return { kind: isThis(adopted) ? "not_shared" : "taken", slug: adopted.slug };
  return { kind: "create", slug: template.slug };
}

/**
 * The agent on the agent computer itself that making `template`'s shared agent
 * would overwrite, or null. Asked just before the agent is made, of the agent
 * computer's own list: the installer writes over whatever holds the slug
 * there, and the record can lag behind it (an agent made a moment ago, an
 * archived one whose row is gone).
 */
export function agentInTheWay<T extends { slug: string; name?: string | null }>(
  onComputer: readonly T[],
  template: Pick<SpecialistTemplate, "slug">,
  adoptsByName: (agent: { slug: string; name: string }) => boolean = () => false,
): T | null {
  return (
    onComputer.find((agent) => agent.slug === template.slug || adoptsByName({ slug: agent.slug, name: agent.name ?? "" })) ??
    null
  );
}

/** The Keychain name of the key a model needs, or null when it runs without one of ours to check. */
export function modelKeyName(model: string): string | null {
  const provider = modelProvider(model);
  if (provider === "openai") return "OPENAI_API_KEY";
  if (provider === "anthropic") return "ANTHROPIC_API_KEY";
  return null;
}
