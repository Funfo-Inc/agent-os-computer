import assert from "node:assert/strict";
import { test } from "node:test";

import { buildShareReportAlert } from "./share-report-content";

const input = {
  publicId: "a".repeat(32),
  filename: "invoice\n<script>.html",
  kind: "account" as const,
  reason: "Asks for my bank password <b>",
  pageUrl: `https://files.agent-os.link/p/files/${"a".repeat(32)}`,
};

test("the report email names the file, the reason and the commands", () => {
  const { subject, text, html } = buildShareReportAlert(input);
  assert.equal(subject, "[Agent OS] Shared file reported: invoice <script>.html");
  assert.match(text, /shared by a free account \(shared from a Mac\)/);
  assert.match(text, /Asks for my bank password <b>/);
  assert.match(text, new RegExp(`takedown ${"a".repeat(32)} --apply`));
  assert.match(text, new RegExp(`dismiss ${"a".repeat(32)} --apply`));
  assert.match(text, /files\.agent-os\.link\/p\/files\//);
  assert.doesNotMatch(html, /<script>|<b>/, "the reporter's words are escaped");
  assert.match(html, /&lt;b&gt;/);
});

test("a member's file says so, and a long name is cut in the subject", () => {
  const { subject, text } = buildShareReportAlert({ ...input, kind: "member", filename: "x".repeat(200) });
  assert.match(text, /an agent computer's member/);
  assert.ok(subject.length < 120);
  assert.ok(subject.endsWith("…"));
});
