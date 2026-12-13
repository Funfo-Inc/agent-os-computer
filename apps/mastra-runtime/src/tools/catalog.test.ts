import assert from "node:assert/strict";
import { test } from "node:test";

import { z } from "zod";

import { listToolCatalog } from "../tools.js";
import { toolCatalogItemSchema } from "./catalog.js";

// `tool_catalog_list` parses the runtime's own catalog through this schema, so
// one entry the schema rejects fails the tool for every agent. That
// shipped once: the lane enum was a hand-kept copy that missed four lanes, and
// the tool failed everywhere for months. This runs the real catalog through the
// real schema.
test("tool_catalog_list accepts every entry the runtime catalog lists", () => {
  const result = z.array(toolCatalogItemSchema).safeParse(listToolCatalog());
  assert.ok(
    result.success,
    result.success
      ? ""
      : result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("\n"),
  );
});
