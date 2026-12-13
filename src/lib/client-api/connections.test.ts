import assert from "node:assert/strict";
import { test } from "node:test";

import { CONNECTION_LANES, connectionLanesForAgent } from "../connections/lanes";
import {
  CONNECTION_KEPT,
  MEMBER_ONLY_SERVICES,
  laneConnection,
  mergeConnections,
  toolServerStatus,
  type PublicConnection,
} from "./connection-rules";
import { clientSpecialistTemplates, publicSpecialist } from "./specialists";

test("a sign-in service is connected as the account it names", () => {
  assert.deepEqual(laneConnection("gws", { status: "active", accountEmail: " taro@example.com ", source: "agent" }), {
    status: "connected",
    account: "taro@example.com",
  });
  assert.deepEqual(laneConnection("github", { status: "active", accountEmail: "@octocat", source: "agent" }), {
    status: "connected",
    account: "@octocat",
  });
  // LinkedIn, YouTube and TikTok have no `source` other than the agent's own.
  assert.deepEqual(laneConnection("youtube", { status: "active", accountEmail: "Our Channel · taro@example.com", source: "agent" }), {
    status: "connected",
    account: "Our Channel · taro@example.com",
  });
});

test("the owner's own account is not the agent's: a client's conversation never gets it", () => {
  assert.deepEqual(laneConnection("gws", { status: "active", accountEmail: "owner@example.com", source: "member" }), {
    status: "not_connected",
    account: null,
  });
});

test("not connected, broken and cannot-say are three different answers", () => {
  assert.equal(laneConnection("freee", { status: "disconnected", accountEmail: null, source: null }).status, "not_connected");
  // Started and never finished.
  assert.equal(laneConnection("freee", { status: "pending", accountEmail: null, source: "agent" }).status, "not_connected");
  assert.deepEqual(laneConnection("freee", { status: "error", accountEmail: "taro@example.com", source: "agent" }), {
    status: "error",
    account: null,
  });
  // No answer at all: the agent computer is asleep, or the read failed.
  assert.deepEqual(laneConnection("x", null), { status: "unknown", account: null });
  // A sign-in kept on the agent computer that could not be read.
  assert.equal(laneConnection("github", { status: null }).status, "unknown");
});

test("a pasted key is connected and names no account", () => {
  // The agent's own key.
  assert.deepEqual(laneConnection("exa", { status: "active", source: "agent", keyHint: "exa-…9f2c" }), {
    status: "connected",
    account: null,
  });
  // The key the whole agent computer shares: a turn in a client's conversation has it too.
  assert.deepEqual(laneConnection("exa", { status: "active", source: "workspace", keyHint: null }), {
    status: "connected",
    account: null,
  });
  assert.equal(laneConnection("salesforce", { status: "disconnected", source: null }).status, "not_connected");
  assert.equal(laneConnection("aws", { status: "active", source: "agent", keyHint: "AKIA…ABCD" }).account, null);
});

test("each service names its account its own way", () => {
  assert.equal(laneConnection("x", { status: "active", source: "agent", accountHandle: "@brand", keyHint: "@brand" }).account, "@brand");
  assert.equal(laneConnection("line", { status: "active", displayName: "Cafe Sora", basicId: "@038rxjgm" }).account, "Cafe Sora · @038rxjgm");
  assert.equal(laneConnection("line", { status: "active", displayName: null, basicId: "@038rxjgm" }).account, "@038rxjgm");
  // freee's `displayName` is its plan, not an account.
  assert.equal(laneConnection("freee", { status: "active", accountEmail: null, displayName: "professional", source: "agent" }).account, null);
});

test("a service that works only for a member is unavailable, however it is connected", () => {
  // Slack's token is for the person who connected it; funfo POS needs to know who asks.
  assert.deepEqual(laneConnection("slack", { status: "active", userName: "Mei Tanaka", teamName: "Acme" }), {
    status: "unavailable",
    account: null,
  });
  assert.deepEqual(laneConnection("funfo-pos", { status: "active", orgId: "org_42", storeCount: 3 }), {
    status: "unavailable",
    account: null,
  });
  assert.equal(laneConnection("slack", null).status, "unavailable");
  assert.deepEqual([...MEMBER_ONLY_SERVICES].sort(), ["funfo-pos", "slack"]);
});

