import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

import * as embedVisitor from "@/lib/embed/visitor";

// Exercise the real entry gate without cookies, secrets, or hosted services.
// `embedMapping` stands in for the `embed_chain_members` row the server-side
// visitor check reads; the verdict itself is the real one.
function caller(identity: unknown, member = true, embedMapping = false) {
  const modules: Record<string, unknown> = {
    "server-only": {},
    "@/lib/api/current-tenant": {
      resolveAuthedUser: async () => identity,
      currentTenant: async () =>
        member
          ? { ok: true, tenantId: "tenant", tenantSlug: "team", userId: "alice" }
          : { ok: false, status: 404, error: "not a member" },
    },
    "@/lib/embed/visitor-server": {
      isEmbedVisitor: async (input: {
        tenantId: string;
        tenantSlug: string;
        userId: string;
        userMetadata: unknown;
      }) => {
        assert.equal(input.tenantId, "tenant");
        assert.equal(input.userId, "alice");
        return embedVisitor.embedVisitorVerdict({
          hasEmbedMapping: embedMapping,
          userMetadata: input.userMetadata,
          tenantSlug: input.tenantSlug,
        });
      },
    },
    "@/lib/i18n/locales": {
      normalizeLocale: (value: unknown) => value ?? "ja",
    },
    "@/lib/supabase/server": {},
  };
  const exports: {
    onboardingCaller?: () => Promise<{
      ok: boolean;
      status?: number;
      locale?: string;
    }>;
  } = {};
  const compiled = ts.transpileModule(
    readFileSync("src/lib/onboarding/entry.ts", "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  );
  runInNewContext(compiled.outputText, {
    exports,
    require(id: string) {
      assert.ok(id in modules, `Unexpected entry dependency: ${id}`);
      return modules[id];
    },
  });
  return exports.onboardingCaller!();
}

test("onboarding rejects unauthenticated, bearer, anonymous, and embedded identities", async () => {
  const ordinary = { id: "alice", user_metadata: { locale: "en" } };
  for (const identity of [
    null,
    { isBearer: true, user: ordinary },
    { isBearer: false, user: { ...ordinary, is_anonymous: true } },
    {
      isBearer: false,
      user: { ...ordinary, user_metadata: { embed: "team" } },
    },
  ]) {
    const result = await caller(identity);
    assert.equal(result.ok, false);
    assert.ok(result.status === 401 || result.status === 403);
  }
});

test("onboarding requires current membership and preserves the full-product caller locale", async () => {
  const identity = {
    isBearer: false,
    user: { id: "alice", user_metadata: { locale: "zh-CN" } },
  };
  assert.equal((await caller(identity, false)).ok, false);
  const allowed = await caller(identity);
  assert.equal(allowed.ok, true);
  assert.equal(allowed.locale, "zh-CN");
});

test("an embed visitor who clears the stamp in their own metadata is still refused", async () => {
  // `user_metadata` is the account's own to edit. The embed mapping row is
  // what makes them a visitor here, and they cannot touch that.
  for (const user_metadata of [{ locale: "en" }, { locale: "en", embed: null }, { locale: "en", embed: "" }]) {
    const result = await caller({ isBearer: false, user: { id: "alice", user_metadata } }, true, true);
    assert.equal(result.ok, false);
    assert.equal(result.status, 403);
  }
});

test("an embed account invited to another agent computer is onboarded there", async () => {
  // Stamped by the "acme-partner" embed, now an ordinary member of "team".
  const identity = {
    isBearer: false,
    user: { id: "alice", user_metadata: { locale: "ja", embed: "acme-partner" } },
  };
  const allowed = await caller(identity);
  assert.equal(allowed.ok, true);
  assert.equal(allowed.locale, "ja");
});
