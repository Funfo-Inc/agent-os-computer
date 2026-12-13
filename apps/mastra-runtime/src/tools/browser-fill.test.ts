import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { loadEnv } from "../config";
import {
  browserCredentialKey,
  browserMetaKey,
  loadRuntimeSecretStore,
  patchRuntimeSecrets,
  saveRuntimeSecretStore,
} from "../secrets";
import { fillToolArgs, makeFillSecretTool, type FillFields } from "./browser";

/**
 * The regression that motivated this file: `browser_fill_secret` read its args
 * from `input.context` — the pre-1.0 Mastra convention — while the installed
 * core passes the parsed args AS the first `execute` parameter. Every real
 * call therefore looked argument-less: the tool listed the saved labels
 * forever ("Call again with both `credential` and the field's `ref`") and
 * never typed a password, however correctly the agent called it. These tests
 * exercise the tools through `Tool.execute` — the exact path an agent run
 * takes, including input validation — so a convention drift fails loudly.
 *
 * And since a saved password is typed only on the sites its sign-in allows
 * (browser-signin-sites.ts), the field these tests hand the tool says which
 * page it is on.
 */

const SLUG = "browser-bot";

async function seedStore(input: { password?: string; meta?: Record<string, unknown> | null }): Promise<void> {
  process.env.TENANT_ID = "test-tenant";
  process.env.FUNFO_GATEWAY_SECRET = "test-gateway-secret";
  process.env.MASTRA_ROOT = mkdtempSync(join(tmpdir(), "browser-fill-"));
  const env = loadEnv();
  const store = await loadRuntimeSecretStore(env);
  const meta = input.meta === undefined ? { username: "wei@example.com", site: "https://acme.test/login" } : input.meta;
  await patchRuntimeSecrets({
    env,
    store,
    namespace: "browser",
    patch: {
      ...(input.password ? { [browserCredentialKey(SLUG, "acme")]: input.password } : {}),
      ...(meta ? { [browserMetaKey(SLUG, "acme")]: JSON.stringify(meta) } : {}),
    },
  });
  await saveRuntimeSecretStore(store, env);
}

/** A field on `url` that records what was typed into it. */
function fakeField(url: string | null, opts: { inFrame?: boolean; typeError?: Error } = {}): {
  fields: FillFields;
  typed: string[];
  lookups: string[];
  released: () => number;
} {
  const typed: string[] = [];
  const lookups: string[] = [];
  let releases = 0;
  const fields: FillFields = async (ref) => {
    lookups.push(ref);
    return {
      ok: true,
      field: {
        url,
        inFrame: opts.inFrame ?? false,
        type: async (text) => {
          if (opts.typeError) throw opts.typeError;
          typed.push(text);
        },
        release: async () => {
          releases += 1;
        },
      },
    };
  };
  return { fields, typed, lookups, released: () => releases };
}

/** The context of a run in a chat with a person, where the card can be shown. */
const CHAT = {
  agent: { threadId: "thread-1" },
  requestContext: { get: (key: string) => ({ session_id: "session-1", user_id: "user-1" })[key] },
};
/** A run nobody is watching: a scheduled task or a channel message. */
const UNATTENDED = { agent: { threadId: "thread-1" }, requestContext: { get: () => undefined } };

async function fill(fields: FillFields, input: Record<string, unknown>, context: unknown = {}) {
  const tool = makeFillSecretTool(SLUG, fields);
  return (await tool.execute!(input as never, context as never)) as Record<string, unknown>;
}

test("fill_secret reads modern args and types the stored password", async () => {
  await seedStore({ password: "hunter2 " }); // trailing space is part of the password
  const page = fakeField("https://acme.test/login");

  const result = await fill(page.fields, { ref: "@e3", credential: "ACME" });

  assert.deepEqual(page.lookups, ["@e3"], "the field was not looked up — args were lost");
  assert.deepEqual(page.typed, ["hunter2 "]);
  assert.equal(result.success, true);
  assert.equal(result.credential, "ACME");
  assert.equal(page.released(), 1, "the element was held after the call");
  // The password must not survive into the result the model reads.
  assert.ok(!JSON.stringify(result).includes("hunter2"), "the typed secret leaked into the output");
});

test("fill_secret with no args lists labels with their usernames", async () => {
  await seedStore({ password: "hunter2" });
  const page = fakeField("https://acme.test/login");

  const result = await fill(page.fields, {});

  assert.deepEqual(page.lookups, []);
  assert.equal(result.success, false);
  assert.deepEqual(result.available, ["ACME"]);
  assert.match(String(result.hint), /wei@example\.com/);
});

test("fill_secret names the miss when the label doesn't exist", async () => {
  await seedStore({ password: "hunter2" });
  const page = fakeField("https://acme.test/login");

  const result = await fill(page.fields, { ref: "@e3", credential: "OTHER" });

  assert.deepEqual(page.typed, []);
  assert.equal(result.success, false);
  assert.deepEqual(result.available, ["ACME"]);
});

