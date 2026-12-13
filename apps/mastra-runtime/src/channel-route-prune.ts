// Mastra keeps a webhook route for every agent it was ever given.
//
// `addAgent` appends the agent's channel webhook routes to the server config
// (`apiRoutes`), and `removeAgent` leaves them there. Each route's handler
// closes over that agent's AgentChannels, and through it the whole agent:
// tools, memory, model, prompt. A reload rebuilds EVERY agent, and every agent
// carries the `agentos` adapter, so each reload kept the previous build of
// every agent alive for the life of the process. On 2026-11-17, 27
// reloads in 15 hours filled the server's JavaScript heap; runs were held to
// one at a time for three hours, then the server was killed.
//
// Nothing serves these routes after boot: the Hono adapter reads `apiRoutes`
// once at init, and server.ts mounts its own
// `/api/agents/:agentId/channels/<platform>/webhook` handlers that look the
// agent up per request. So the list only has to stop growing. What stays is
// what a fresh boot would hold: the newest route of each agent still
// registered, and every route that isn't an agent's channel webhook (the
// Slack provider's `/slack/*`).

const AGENT_CHANNEL_WEBHOOK = /^\/api\/agents\/([^/]+)\/channels\/[^/]+\/webhook$/;

type RouteLike = { path?: unknown; method?: unknown };
type ServerLike = { apiRoutes?: unknown } | undefined;

/** The agent a Mastra channel webhook route belongs to, or null for any other route. */
function routeAgent(route: RouteLike): string | null {
  if (typeof route?.path !== "string") return null;
  return AGENT_CHANNEL_WEBHOOK.exec(route.path)?.[1] ?? null;
}

/**
 * Drop the channel webhook routes of agent builds that were replaced or
 * removed. Edits the array in place: Mastra hands out the one it holds.
 * Returns how many routes were dropped.
 */
export function pruneAgentChannelRoutes(
  mastra: { getServer(): ServerLike },
  liveSlugs: ReadonlySet<string>,
): number {
  const routes = mastra.getServer()?.apiRoutes;
  if (!Array.isArray(routes) || routes.length === 0) return 0;
  const list = routes as RouteLike[];
  const newest = new Map<string, number>();
  list.forEach((route, index) => {
    if (routeAgent(route) != null) newest.set(`${String(route.method)} ${String(route.path)}`, index);
  });
  const kept = list.filter((route, index) => {
    const slug = routeAgent(route);
    if (slug == null) return true;
    return liveSlugs.has(slug) && newest.get(`${String(route.method)} ${String(route.path)}`) === index;
  });
  const dropped = list.length - kept.length;
  if (dropped > 0) list.splice(0, list.length, ...kept);
  return dropped;
}
