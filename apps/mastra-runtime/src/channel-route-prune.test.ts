import assert from "node:assert/strict";
import { test } from "node:test";

import { Mastra } from "@mastra/core/mastra";

import { pruneAgentChannelRoutes } from "./channel-route-prune.js";

/**
 * Mastra appends an agent's channel webhook routes on every `addAgent` and
 * never takes them out, and each route holds the agent it was made for. A
 * reload re-adds every agent, so the list (and every old agent build) grew
 * with each one until the server ran out of JavaScript memory
 * (2026-11-17).
 */

const route = (path: string, build: string) => ({
  path,
  method: "POST" as const,
  requiresAuth: false,
  // Stands in for the handler closure that pins one build of the agent.
  build,
  createHandler: async () => async () => new Response(build),
});

const webhook = (slug: string, platform: string, build: string) =>
  route(`/api/agents/${slug}/channels/${platform}/webhook`, build);

function mastraWith(routes: ReturnType<typeof route>[]) {
  return new Mastra({ agents: {}, server: { apiRoutes: routes } });
}

const builds = (mastra: Mastra) =>
  ((mastra.getServer()?.apiRoutes ?? []) as unknown as ReturnType<typeof route>[]).map(
    (entry) => `${entry.path}#${entry.build}`,
  );

test("only the newest route of each agent survives a reload", () => {
  const mastra = mastraWith([
    webhook("leader", "agentos", "build-1"),
    webhook("hiro", "agentos", "build-1"),
    webhook("leader", "agentos", "build-2"),
    webhook("hiro", "agentos", "build-2"),
    webhook("leader", "agentos", "build-3"),
    webhook("hiro", "agentos", "build-3"),
  ]);
  assert.equal(pruneAgentChannelRoutes(mastra, new Set(["leader", "hiro"])), 4);
  assert.deepEqual(builds(mastra), [
    "/api/agents/leader/channels/agentos/webhook#build-3",
    "/api/agents/hiro/channels/agentos/webhook#build-3",
  ]);
});

test("each platform of an agent keeps its own newest route", () => {
  const mastra = mastraWith([
    webhook("lin", "agentos", "build-1"),
    webhook("lin", "line", "build-1"),
    webhook("lin", "agentos", "build-2"),
    webhook("lin", "line", "build-2"),
  ]);
  assert.equal(pruneAgentChannelRoutes(mastra, new Set(["lin"])), 2);
  assert.deepEqual(builds(mastra), [
    "/api/agents/lin/channels/agentos/webhook#build-2",
    "/api/agents/lin/channels/line/webhook#build-2",
  ]);
});

test("a deleted agent's routes go, even its newest", () => {
  const mastra = mastraWith([webhook("gone", "agentos", "build-1"), webhook("leader", "agentos", "build-1")]);
  assert.equal(pruneAgentChannelRoutes(mastra, new Set(["leader"])), 1);
  assert.deepEqual(builds(mastra), ["/api/agents/leader/channels/agentos/webhook#build-1"]);
});

test("routes that aren't an agent's channel webhook are left alone", () => {
  const mastra = mastraWith([
    route("/slack/events/:webhookId", "slack"),
    route("/slack/oauth/callback", "slack"),
    // Looks close, but is not the webhook path Mastra generates.
    route("/api/agents/leader/channels/agentos/other", "custom"),
    webhook("leader", "agentos", "build-1"),
    webhook("leader", "agentos", "build-2"),
  ]);
  assert.equal(pruneAgentChannelRoutes(mastra, new Set(["leader"])), 1);
  assert.deepEqual(builds(mastra), [
    "/slack/events/:webhookId#slack",
    "/slack/oauth/callback#slack",
    "/api/agents/leader/channels/agentos/other#custom",
    "/api/agents/leader/channels/agentos/webhook#build-2",
  ]);
});

test("the array Mastra holds is the one edited", () => {
  const mastra = mastraWith([webhook("leader", "agentos", "build-1"), webhook("leader", "agentos", "build-2")]);
  const before = mastra.getServer()?.apiRoutes;
  pruneAgentChannelRoutes(mastra, new Set(["leader"]));
  assert.equal(mastra.getServer()?.apiRoutes, before);
  assert.equal(before?.length, 1);
});

test("nothing to do without a server config or with a clean list", () => {
  assert.equal(pruneAgentChannelRoutes(new Mastra({ agents: {} }), new Set(["leader"])), 0);
  const mastra = mastraWith([webhook("leader", "agentos", "build-1")]);
  assert.equal(pruneAgentChannelRoutes(mastra, new Set(["leader"])), 0);
  assert.equal(builds(mastra).length, 1);
});