test("fill_secret finds a sign-in saved under a Japanese name, and lists it by that name", async () => {
  await seedStore({});
  const env = loadEnv();
  const store = await loadRuntimeSecretStore(env);
  await patchRuntimeSecrets({
    env,
    store,
    namespace: "browser",
    patch: {
      [browserCredentialKey(SLUG, "スズケン電子請求書")]: "pa55",
      [browserMetaKey(SLUG, "スズケン電子請求書")]: JSON.stringify({ username: "0354701", sites: ["portal.example.jp"] }),
    },
  });
  await saveRuntimeSecretStore(store, env);
  const page = fakeField("https://portal.example.jp/login");

  const listed = await fill(page.fields, {});
  assert.ok((listed.available as string[]).includes("スズケン電子請求書"));
  assert.match(String(listed.hint), /スズケン電子請求書 \(username: 0354701\)/);

  const result = await fill(page.fields, { ref: "@e2", credential: "スズケン電子請求書" });
  assert.equal(result.success, true);
  assert.deepEqual(page.typed, ["pa55"]);
});

test("a sign-in is not typed on a site it isn't allowed on, and the chat asks the owner", async () => {
  await seedStore({ password: "hunter2", meta: { username: "wei@example.com", site: "https://www.acme-bank.co.jp/login" } });

  for (const url of [
    "https://acme-bank.co.jp.evil.example/login",
    "https://evil.example/acme-bank",
    // Not even another host of the same site: that is the owner's call.
    "https://id.acme-bank.co.jp/signin",
  ]) {
    const page = fakeField(url);
    const result = await fill(page.fields, { ref: "@e3", credential: "acme" }, CHAT);
    assert.deepEqual(page.typed, [], `typed on ${url}`);
    assert.equal(result.success, false);
    assert.equal(result.error, "site_not_allowed");
    assert.ok(!JSON.stringify(result).includes("hunter2"), "the password reached the result");
    const approval = result.site_approval as Record<string, unknown>;
    assert.equal(approval.agent_slug, SLUG);
    assert.equal(approval.label, "ACME");
    assert.equal(approval.username, "wei@example.com");
    assert.equal(approval.saved_site, "https://www.acme-bank.co.jp/login");
    assert.equal(approval.host, new URL(url).host);
    assert.match(String(approval.request_id), /^[0-9a-f-]{36}$/);
    assert.match(String(result.hint), /End your turn/);
    assert.match(String(result.hint), /saved for acme-bank\.co\.jp/);
    assert.equal(page.released(), 1);
  }
});

test("where nobody is watching, a refused fill says how the owner can allow the site", async () => {
  await seedStore({ password: "hunter2" });
  const page = fakeField("https://login.acme-sso.test/");

  const result = await fill(page.fields, { ref: "@e3", credential: "acme" }, UNATTENDED);

  assert.deepEqual(page.typed, []);
  assert.equal(result.site_approval, undefined, "a card was offered where no one can press it");
  assert.match(String(result.hint), /Settings → Keychain/);
  assert.match(String(result.hint), /login\.acme-sso\.test/);
  assert.ok(!JSON.stringify(result).includes("hunter2"));
});

test("a channel turn, a dispatched task and a test run carry a session but get no card either", async () => {
  await seedStore({ password: "hunter2" });
  const withSession = (extra: Record<string, unknown>) => ({
    agent: { threadId: "thread-1" },
    requestContext: { get: (key: string) => ({ session_id: "session-1", user_id: "user-1", ...extra })[key] },
  });
  for (const context of [
    withSession({ channel: { platform: "slack", threadId: "slack:C1:1.2", userId: "U1" } }),
    withSession({ trigger_kind: "agent_dispatch" }),
    withSession({ eval_real_run: true }),
  ]) {
    const page = fakeField("https://login.acme-sso.test/");
    const result = await fill(page.fields, { ref: "@e3", credential: "acme" }, context);
    assert.deepEqual(page.typed, []);
    assert.equal(result.site_approval, undefined);
    assert.match(String(result.hint), /Settings → Keychain/);
  }
});

test("metadata saved before allowed sites existed allows its own site, www folded in", async () => {
  // { username, site } and no `sites`: what every sign-in saved before looks like.
  await seedStore({ password: "hunter2", meta: { username: "wei@example.com", site: "https://www.acme.test/login" } });
  for (const url of ["https://acme.test/", "https://www.acme.test/account/login", "http://WWW.ACME.TEST./x"]) {
    const page = fakeField(url);
    const result = await fill(page.fields, { ref: "@e3", credential: "acme" }, CHAT);
    assert.equal(result.success, true, url);
    assert.deepEqual(page.typed, ["hunter2"]);
  }
  // A port is part of the host.
  const otherPort = fakeField("https://acme.test:8443/login");
  assert.equal((await fill(otherPort.fields, { ref: "@e3", credential: "acme" }, CHAT)).success, false);
  assert.deepEqual(otherPort.typed, []);
});

