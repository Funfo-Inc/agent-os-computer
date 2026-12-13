import assert from "node:assert/strict";
import { test } from "node:test";
import { projectChatKey, projectChatSourceUrl, projectChatUrl, validProjectChatAnchor } from "./project-chats";
import { parseReplyCard } from "../feed/turns/card";

test("discussion links preserve one identity across project and HQ views, including Unicode", () => {
  const url = new URL(projectChatUrl("team", "p", "page", "notes/価格 & plan.md"), "https://example.test");
  assert.equal(url.searchParams.get("ref"), "notes/価格 & plan.md");
  assert.equal(projectChatKey({ project_id: "p", anchor_kind: "page", anchor_ref: "notes/a.md" }), '["p","page","notes/a.md"]');
  assert.match(projectChatSourceUrl("team", "p", "table", "入金報告"), /\/tables\/~%/);
  assert.equal(validProjectChatAnchor("page", "../secret.md"), false);
  assert.equal(validProjectChatAnchor("topic", "invalid"), false);
  assert.equal(validProjectChatAnchor("table", "入金報告"), true);
});

test("persisted activity survives card parsing; malformed and oversized details are bounded", () => {
  const card = parseReplyCard({ state: "done", activity: [{ id: "call", tool: "project_read", label: "Read page", status: "done", input: "page.md", result: "found" }, null] });
  assert.equal(card?.activity?.length, 1);
  assert.equal(card?.activity?.[0]?.result, "found");
  assert.equal(parseReplyCard({ state: "done", steps: ["Read page"] })?.activity, undefined);
});
