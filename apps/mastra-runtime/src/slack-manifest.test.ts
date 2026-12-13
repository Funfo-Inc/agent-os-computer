import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildAgentSlackManifest,
  manifestAllowsDirectMessages,
  manifestHasAgentView,
} from "./slack-manifest.js";
import { isAgentViewRejection, SlackRegisterError } from "./slack-register.js";

describe("slack manifest (agent_view)", () => {
  const manifest = buildAgentSlackManifest({
    name: "Research Sidekick",
    agentSlug: "research-sidekick",
    description: "Digs through sources and reports back.",
    webhookUrl: "https://runtime.example.com/api/agents/research/channels/slack/webhook",
    oauthRedirectUrl: "https://runtime.example.com/api/channels/slack/oauth/callback",
  });
  const features = manifest.features as Record<string, unknown>;
  const settings = manifest.settings as {
    event_subscriptions: Record<string, unknown>;
    interactivity: Record<string, unknown>;
  };

  it("declares agent_view and never the deprecated assistant_view", () => {
    // Slack rejects assistant_view for newly created apps — every connect
    // mints a new app, so emitting it would break every future connect.
    assert.equal(features.assistant_view, undefined);
    assert.deepEqual(features.agent_view, {
      agent_description: "Digs through sources and reports back.",
    });
  });

  it("routes events and interactivity to the per-agent webhook", () => {
    assert.equal(
      settings.event_subscriptions.request_url,
      "https://runtime.example.com/api/agents/research/channels/slack/webhook",
    );
    assert.equal(
      settings.interactivity.request_url,
      "https://runtime.example.com/api/agents/research/channels/slack/webhook",
    );
    const events = settings.event_subscriptions.bot_events as string[];
    // The DM/mention/channel-message set the adapter consumes, plus the
    // agent_view signals (Messages-tab open + folded context).
    for (const required of [
      "message.im",
      "app_mention",
      "message.channels",
      "app_home_opened",
      "app_context_changed",
    ]) {
      assert.ok(events.includes(required), `missing bot event ${required}`);
    }
    // The legacy assistant_view thread events must be gone.
    assert.ok(!events.some((e) => e.startsWith("assistant_thread")));
  });

  it("keeps the scopes the adapter's inbound/outbound paths need", () => {
    const oauth = manifest.oauth_config as { redirect_urls: string[]; scopes: { bot: string[] } };
    for (const required of ["chat:write", "im:history", "reactions:write", "users:read", "assistant:write"]) {
      assert.ok(oauth.scopes.bot.includes(required), `missing scope ${required}`);
    }
    assert.deepEqual(oauth.redirect_urls, [
      "https://runtime.example.com/api/channels/slack/oauth/callback",
    ]);
  });

  it("enables the Messages tab (agent conversations render there)", () => {
    assert.deepEqual(features.app_home, {
      home_tab_enabled: false,
      messages_tab_enabled: true,
      messages_tab_read_only_enabled: false,
    });
  });

  it("clamps overlong names and descriptions to Slack's limits", () => {
    const long = buildAgentSlackManifest({
      name: "An Agent With A Name Far Beyond Slack's Thirty-Five Character App Limit",
      agentSlug: "long-name-agent",
      description: "d".repeat(400),
      webhookUrl: "https://r.example.com/w",
      oauthRedirectUrl: "https://r.example.com/cb",
    });
    const display = long.display_information as { name: string; description: string };
    const longFeatures = long.features as {
      bot_user: { display_name: string };
      agent_view: { agent_description: string };
    };
    // Byte length, not `.length` — see the Japanese cases below for why.
    assert.ok(Buffer.byteLength(display.name) <= 35);
    assert.ok(Buffer.byteLength(display.description) <= 140);
    assert.ok(Buffer.byteLength(longFeatures.bot_user.display_name) <= 80);
    assert.ok(Buffer.byteLength(longFeatures.agent_view.agent_description) <= 300);
  });

  // Slack measures these limits in BYTES. A Japanese description well under
  // 140 CHARACTERS is comfortably over 140 bytes, and the old `.length` clamp
  // passed it straight through to `apps.manifest.create`, which answered
  // "The short description is too long".
  it("clamps a Japanese description by bytes, not characters", () => {
    const description =
      "LINE 公式アカウントを運用します。届いたメッセージに応対し、連絡できる相手を把握し、お知らせを送信します。";
    // The exact shape that failed: short by character count, long by bytes.
    assert.ok(description.length < 140);
    assert.ok(Buffer.byteLength(description) > 140);

    const ja = buildAgentSlackManifest({
      name: "LINE スペシャリスト",
      agentSlug: "line-c639fcc9",
      description,
      webhookUrl: "https://r.example.com/w",
      oauthRedirectUrl: "https://r.example.com/cb",
    });
    const display = ja.display_information as { name: string; description: string };
    const features = ja.features as {
      bot_user: { display_name: string };
      agent_view: { agent_description: string };
    };
    assert.ok(Buffer.byteLength(display.description) <= 140);
    assert.ok(Buffer.byteLength(display.name) <= 35);
    assert.ok(Buffer.byteLength(features.agent_view.agent_description) <= 300);
    // Truncation must not split a character into invalid bytes.
    assert.doesNotMatch(display.description, /�/);
  });

  it("reduces the bot handle to what Slack accepts, keeping the app name intact", () => {
    // Slack rejected `display_name: "LINE スペシャリスト"` with an error that
    // carried no message, so there was nothing to relay to the operator.
    const ja = buildAgentSlackManifest({
      name: "LINE スペシャリスト",
      agentSlug: "line-c639fcc9",
      webhookUrl: "https://r.example.com/w",
      oauthRedirectUrl: "https://r.example.com/cb",
    });
    const display = ja.display_information as { name: string };
    const bot = (ja.features as { bot_user: { display_name: string } }).bot_user;
    assert.equal(bot.display_name, "LINE");
    // Only the handle is constrained — the app still carries the real name.
    assert.equal(display.name, "LINE スペシャリスト");
  });

  it("falls back to the slug when a name has nothing Slack accepts", () => {
    const ja = buildAgentSlackManifest({
      name: "入金確認エージェント",
      agentSlug: "nyukin-kakunin",
      webhookUrl: "https://r.example.com/w",
      oauthRedirectUrl: "https://r.example.com/cb",
    });
    const bot = (ja.features as { bot_user: { display_name: string } }).bot_user;
    assert.equal(bot.display_name, "nyukin-kakunin");
  });

  it("never emits an empty bot handle", () => {
    // Empty is what Slack reported as `display_name: null`; a blank name and a
    // blank slug together must still produce something.
    for (const [name, slug] of [
      ["", ""],
      ["   ", "  "],
      ["...", "!!!"],
      ["日本語だけ", ""],
    ]) {
      const built = buildAgentSlackManifest({
        name: name!,
        agentSlug: slug!,
        webhookUrl: "https://r.example.com/w",
        oauthRedirectUrl: "https://r.example.com/cb",
      });
      const bot = (built.features as { bot_user: { display_name: string } }).bot_user;
      assert.ok(bot.display_name.trim().length > 0, `empty handle for ${JSON.stringify(name)}`);
      assert.match(bot.display_name, /^[A-Za-z0-9_-]+$/);
    }
  });

  it("falls back to a generic description without leaking internals", () => {
    const bare = buildAgentSlackManifest({
      name: "Helper",
      agentSlug: "helper",
      webhookUrl: "https://r.example.com/w",
      oauthRedirectUrl: "https://r.example.com/cb",
    });
    const view = (bare.features as { agent_view: { agent_description: string } }).agent_view;
    assert.equal(view.agent_description, "Helper — an Agent OS agent");
  });
});

