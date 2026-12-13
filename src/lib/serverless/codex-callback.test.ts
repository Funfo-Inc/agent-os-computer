import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CODEX_REDIRECT_URI,
  isCodexAuthCallback,
  looksLikeCodexPaste,
} from "@/lib/serverless/codex-callback";

/**
 * `/auth/callback` serves two unrelated flows that share a path by accident
 * (Supabase magic links, and OpenAI's loopback redirect). Misclassifying either
 * direction is silent and user-visible — a magic link bounced to the keychain,
 * or a Codex code burned on a Supabase exchange — so pin the discriminator.
 */

const params = (search: string) => new URLSearchParams(search);

test("recognises a Codex callback by its ac_ code prefix", () => {
  assert.equal(
    isCodexAuthCallback(params("code=ac_Ykx2mHvUXhlJ4fQH58yBeC6cVgowykR1D9G3&state=maDF")),
    true,
  );
});

test("recognises a Codex callback by its offline_access scope", () => {
  // A code without the ac_ prefix still identifies itself through the scope
  // OpenAI echoes back (`+`-separated in the raw query).
  assert.equal(
    isCodexAuthCallback(params("code=abc123&scope=openid+profile+email+offline_access")),
    true,
  );
});

test("leaves Supabase magic-link callbacks alone", () => {
  assert.equal(
    isCodexAuthCallback(params("code=6f1b3c22-0d2a-4a1f-9d51-0f7a0a3c9c11&next=%2Fhq")),
    false,
  );
  // No code at all is never ours.
  assert.equal(isCodexAuthCallback(params("error=access_denied")), false);
  assert.equal(isCodexAuthCallback(params("")), false);
});

test("looksLikeCodexPaste gates the clipboard read without being precious", () => {
  assert.equal(looksLikeCodexPaste(`${CODEX_REDIRECT_URI}?code=ac_abc&state=st8`), true);
  assert.equal(looksLikeCodexPaste("  ?code=ac_abc  "), true);
  assert.equal(looksLikeCodexPaste("ac_abc"), true);
  // Whatever else happened to be on the clipboard stays there.
  assert.equal(looksLikeCodexPaste("https://chatgpt.com/"), false);
  assert.equal(looksLikeCodexPaste("   "), false);
  assert.equal(looksLikeCodexPaste(""), false);
});
