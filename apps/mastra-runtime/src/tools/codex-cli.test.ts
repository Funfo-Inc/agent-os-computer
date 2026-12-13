import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  CODEX_CLI_TOKEN_USE,
  MANAGED_CONFIG_TOML,
  codexAuthJson,
  pullTokenRefusal,
  syntheticIdToken,
} from "./codex-cli.js";

// Codex loads `auth.json` through a strict parser: `tokens.id_token` MUST be a
// three-part JWT whose payload is JSON, or the whole file is rejected
// ("invalid ID token format") and every `codex` command reads as logged out.
// The control plane keeps no id token, so the tool synthesises one from the
// access token's claims — these pin the shape Codex accepts.

function jwt(payload: Record<string, unknown>): string {
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  return `${b64({ alg: "RS256", typ: "JWT" })}.${b64(payload)}.sig`;
}

function decodePayload(token: string): Record<string, unknown> {
  const [, payload] = token.split(".");
  return JSON.parse(Buffer.from(payload!, "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;
}

describe("syntheticIdToken", () => {
  it("re-issues the access token's auth claims as a three-part JWT", () => {
    const access = jwt({
      "https://api.openai.com/auth": {
        chatgpt_account_id: "acct-1",
        chatgpt_plan_type: "pro",
        chatgpt_user_id: "user-1",
        organizations: [{ id: "org", role: "owner" }],
      },
      "https://api.openai.com/profile": { email: "wei@example.com" },
      exp: 1_900_000_000,
      scp: ["openid"],
    });
    const token = syntheticIdToken(access, "acct-1");
    const parts = token.split(".");
    assert.equal(parts.length, 3);
    assert.ok(parts.every((p) => p.length > 0), "every JWT segment must be non-empty");
    const payload = decodePayload(token);
    assert.deepEqual(payload, {
      "https://api.openai.com/auth": {
        chatgpt_account_id: "acct-1",
        chatgpt_plan_type: "pro",
        chatgpt_user_id: "user-1",
      },
      email: "wei@example.com",
      exp: 1_900_000_000,
    });
  });

  it("still names the account when the access token is not a JWT", () => {
    const payload = decodePayload(syntheticIdToken("opaque-token", "acct-9"));
    assert.deepEqual(payload, {
      "https://api.openai.com/auth": { chatgpt_account_id: "acct-9" },
    });
  });
});

describe("codexAuthJson", () => {
  it("writes a ChatGPT login with the refresh token kept off the runtime", () => {
    const now = new Date("2026-09-06T12:00:00.000Z");
    const auth = codexAuthJson({ accessToken: "opaque", accountId: "acct-1", now });
    assert.equal(auth.OPENAI_API_KEY, null);
    assert.equal(auth.last_refresh, "2026-09-06T12:00:00.000Z");
    const tokens = auth.tokens as Record<string, string>;
    assert.equal(tokens.access_token, "opaque");
    assert.equal(tokens.account_id, "acct-1");
    assert.equal(tokens.refresh_token, "funfo-managed");
    assert.equal(tokens.id_token!.split(".").length, 3);
  });
});

describe("managed config", () => {
  it("turns approvals and Codex's own sandbox off — the agent computer is the sandbox", () => {
    assert.match(MANAGED_CONFIG_TOML, /^approval_policy = "never"$/m);
    assert.match(MANAGED_CONFIG_TOML, /^sandbox_mode = "danger-full-access"$/m);
  });
});

// The control plane tells the `codex` CLI's request from a `codex/*` model's by
// this value (src/lib/serverless/codex-token-source.ts). In the Mac app it
// decides whether the sign-in of the Codex on the Mac is used while the
// person's agents run on an API key.
describe("what the token request says it is for", () => {
  it("is the Codex CLI", () => {
    assert.equal(CODEX_CLI_TOKEN_USE, "codex-cli");
  });
});

describe("pullTokenRefusal", () => {
  it("is null for an answer that is not a refusal", () => {
    assert.equal(pullTokenRefusal(200, { accessToken: "a" }), null);
    assert.equal(pullTokenRefusal(500, { error: "boom" }), null);
    assert.equal(pullTokenRefusal(401, null), null);
  });

  it("says ChatGPT has to be connected when nothing more is known", () => {
    const refused = pullTokenRefusal(404, { error: "no Codex subscription connected" });
    assert.equal(refused?.status, "no_connection");
    assert.match(refused?.message ?? "", /connected in Settings/);
    assert.equal(refused?.expiresInMinutes, null);
  });

  it("says to reconnect when nothing more is known", () => {
    const refused = pullTokenRefusal(409, null);
    assert.equal(refused?.status, "reconnect");
    assert.match(refused?.message ?? "", /reconnect ChatGPT in Settings/);
  });

  it("passes on the control plane's advice in place of the fixed line", () => {
    const advice = "Codex on the user's computer is signed out. Tell the user to run `codex login`.";
    assert.deepEqual(pullTokenRefusal(404, { error: "signed out", advice }), {
      status: "no_connection",
      message: advice,
      expiresInMinutes: null,
    });
    assert.deepEqual(pullTokenRefusal(409, { error: "x", advice: `  ${advice}  ` }), {
      status: "reconnect",
      message: advice,
      expiresInMinutes: null,
    });
  });

  it("ignores advice that is empty or not text", () => {
    assert.match(pullTokenRefusal(404, { advice: "   " })?.message ?? "", /connected in Settings/);
    assert.match(pullTokenRefusal(404, { advice: 7 })?.message ?? "", /connected in Settings/);
    assert.match(pullTokenRefusal(404, "advice")?.message ?? "", /connected in Settings/);
  });
});
