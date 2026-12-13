import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildPlatformWideAlert,
  parseAlertRecipients,
} from "./alert-email-content";
import { summarizeFailedRuns, type FailedRunRow } from "./run-failure-summary";

function row(tenantId: string, lastError: string | null = "boom"): FailedRunRow {
  return {
    id: `run-${tenantId}-${lastError ?? "null"}`,
    tenant_id: tenantId,
    agent_id: null,
    trigger_kind: "chat",
    last_error: lastError,
  };
}

test("recipients parse from a comma-separated list, ignoring blanks", () => {
  assert.deepEqual(parseAlertRecipients("a@x.dev, b@x.dev"), ["a@x.dev", "b@x.dev"]);
  assert.deepEqual(parseAlertRecipients(" a@x.dev ,, "), ["a@x.dev"]);
  assert.deepEqual(parseAlertRecipients(""), []);
  assert.deepEqual(parseAlertRecipients(null), []);
});

test("subject reports both the run count and the tenant spread", () => {
  const summary = summarizeFailedRuns([row("t1"), row("t1"), row("t2"), row("t3")]);
  const { subject } = buildPlatformWideAlert({ summary, windowMinutes: 6 });
  assert.match(subject, /PLATFORM-WIDE/);
  assert.match(subject, /4 failed run\(s\)/);
  assert.match(subject, /across 3 tenants/);
});

test("body lists every affected tenant with its count and sample errors", () => {
  const summary = summarizeFailedRuns([
    row("t1", "rate limited"),
    row("t2", "ECONNRESET"),
    row("t3", "model overloaded"),
  ]);
  const { text } = buildPlatformWideAlert({
    summary,
    windowMinutes: 6,
    appUrl: "https://app.example",
  });
  for (const tenant of ["t1", "t2", "t3"]) assert.ok(text.includes(tenant));
  for (const error of ["rate limited", "ECONNRESET", "model overloaded"]) {
    assert.ok(text.includes(error));
  }
  assert.ok(text.includes("https://app.example/api/internal/cron/run-failure-monitor"));
});

test("a tenant with no recorded error message still appears", () => {
  const summary = summarizeFailedRuns([row("t1", null), row("t2", null), row("t3", null)]);
  const { text } = buildPlatformWideAlert({ summary, windowMinutes: 6 });
  assert.ok(text.includes("(no error message recorded)"));
  assert.ok(text.includes("t2"));
});

test("html escapes error text so a stack trace can't inject markup", () => {
  const summary = summarizeFailedRuns([
    row("t1", "<script>alert(1)</script>"),
    row("t2"),
    row("t3"),
  ]);
  const { html } = buildPlatformWideAlert({ summary, windowMinutes: 6 });
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;script&gt;"));
});

test("missing appUrl falls back to a placeholder rather than 'null'", () => {
  const summary = summarizeFailedRuns([row("t1"), row("t2"), row("t3")]);
  const { text } = buildPlatformWideAlert({ summary, windowMinutes: 6, appUrl: null });
  assert.ok(text.includes("$APP_URL/api/internal/cron/run-failure-monitor"));
  assert.ok(!text.includes("null/api/internal"));
});
