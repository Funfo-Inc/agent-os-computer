import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import type { SlackInstallation } from "@mastra/slack";

import { slackBotInfoForAgent, type SlackInstallationSource } from "./slack-bot-info.js";

// The stored install carries secrets alongside the identity; these tests exist
// mostly to pin that only the safe subset ever comes back out.
function installation(overrides: Partial<SlackInstallation> = {}): SlackInstallation {
  return {
    id: "install-1",
    agentId: "aya",
    webhookId: "hook-1",
    configHash: "hash",
    installedAt: new Date("2026-07-01T00:00:00.000Z"),
    appId: "A0123456789",
    clientId: "123.456",
    clientSecret: "SECRET-client",
    signingSecret: "SECRET-signing",
    teamId: "T0123",
    teamName: "Acme",
    botToken: "xoxb-SECRET",
    botUserId: "U0BOT",
    ...overrides,
  };
}

function source(install: SlackInstallation | null): SlackInstallationSource {
  return { getInstallation: async () => install };
}

let restoreFetch: (() => void) | null = null;

function stubUsersInfo(body: unknown, capture?: { url?: string; auth?: string }) {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    if (capture) {
      capture.url = String(input);
      capture.auth = new Headers(init?.headers).get("authorization") ?? undefined;
    }
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  restoreFetch = () => {
    globalThis.fetch = original;
  };
}

afterEach(() => {
  restoreFetch?.();
  restoreFetch = null;
});

describe("slackBotInfoForAgent", () => {
  it("returns the identity without any secrets", async () => {
    const capture: { url?: string; auth?: string } = {};
    stubUsersInfo(
      {
        ok: true,
        user: {
          name: "acme-assistant",
          real_name: "Aya",
          profile: { display_name: "Aya", image_192: "https://cdn.slack/aya.png" },
        },
      },
      capture,
    );

    // A fresh bot user id per test keeps the module's profile cache from
    // answering for a later case.
    const bot = await slackBotInfoForAgent(
      source(installation({ botUserId: "U-secrets" })),
      "aya",
    );

    assert.deepEqual(bot, {
      appId: "A0123456789",
      botUserId: "U-secrets",
      name: "Aya",
      avatarUrl: "https://cdn.slack/aya.png",
      teamId: "T0123",
      teamName: "Acme",
    });
    const serialized = JSON.stringify(bot);
    for (const secret of ["xoxb-SECRET", "SECRET-client", "SECRET-signing"]) {
      assert.ok(!serialized.includes(secret), `leaked ${secret}`);
    }
    // The bot token is the credential for the lookup, and nothing else.
    assert.equal(capture.auth, "Bearer xoxb-SECRET");
    assert.ok(capture.url?.includes("user=U-secrets"));
  });

  it("still identifies the app when the profile lookup fails", async () => {
    stubUsersInfo({ ok: false, error: "invalid_auth" });
    const bot = await slackBotInfoForAgent(
      source(installation({ botUserId: "U-nofetch" })),
      "aya",
    );
    // App id + workspace are enough to answer "which bot is this?" in the card.
    assert.equal(bot?.appId, "A0123456789");
    assert.equal(bot?.teamName, "Acme");
    assert.equal(bot?.name, null);
    assert.equal(bot?.avatarUrl, null);
  });

  it("prefers an explicit connect-time name over the fetched profile", async () => {
    stubUsersInfo({
      ok: true,
      user: { profile: { display_name: "profile-name", image_72: "https://cdn.slack/x.png" } },
    });
    const bot = await slackBotInfoForAgent(
      source(installation({ botUserId: "U-named", name: "Explicit Name" })),
      "aya",
    );
    assert.equal(bot?.name, "Explicit Name");
  });

  it("returns null for an agent with no install, and for no provider", async () => {
    assert.equal(await slackBotInfoForAgent(source(null), "aya"), null);
    assert.equal(await slackBotInfoForAgent(null, "aya"), null);
  });

  it("never throws when the installation lookup itself fails", async () => {
    const broken: SlackInstallationSource = {
      getInstallation: async () => {
        throw new Error("storage offline");
      },
    };
    assert.equal(await slackBotInfoForAgent(broken, "aya"), null);
  });
});
