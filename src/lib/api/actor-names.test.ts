import assert from "node:assert/strict";
import { test } from "node:test";

import { namesForActors } from "./actor-names";

const members = [
  { userId: "u-aki", email: "Aki@Example.com", name: "Aki" },
  { userId: "u-ben", email: null, name: "ben" },
  { userId: "u-nameless", email: "ghost@example.com", name: null },
];

test("names a member by the email or the user id their saves were stored under", () => {
  const names = namesForActors(members, ["aki@example.com", "u-ben"]);
  assert.deepEqual(Object.fromEntries(names), { "aki@example.com": "Aki", "u-ben": "ben" });
});

test("leaves out anyone who is not a member, or has no name to give", () => {
  const names = namesForActors(members, ["left@example.com", "u-gone", "ghost@example.com"]);
  assert.equal(names.size, 0);
});
