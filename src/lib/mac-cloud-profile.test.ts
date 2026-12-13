import assert from "node:assert/strict";
import { test } from "node:test";

import { macCloudProfile } from "./mac-cloud-profile";

const cloud = "https://cloud.example";
const id = "00000000-0000-4000-8000-000000000001";
const path = `/api/avatars/${id}/${id}.png`;

test("an import selects saved profile fields and resolves uploaded cloud pictures", () => {
  assert.deepEqual(macCloudProfile({ username: " Ada  Chen ", full_name: "Other", avatar_url: path,
    locale: "ja", email: "example@example.com", role: "owner" }, cloud), { username: "Ada Chen", avatarUrl: cloud + path });
  const legacy = `https://pub-${"a".repeat(32)}.r2.dev/user-avatars/${id}/${id}.png`;
  assert.deepEqual(macCloudProfile({ full_name: "Ada", avatar_url: legacy }, cloud), { username: "Ada", avatarUrl: cloud + path });
});

test("missing and unusable cloud values produce a partial update", () => {
  assert.deepEqual(macCloudProfile({ username: " ", avatar_url: "//other.example/picture" }, cloud), {});
  assert.deepEqual(macCloudProfile({ name: "Ada", avatar_url: "javascript:0" }, cloud), { username: "Ada" });
  assert.deepEqual(macCloudProfile({ username: "a".repeat(49), avatar_url: "https://pics.example/a.png" }, cloud),
    { avatarUrl: "https://pics.example/a.png" });
});