test("Lark is connected when its app is set up and every area its specialist needs is granted", () => {
  // No areas to grant: the app bound is enough.
  assert.deepEqual(laneConnection("lark", { stage: "login", app: "Leo Bot" }, []), { status: "connected", account: "Leo Bot" });
  assert.deepEqual(laneConnection("lark", { stage: "ready", app: "Leo Bot", userScopes: ["calendar:calendar:read"] }, ["calendar"]), {
    status: "connected",
    account: "Leo Bot",
  });
  // An area is missing.
  assert.equal(laneConnection("lark", { stage: "ready", app: "Leo Bot", userScopes: [] }, ["calendar"]).status, "not_connected");
  assert.equal(laneConnection("lark", { stage: "login", app: "Leo Bot" }, ["calendar"]).status, "not_connected");
  assert.equal(laneConnection("lark", { stage: "none" }, []).status, "not_connected");
  // No stage: the agent computer gave no answer.
  assert.equal(laneConnection("lark", {}, []).status, "unknown");
});

test("a tool server is connected only through the agent's own sign-in", () => {
  assert.equal(toolServerStatus("active", true), "connected");
  assert.equal(toolServerStatus("pending", true), "not_connected");
  assert.equal(toolServerStatus("error", true), "error");
  assert.equal(toolServerStatus(null, true), "not_connected");
  // The server is there, and this agent has no sign-in to it.
  assert.equal(toolServerStatus("active", false), "not_connected");
});

test("one entry per service and type, and several servers under one id say their worst", () => {
  const entry = (overrides: Partial<PublicConnection>): PublicConnection => ({
    service: "zapier",
    label: "Zapier",
    type: "tool_server",
    status: "connected",
    account: "taro@example.com",
    ...overrides,
  });
  assert.deepEqual(mergeConnections([entry({}), entry({ status: "not_connected", account: null })]), [
    entry({ status: "not_connected", account: null }),
  ]);
  assert.deepEqual(mergeConnections([entry({ account: null }), entry({ account: "hana@example.com" })]), [
    entry({ account: "hana@example.com" }),
  ]);
  assert.equal(mergeConnections([entry({ status: "unknown", account: null }), entry({ status: "error", account: null })])[0]?.status, "error");
  // freee: the account for receipts and the tool server for its data are two sign-ins.
  const freee = mergeConnections([
    entry({ service: "freee", label: "freee", type: "account" }),
    entry({ service: "freee", label: "freee", type: "tool_server", status: "not_connected", account: null }),
  ]);
  assert.deepEqual(freee.map((connection) => [connection.type, connection.status]), [
    ["account", "connected"],
    ["tool_server", "not_connected"],
  ]);
});

test("every service is placed: kept with us, or on the agent computer", () => {
  for (const lane of CONNECTION_LANES) {
    assert.ok(CONNECTION_KEPT[lane.id] === "record" || CONNECTION_KEPT[lane.id] === "computer", lane.id);
  }
  assert.equal(Object.keys(CONNECTION_KEPT).length, CONNECTION_LANES.length);
});

test("an added specialist's connections carry the service ids the specialist list named", () => {
  for (const template of clientSpecialistTemplates()) {
    const listed = publicSpecialist(template, "en", "https://app.test").connections.map((connection) => connection.service).sort();
    const accounts = connectionLanesForAgent({ tool_names: template.toolNames, template_id: template.slug, slug: template.slug })
      .filter((lane) => lane.checklistRow)
      .map((lane) => lane.id as string);
    const servers = template.connections.flatMap((connection) => (connection.kind === "mcp" ? [connection.catalogId] : []));
    assert.deepEqual([...new Set([...accounts, ...servers])].sort(), listed, template.slug);
  }
});
