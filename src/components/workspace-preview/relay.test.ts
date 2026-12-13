import assert from "node:assert/strict";
import { test } from "node:test";

import { rendererLoadsBySrc, rendererLoadsBytes, withRelayKey } from "./relay";

test("byte renderers ask for the relay; text renderers keep the metadata body", () => {
  for (const kind of ["pdf", "image", "video", "audio", "docx", "sheet", "office-pdf"] as const) {
    assert.equal(rendererLoadsBytes(kind), true, kind);
  }
  for (const kind of ["markdown", "code", "html", "fallback"] as const) {
    assert.equal(rendererLoadsBytes(kind), false, kind);
  }
});

test("only src-loading renderers take the presigned URL directly", () => {
  for (const kind of ["pdf", "image", "video", "audio"] as const) {
    assert.equal(rendererLoadsBySrc(kind), true, kind);
  }
  // These fetch() the bytes, which a cross-origin R2 URL would break.
  for (const kind of ["docx", "sheet", "office-pdf"] as const) {
    assert.equal(rendererLoadsBySrc(kind), false, kind);
  }
});

test("withRelayKey appends to an existing query string or starts one", () => {
  assert.equal(
    withRelayKey("/api/workspace/file?agent=a&path=p&mode=inline", "relay/t/a/h/abc"),
    "/api/workspace/file?agent=a&path=p&mode=inline&relayKey=relay%2Ft%2Fa%2Fh%2Fabc",
  );
  assert.equal(withRelayKey("/x", "k"), "/x?relayKey=k");
  assert.equal(withRelayKey("/x?y=1", null), "/x?y=1");
  assert.equal(withRelayKey("/x?y=1", undefined), "/x?y=1");
});
