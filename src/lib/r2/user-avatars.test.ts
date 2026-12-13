import assert from "node:assert/strict";
import { test } from "node:test";

import {
  avatarContentType,
  avatarObjectKey,
  avatarPath,
  avatarPathFromLegacyUrl,
  isAvatarPath,
  sniffAvatarImage,
} from "@/lib/r2/user-avatars";

const USER = "0f8b6a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
const FILE = "7d6c5b4a-3e2f-4a1b-9c8d-7e6f5a4b3c2d.png";

test("only the upload key shape maps to an object", () => {
  assert.equal(avatarObjectKey(USER, FILE), `user-avatars/${USER}/${FILE}`);
  assert.equal(avatarObjectKey(USER.toUpperCase(), FILE.toUpperCase()), `user-avatars/${USER}/${FILE}`);
  for (const [user, file] of [
    ["..", FILE],
    [USER, "../tenants/x"],
    [USER, "7d6c5b4a-3e2f-4a1b-9c8d-7e6f5a4b3c2d.svg"],
    [USER, "7d6c5b4a-3e2f-4a1b-9c8d-7e6f5a4b3c2d.html"],
    [USER, "avatar.png"],
    ["tenants", FILE],
    [`${USER}/x`, FILE],
  ]) {
    assert.equal(avatarObjectKey(user!, file!), null, `${user}/${file}`);
  }
});

test("content type follows the extension", () => {
  assert.equal(avatarContentType("a.png"), "image/png");
  assert.equal(avatarContentType("a.jpg"), "image/jpeg");
  assert.equal(avatarContentType("a.webp"), "image/webp");
  assert.equal(avatarContentType("a.svg"), null);
});

test("served path round-trips and is recognized", () => {
  const path = avatarPath(USER, FILE);
  assert.equal(path, `/api/avatars/${USER}/${FILE}`);
  assert.equal(isAvatarPath(path), true);
  assert.equal(isAvatarPath(`/api/avatars/${USER}/../x.png`), false);
  assert.equal(isAvatarPath(`https://evil.example${path}`), false);
});

test("legacy public URLs map to the served path; nothing else does", () => {
  const legacy = `https://pub-0123456789abcdef0123456789abcdef.r2.dev/user-avatars/${USER}/${FILE}`;
  assert.equal(avatarPathFromLegacyUrl(legacy), `/api/avatars/${USER}/${FILE}`);
  assert.equal(avatarPathFromLegacyUrl(` ${legacy} `), `/api/avatars/${USER}/${FILE}`);
  for (const other of [
    "https://lh3.googleusercontent.com/a/abc=s96-c",
    `https://pub-0123456789abcdef0123456789abcdef.r2.dev/tenants/${USER}/drive/${USER}`,
    `https://pub-0123456789abcdef0123456789abcdef.r2.dev.evil.example/user-avatars/${USER}/${FILE}`,
    `/api/avatars/${USER}/${FILE}`,
  ]) {
    assert.equal(avatarPathFromLegacyUrl(other), null, other);
  }
});

test("image type comes from the bytes, not the label", () => {
  assert.equal(sniffAvatarImage(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), "image/png");
  assert.equal(sniffAvatarImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(
    sniffAvatarImage(new TextEncoder().encode("RIFF\u0000\u0000\u0000\u0000WEBPVP8 ")),
    "image/webp",
  );
  assert.equal(sniffAvatarImage(new TextEncoder().encode("<html><script>")), null);
  assert.equal(sniffAvatarImage(new Uint8Array()), null);
});
