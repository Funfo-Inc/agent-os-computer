import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { toLatin1HeaderValue, withSafeHeaders } from "./header-safety.js";

/**
 * The resource id that killed two agent runs on 2026-09-14: the discussion
 * anchor of a database table titled `ToDoリスト`. Mastra sends it as
 * `x-resource-id` on every model call.
 */
const ARTIFACT_RESOURCE =
  "project_artifact:132886e9-7036-4840-867f-7e0f22c09d31:table:todoリスト";

describe("toLatin1HeaderValue", () => {
  it("leaves values a header can already carry untouched", () => {
    for (const value of ["", "Bearer sk-abc123", "feed_channel:132886e9", "café ÿ"]) {
      assert.equal(toLatin1HeaderValue(value), value);
    }
  });

  it("percent-encodes what would otherwise throw, and nothing else", () => {
    assert.equal(
      toLatin1HeaderValue(ARTIFACT_RESOURCE),
      "project_artifact:132886e9-7036-4840-867f-7e0f22c09d31:table:todo%E3%83%AA%E3%82%B9%E3%83%88",
    );
  });

  it("encodes an astral character as one code point, not two surrogates", () => {
    // Four UTF-8 bytes for U+1F600, not two three-byte surrogate encodings.
    assert.equal(toLatin1HeaderValue("run \u{1F600}"), "run %F0%9F%98%80");
  });

  it("agrees with encodeURIComponent on the characters it touches", () => {
    for (const char of ["リ", "中", "\u{1F600}", "€"]) {
      assert.equal(toLatin1HeaderValue(char), encodeURIComponent(char));
    }
  });

  it("never throws on a lone surrogate", () => {
    assert.equal(toLatin1HeaderValue("x\ud800"), "x%EF%BF%BD");
  });
});

describe("withSafeHeaders", () => {
  it("makes the header Node used to reject constructible", () => {
    const raw = { "x-resource-id": ARTIFACT_RESOURCE, "x-thread-id": "b62a97a7" };
    // The bug, stated: building the request is what fails, not the request.
    assert.throws(() => new Headers(raw), /ByteString/);

    const headers = new Headers(withSafeHeaders({ headers: raw })?.headers);
    assert.equal(headers.get("x-thread-id"), "b62a97a7");
    assert.equal(
      decodeURIComponent(headers.get("x-resource-id") ?? ""),
      ARTIFACT_RESOURCE,
      "the original resource id is recoverable from the header",
    );
  });

  it("returns the init untouched when there is nothing to fix", () => {
    const init: RequestInit = { method: "POST", headers: { authorization: "Bearer t" } };
    assert.equal(withSafeHeaders(init), init);
    assert.equal(withSafeHeaders(undefined), undefined);
    assert.equal(withSafeHeaders({ method: "GET" })?.method, "GET");
  });

  it("preserves the rest of the init, and handles entry-list headers", () => {
    const init: RequestInit = {
      method: "POST",
      body: "{}",
      headers: [
        ["content-type", "application/json"],
        ["x-resource-id", ARTIFACT_RESOURCE],
      ],
    };
    const safe = withSafeHeaders(init);
    assert.equal(safe?.method, "POST");
    assert.equal(safe?.body, "{}");
    const headers = new Headers(safe?.headers);
    assert.equal(headers.get("content-type"), "application/json");
    assert.match(headers.get("x-resource-id") ?? "", /todo%E3%83%AA/);
  });

  it("passes a Headers instance through - its values are already validated", () => {
    const init: RequestInit = { headers: new Headers({ "x-thread-id": "b62a97a7" }) };
    assert.equal(withSafeHeaders(init), init);
  });
});
