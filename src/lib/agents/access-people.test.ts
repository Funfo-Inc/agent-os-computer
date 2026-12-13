import assert from "node:assert/strict";
import { test } from "node:test";
import { agentAccessPeople, agentMemberPermission } from "./access-people";

const owner = { userId: "owner", role: "member" };
const editor = { userId: "editor", role: "member" };
const admin = { userId: "admin", role: "admin" };

test("people count excludes duplicate owner grants, repeated rows, and departed members", () => {
  const people = agentAccessPeople([editor, owner, editor, admin], "owner", new Set(["owner", "editor", "departed"]), "private");
  assert.deepEqual(people, [owner, editor]);
});

test("public and admin-only access lists include their implicit members", () => {
  assert.deepEqual(agentAccessPeople([editor, admin, owner], "owner", new Set(), "public"), [owner, editor, admin]);
  assert.deepEqual(agentAccessPeople([editor, admin, owner], "owner", new Set(), "admins"), [owner, admin]);
});

test("displayed permissions distinguish collaborators from private-agent administration", () => {
  const grants = new Map([["editor", "editor"]]);
  assert.equal(agentMemberPermission(owner, "owner", grants, "private"), "owner");
  assert.equal(agentMemberPermission(editor, "owner", grants, "private"), "editor");
  assert.equal(agentMemberPermission(admin, "owner", grants, "private"), "runner");
  assert.equal(agentMemberPermission(admin, "owner", grants, "public"), "editor");
});
