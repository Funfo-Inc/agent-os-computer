import assert from "node:assert/strict";
import { test } from "node:test";

import { groupMentionLine } from "./group-mention-line";

test("names the group and keeps the slug the group tools take", () => {
  const group = { slug: "2", name: "群组2 仅成员" };
  assert.equal(
    groupMentionLine("en", group),
    'You were mentioned in the group "群组2 仅成员" (#2) of this agent computer\'s feed.',
  );
  assert.equal(
    groupMentionLine("ja", group),
    "このエージェントコンピューターのフィードのグループ「群组2 仅成员」（#2）でメンションされました。",
  );
  assert.equal(groupMentionLine("zh-CN", group), "你在本智能体电脑信息流的群组「群组2 仅成员」（#2）中被提及。");
});

test("says a group once when its name is its slug", () => {
  assert.equal(
    groupMentionLine("en", { slug: "launch", name: "launch" }),
    "You were mentioned in the #launch group of this agent computer's feed.",
  );
});
