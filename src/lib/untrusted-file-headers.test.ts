import assert from "node:assert/strict";
import { test } from "node:test";

import {
  UNTRUSTED_FILE_SANDBOX_CSP,
  applyUntrustedFileHeaders,
  isInlineMedia,
  untrustedFileHeaders,
} from "@/lib/untrusted-file-headers";

test("active documents get nosniff and an opaque-origin sandbox", () => {
  for (const type of ["text/html; charset=utf-8", "image/svg+xml", "application/xml", "text/plain", null]) {
    const headers = applyUntrustedFileHeaders(new Headers(), type);
    assert.equal(headers.get("x-content-type-options"), "nosniff");
    assert.equal(headers.get("content-security-policy"), UNTRUSTED_FILE_SANDBOX_CSP, String(type));
  }
});

test("the sandbox never grants the app origin back", () => {
  assert.match(UNTRUSTED_FILE_SANDBOX_CSP, /^sandbox /);
  assert.doesNotMatch(UNTRUSTED_FILE_SANDBOX_CSP, /allow-same-origin|allow-top-navigation/);
});

test("PDF stays unsandboxed so Chrome's viewer still opens it", () => {
  const headers = applyUntrustedFileHeaders(new Headers(), "Application/PDF");
  assert.equal(headers.get("x-content-type-options"), "nosniff");
  assert.equal(headers.get("content-security-policy"), null);
});

test("record form matches the Headers form", () => {
  assert.deepEqual(untrustedFileHeaders("text/html"), {
    "content-security-policy": UNTRUSTED_FILE_SANDBOX_CSP,
    "x-content-type-options": "nosniff",
  });
});

test("only raster images, audio, video and PDF open inline from a link", () => {
  for (const type of ["image/png", "image/jpeg", "video/mp4", "audio/mpeg", "application/pdf"]) {
    assert.equal(isInlineMedia(type), true, type);
  }
  for (const type of ["image/svg+xml", "text/html", "application/xhtml+xml", "application/zip", "", null]) {
    assert.equal(isInlineMedia(type), false, String(type));
  }
});