describe("who can reach the bot (a Slack setting we write once)", () => {
  const base = {
    name: "Research Sidekick",
    agentSlug: "research-sidekick",
    webhookUrl: "https://runtime.example.com/api/agents/research/channels/slack/webhook",
    oauthRedirectUrl: "https://runtime.example.com/api/channels/slack/oauth/callback",
  };
  const home = (manifest: Record<string, unknown>) =>
    (manifest.features as { app_home: Record<string, unknown> }).app_home;

  it("DMs are on unless the person chose channels only", () => {
    assert.deepEqual(home(buildAgentSlackManifest(base)), {
      home_tab_enabled: false,
      messages_tab_enabled: true,
      messages_tab_read_only_enabled: false,
    });
    assert.deepEqual(home(buildAgentSlackManifest({ ...base, directMessages: false })), {
      home_tab_enabled: false,
      messages_tab_enabled: false,
      messages_tab_read_only_enabled: true,
    });
  });

  it("can leave out agent_view (the channels-only fallback)", () => {
    const features = buildAgentSlackManifest({ ...base, directMessages: false, agentView: false })
      .features as Record<string, unknown>;
    assert.equal(features.agent_view, undefined);
    assert.ok(features.bot_user);
  });

  it("reads the live setting back from an exported manifest", () => {
    assert.equal(manifestAllowsDirectMessages(buildAgentSlackManifest(base)), true);
    assert.equal(manifestAllowsDirectMessages(buildAgentSlackManifest({ ...base, directMessages: false })), false);
    // A tab left visible but read-only still means no DMs.
    assert.equal(
      manifestAllowsDirectMessages({ features: { app_home: { messages_tab_enabled: true, messages_tab_read_only_enabled: true } } }),
      false,
    );
    assert.equal(manifestAllowsDirectMessages({}), null);
    assert.equal(manifestHasAgentView(buildAgentSlackManifest(base)), true);
    assert.equal(manifestHasAgentView({ features: {} }), false);
  });

  it("only an agent_view / Messages tab refusal triggers the fallback", () => {
    assert.equal(
      isAgentViewRejection(new SlackRegisterError("invalid_manifest", "apps.manifest.create failed: invalid_manifest: /features/agent_view: requires messages tab")),
      true,
    );
    assert.equal(isAgentViewRejection(new SlackRegisterError("invalid_auth", "apps.manifest.create failed: invalid_auth")), false);
    assert.equal(isAgentViewRejection(new Error("agent_view")), false);
  });
});