test("a sign-in with no site, or a site that is only a name, asks on its first fill anywhere", async () => {
  for (const meta of [{ username: "wei@example.com" }, { username: "wei@example.com", site: "https://Rakuten" }, null]) {
    await seedStore({ password: "hunter2", meta });
    const page = fakeField("https://www.rakuten.co.jp/");
    const result = await fill(page.fields, { ref: "@e3", credential: "acme" }, CHAT);
    assert.deepEqual(page.typed, [], JSON.stringify(meta));
    assert.equal(result.error, "site_not_allowed");
    assert.equal((result.site_approval as Record<string, unknown>).host, "rakuten.co.jp");
  }
});

test("the allowed sites saved with a sign-in decide, not its site", async () => {
  await seedStore({
    password: "hunter2",
    meta: { username: "wei@example.com", site: "https://youtube.com", sites: ["youtube.com", "accounts.google.com"] },
  });
  const google = fakeField("https://accounts.google.com/v3/signin/identifier");
  assert.equal((await fill(google.fields, { ref: "@e3", credential: "acme" }, CHAT)).success, true);
  assert.deepEqual(google.typed, ["hunter2"]);

  // The owner removed the saved site from the list: it asks again there.
  await seedStore({
    password: "hunter2",
    meta: { username: "wei@example.com", site: "https://youtube.com", sites: ["accounts.google.com"] },
  });
  const youtube = fakeField("https://www.youtube.com/");
  assert.equal((await fill(youtube.fields, { ref: "@e3", credential: "acme" }, CHAT)).success, false);
  assert.deepEqual(youtube.typed, []);
});

test("a page that is not a website never takes a password, and asks no one", async () => {
  await seedStore({ password: "hunter2" });
  for (const url of ["about:blank", "data:text/html,<input>", "blob:https://acme.test/1234", "file:///etc/passwd", null]) {
    const page = fakeField(url);
    const result = await fill(page.fields, { ref: "@e3", credential: "acme" }, CHAT);
    assert.deepEqual(page.typed, [], String(url));
    assert.equal(result.error, "not_a_website");
    assert.equal(result.site_approval, undefined);
  }
});

test("a field in a frame answers for the frame's own site", async () => {
  await seedStore({ password: "hunter2" });
  const evilFrame = fakeField("https://evil.example/widget", { inFrame: true });
  const refused = await fill(evilFrame.fields, { ref: "@e3", credential: "acme" }, CHAT);
  assert.deepEqual(evilFrame.typed, []);
  assert.equal((refused.site_approval as Record<string, unknown>).host, "evil.example");

  const srcdoc = fakeField("about:srcdoc", { inFrame: true });
  const blank = await fill(srcdoc.fields, { ref: "@e3", credential: "acme" }, CHAT);
  assert.deepEqual(srcdoc.typed, []);
  assert.match(String(blank.hint), /frame/);
});

test("a page that changes under the fill types nothing and doesn't quote the password", async () => {
  await seedStore({ password: "hunter2" });
  const page = fakeField("https://acme.test/login", {
    typeError: new Error("elementHandle.fill: Element is not attached to the DOM (typing hunter2)"),
  });
  const result = await fill(page.fields, { ref: "@e3", credential: "acme" }, CHAT);
  assert.equal(result.success, false);
  assert.equal(result.error, "page_changed");
  assert.ok(!JSON.stringify(result).includes("hunter2"));
  assert.equal(page.released(), 1);
});

test("a ref the page no longer has is reported as is", async () => {
  await seedStore({ password: "hunter2" });
  const fields: FillFields = async () => ({ ok: false, error: "stale_ref", hint: "Ref @e9 not found." });
  const result = await fill(fields, { ref: "@e9", credential: "acme" }, CHAT);
  assert.equal(result.success, false);
  assert.equal(result.error, "stale_ref");
  assert.ok(!JSON.stringify(result).includes("hunter2"));
});

test("fillToolArgs prefers the direct shape and still honors the legacy wrapper", () => {
  assert.deepEqual(fillToolArgs({ ref: "@e1", credential: "A" }), {
    ref: "@e1",
    credential: "A",
  });
  // Direct (unwrapped) callers may still hand in the pre-1.0 `{context: args}`
  // envelope; through Tool.execute the schema strips it before we see it.
  assert.deepEqual(fillToolArgs({ context: { ref: "@e1", credential: "A" } }), {
    ref: "@e1",
    credential: "A",
  });
  assert.deepEqual(fillToolArgs(undefined), {});
});
