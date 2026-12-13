import { connectionLanesForAgent, type ConnectionLaneId } from "@/lib/connections/lanes";

/**
 * What a stranger reaches on an agent that is open to the public: an email
 * address, or a LINE or iMessage line that answers anyone
 * (docs/channels/visitor-turns.md).
 *
 * A visitor's turn has the tools listed on the agent, and an account connected
 * to the agent answers whoever asks (docs/security/connection-fallback.md). So
 * the exposure is the agent's own accounts, its tool servers, and its browser.
 * The owner decides whether to open such an agent; the settings where they do
 * say what goes with it (the owner's call of 2026-11-27: warn, don't block).
 *
 * Pure: the Channels tab, the LINE card and the tests use it.
 */

/**
 * Every connection lane, and whether a visitor's message reaches the account
 * behind it. Reached: the lanes whose tools call the service on the agent's
 * own connection. Not reached:
 * - command-line sign-ins (GitHub, Lark, Claude Code, Salesforce, AWS,
 *   Supabase, Vercel): a visitor has no command line, and the "Let it run
 *   commands" switch carries its own warning;
 * - Slack and funfo POS, which act only for a member, and a visitor is none;
 * - LINE, which is the channel itself (its account tools are withheld);
 * - Exa, a search key;
 * - website sign-ins: the tools that type a saved password are withheld. The
 *   browser itself is counted apart (`browser`).
 *
 * A record over every lane id on purpose: a new lane does not compile until
 * someone says which side it is on.
 */
const VISITOR_REACHES_LANE: Record<ConnectionLaneId, boolean> = {
  gbp: true,
  freee: true,
  gws: true,
  "google-ads": true,
  "google-analytics": true,
  x: true,
  facebook: true,
  instagram: true,
  // Reports only: a visitor's turn never gets a tool that changes ads.
  "meta-ads": true,
  linkedin: true,
  youtube: true,
  tiktok: true,
  "mf-expense": true,
  github: false,
  "funfo-pos": false,
  lark: false,
  "claude-code": false,
  exa: false,
  salesforce: false,
  aws: false,
  supabase: false,
  vercel: false,
  cloudflare: false,
  "browser-credential": false,
  slack: false,
  line: false,
};

export type PublicExposure = {
  /** Brand names of the accounts a visitor's message reaches, in the lanes' order. */
  accounts: string[];
  /** The agent lists tool servers (MCP), which a visitor's turn gets too. */
  toolServers: boolean;
  /** The agent drives a browser, with whatever sites it is signed in to. */
  browser: boolean;
};

export function publicExposure(agent: {
  toolNames?: readonly string[] | null;
  templateId?: string | null;
  slug?: string | null;
  mcpClientIds?: readonly string[] | null;
}): PublicExposure {
  const tools = agent.toolNames ?? [];
  const accounts = connectionLanesForAgent({
    tool_names: tools,
    template_id: agent.templateId ?? null,
    slug: agent.slug ?? null,
  })
    .filter((lane) => VISITOR_REACHES_LANE[lane.id])
    .map((lane) => lane.brand);
  return {
    accounts,
    toolServers: (agent.mcpClientIds ?? []).length > 0,
    browser: tools.some((tool) => tool.startsWith("browser_")),
  };
}

/** Is there anything to warn about? */
export function hasPublicExposure(exposure: PublicExposure): boolean {
  return exposure.accounts.length > 0 || exposure.toolServers || exposure.browser;
}
