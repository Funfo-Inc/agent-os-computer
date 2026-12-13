import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { LocaleProvider } from "@/lib/i18n/context";
import { CodexSubscriptionDetail, codexStatusLabel } from "./codex-subscription";

type Subscription = Parameters<typeof CodexSubscriptionDetail>[0]["sub"];

function renderSubscription(overrides: Partial<Subscription> = {}) {
  const sub: Subscription = {
    data: null,
    tenantId: "known-tenant",
    error: "HTTP 500",
    refresh: async () => {},
    canEdit: false,
    connected: false,
    loading: false,
    ...overrides,
  };
  const localeProps = {
    initialLocale: "en",
    children: createElement(CodexSubscriptionDetail, { sub }),
  };
  return renderToStaticMarkup(createElement(LocaleProvider, localeProps));
}

test("an unavailable subscription is distinct from a disconnected one", () => {
  const t = (key: string) => key;
  assert.equal(codexStatusLabel(null, t), "Status unavailable");
  assert.equal(codexStatusLabel("disconnected", t), "Not connected");
  assert.equal(codexStatusLabel("active", t), "Connected");
});

for (const canEdit of [false, true]) {
  test(`a failed status fetch does not ask ${canEdit ? "admins" : "members"} to connect again`, () => {
    const html = renderSubscription({ canEdit });
    assert.match(html, /HTTP 500/);
    assert.doesNotMatch(html, /Sign in with ChatGPT|Connect ChatGPT|Ask the agent computer owner|Not connected/);
    assert.doesNotMatch(html, /subscription-fallback/);
  });
}

test("a confirmed disconnected subscription still explains how to connect", () => {
  const html = renderSubscription({
    data: { status: "disconnected", accountEmail: null, planType: null, error: null },
    error: null,
  });
  assert.match(html, /Not connected/);
  assert.match(html, /Ask the agent computer owner or an admin/);
});
