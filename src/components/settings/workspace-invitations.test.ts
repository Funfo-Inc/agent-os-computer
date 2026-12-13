import assert from "node:assert/strict";
import { test } from "node:test";

import { parseInvitationEmails, sendWorkspaceInvitations, type InvitationSendResult } from "./workspace-invitations";

test("pasted email lists accept common separators and deduplicate case-insensitively", () => {
  assert.deepEqual(parseInvitationEmails("  Alice@example.com, bob@example.com;\r\nALICE@EXAMPLE.COM\tcarol+team@example.co.jp dave@example.com、eve@example.com，frank@example.com；grace@example.com "), {
    emails: ["alice@example.com", "bob@example.com", "carol+team@example.co.jp", "dave@example.com", "eve@example.com", "frank@example.com", "grace@example.com"],
    invalidEmails: [],
  });
});

test("invalid pasted entries stay visible for correction instead of being silently dropped", () => {
  assert.deepEqual(parseInvitationEmails("valid@example.com, missing-at, @example.com; bad@@example.com\n<other@example.com>"), {
    emails: ["valid@example.com"],
    invalidEmails: ["missing-at", "@example.com", "bad@@example.com", "<other@example.com>"],
  });
  assert.deepEqual(parseInvitationEmails(" , ;\n\t"), { emails: [], invalidEmails: [] });
  assert.deepEqual(parseInvitationEmails("solo@example.com"), { emails: ["solo@example.com"], invalidEmails: [] });
});

test("a batch continues after API, delivery, and network failures and reports each recipient", async () => {
  const emails = ["sent@example.com", "existing@example.com", "delivery@example.com", "network@example.com", "last@example.com"];
  const completed: InvitationSendResult[] = [];
  const requests: string[] = [];
  const results = await sendWorkspaceInvitations(emails, async (email) => {
    // Each previous request has finished before another one is dispatched.
    assert.equal(requests.length, completed.length);
    requests.push(email);
    if (email === "existing@example.com") return Response.json({ error: "Already invited" }, { status: 409 });
    if (email === "delivery@example.com") return Response.json({ emailSent: false, emailError: "Delivery unavailable" }, { status: 201 });
    if (email === "network@example.com") throw new Error("Connection lost");
    return Response.json({ emailSent: true }, { status: 201 });
  }, (result) => completed.push(result));

  assert.deepEqual(requests, emails);
  assert.deepEqual(results, completed);
  assert.deepEqual(results.map(({ status }) => status), ["sent", "failed", "email-failed", "failed", "sent"]);
  assert.deepEqual(results.map(({ error }) => error), [null, "Already invited", "Delivery unavailable", "Connection lost", null]);
});

test("non-JSON errors are reported without stopping the batch", async () => {
  const results = await sendWorkspaceInvitations(["first@example.com", "second@example.com"], async (email) => (
    email === "first@example.com" ? new Response("Unavailable", { status: 503 }) : Response.json({ emailSent: true })
  ), () => {});
  assert.equal(results[0]?.error, "HTTP 503");
  assert.equal(results[1]?.status, "sent");
});
