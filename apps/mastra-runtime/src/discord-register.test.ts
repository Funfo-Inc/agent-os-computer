import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";

import type { RuntimeState } from "./agents.js";
import {
  DiscordCredentialError,
  discordInviteUrl,
  discordSecretKeys,
  fetchDiscordApplication,
  inspectDiscordApplication,
  registerDiscordChannel,
} from "./discord-register.js";
import type { RuntimeSecretStore } from "./secrets.js";

const MESSAGE_CONTENT_LIMITED = 1 << 19;

function app(overrides: Record<string, unknown> = {}) {
  return {
    id: "1234567890",
    name: "Acme Helper",
    icon: null,
    verify_key: "a".repeat(64),
    flags: MESSAGE_CONTENT_LIMITED,
    bot_public: false,
    bot: { id: "1234567890", username: "acme-helper", avatar: "abc" },
    ...overrides,
  };
}

describe("inspectDiscordApplication", () => {
  it("reads the app id, public key and bot identity from the token's application", () => {
    const result = inspectDiscordApplication(app());
    assert.equal(result.applicationId, "1234567890");
    assert.equal(result.publicKey, "a".repeat(64));
    assert.equal(result.bot.name, "acme-helper");
    assert.equal(result.bot.avatarUrl, "https://cdn.discordapp.com/avatars/1234567890/abc.png");
    assert.equal(result.bot.inviteUrl, discordInviteUrl("1234567890"));
  });

  it("accepts either Message Content flag (verified or not)", () => {
    assert.doesNotThrow(() => inspectDiscordApplication(app({ flags: 1 << 18 })));
  });

  it("refuses an app without the Message Content intent — Discord would refuse the login", () => {
    assert.throws(
      () => inspectDiscordApplication(app({ flags: 0 })),
      (err: unknown) => err instanceof DiscordCredentialError && /Message Content Intent/.test(err.message),
    );
  });

  it("refuses a public bot, which anyone could add to their own server", () => {
    assert.throws(
      () => inspectDiscordApplication(app({ bot_public: true })),
      (err: unknown) => err instanceof DiscordCredentialError && /Public Bot/.test(err.message),
    );
  });
});

describe("discordInviteUrl", () => {
  it("asks for the bot scope with exactly the permissions the agent uses", () => {
    const url = new URL(discordInviteUrl("42"));
    assert.equal(url.origin + url.pathname, "https://discord.com/oauth2/authorize");
    assert.equal(url.searchParams.get("client_id"), "42");
    assert.equal(url.searchParams.get("scope"), "bot");
    const bits = BigInt(url.searchParams.get("permissions") ?? "0");
    const has = (bit: bigint) => (bits & (1n << bit)) !== 0n;
    for (const bit of [6n, 10n, 11n, 14n, 15n, 16n, 35n, 38n]) assert.ok(has(bit), `bit ${bit}`);
    // Nothing administrative.
    assert.equal(has(3n), false, "ADMINISTRATOR");
    assert.equal(has(13n), false, "MANAGE_MESSAGES");
  });
});

describe("discordSecretKeys", () => {
  it("upper-cases the slug and collapses non-alphanumerics", () => {
    assert.deepEqual(discordSecretKeys("my-agent-2"), {
      botToken: "DISCORD_BOT_TOKEN__MY_AGENT_2",
      applicationId: "DISCORD_APPLICATION_ID__MY_AGENT_2",
      publicKey: "DISCORD_PUBLIC_KEY__MY_AGENT_2",
    });
  });
});

describe("fetchDiscordApplication", () => {
  function stubFetch(t: TestContext, response: Response): Array<RequestInit | undefined> {
    const calls: Array<RequestInit | undefined> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      calls.push(init);
      return response;
    }) as typeof fetch;
    t.after(() => {
      globalThis.fetch = originalFetch;
    });
    return calls;
  }

  it("authenticates as the bot", async (t) => {
    const calls = stubFetch(
      t,
      new Response(JSON.stringify(app()), { status: 200, headers: { "content-type": "application/json" } }),
    );
    await fetchDiscordApplication("tok");
    assert.equal((calls[0]?.headers as Record<string, string>).Authorization, "Bot tok");
  });

  it("turns a rejected token into a credential error the operator can act on", async (t) => {
    stubFetch(t, new Response(JSON.stringify({ message: "401: Unauthorized" }), { status: 401 }));
    await assert.rejects(() => fetchDiscordApplication("bad"), DiscordCredentialError);
  });
});

describe("registerDiscordChannel", () => {
  it("refuses a bot another agent is already listening as — both would answer every message", async (t) => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(app()), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
    const otherKey = discordSecretKeys("other").applicationId;
    process.env[otherKey] = "1234567890";
    t.after(() => {
      globalThis.fetch = originalFetch;
      delete process.env[otherKey];
    });
    const listening = { getChannels: () => ({ hasAdapter: (name: string) => name === "discord" }) };
    const state = { agents: new Map([["other", listening]]) } as unknown as RuntimeState;

    await assert.rejects(
      () =>
        registerDiscordChannel(
          { state, store: {} as RuntimeSecretStore },
          { agentSlug: "mine", botToken: "tok" },
        ),
      (err: unknown) => err instanceof DiscordCredentialError && /already connected to the agent "other"/.test(err.message),
    );
  });
});
