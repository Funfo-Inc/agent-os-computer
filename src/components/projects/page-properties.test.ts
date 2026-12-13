import assert from "node:assert/strict";
import { test } from "node:test";

import { propertyUrl } from "./page-properties";

test("links a frontmatter value that is a web address", () => {
  assert.equal(
    propertyUrl("https://www.youtube.com/watch?v=EfTfAb0Y7WY"),
    "https://www.youtube.com/watch?v=EfTfAb0Y7WY",
  );
  assert.equal(propertyUrl("  http://example.com/a  "), "http://example.com/a");
  assert.equal(propertyUrl("mailto:wei@example.com"), "mailto:wei@example.com");
});

test("leaves everything that is not a web address as text", () => {
  // Prose that mentions a URL is prose — it belongs in the body.
  assert.equal(propertyUrl("see https://example.com for the source"), null);
  assert.equal(propertyUrl("2026-08-25"), null);
  assert.equal(propertyUrl("大飞说科技"), null);
  assert.equal(propertyUrl(""), null);
  // A bare host is ambiguous (so is a Windows path); only a real URL links.
  assert.equal(propertyUrl("example.com"), null);
  // Schemes that would run code or read the disk never become links.
  assert.equal(propertyUrl("javascript:alert(1)"), null);
  assert.equal(propertyUrl("file:///etc/passwd"), null);
});
