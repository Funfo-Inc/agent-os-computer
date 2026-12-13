import assert from "node:assert/strict";
import { test } from "node:test";
import type { MentionDirectory } from "@/components/shell/types";
import { mentionablePeople } from "./mentionable-people";

const person = (userId: string): MentionDirectory["people"][number] =>
  ({ userId, name: userId, email: null, avatarUrl: null, role: "member" });
const people = [person("wei"), person("molly")];

test("the signed-in user is never offered as an @ target", () => {
  assert.deepEqual(mentionablePeople({ people, callerUserId: "wei" }), [person("molly")]);
  assert.deepEqual(mentionablePeople({ people, callerUserId: "molly" }), [person("wei")]);
  assert.deepEqual(mentionablePeople({ people: [person("wei")], callerUserId: "wei" }), []);
});

test("without a known caller the directory is offered as is", () => {
  assert.deepEqual(mentionablePeople({ people }), people);
  assert.deepEqual(mentionablePeople({ people, callerUserId: null }), people);
  assert.deepEqual(mentionablePeople({ people, callerUserId: "someone-else" }), people);
});
