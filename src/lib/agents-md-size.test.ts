import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

// Codex loads only the first 32 KiB of the repo's AGENTS.md into a run
// (`project_doc_max_bytes`) and drops the rest without saying so. At 57 KB the
// cut fell in the middle of the environments section, so Codex never saw the
// worktree, PR or naming rules. This limit leaves a few KB of room under the
// cut. When it fails, don't raise it: make the new entry one line in the docs
// index and move its detail into the doc it links to.
const AGENTS_MD_LIMIT_BYTES = 28_000;

test("AGENTS.md stays under the size Codex reads in full", () => {
  const bytes = statSync(resolve(__dirname, "../../AGENTS.md")).size;
  assert.ok(
    bytes <= AGENTS_MD_LIMIT_BYTES,
    `AGENTS.md is ${bytes} bytes, over ${AGENTS_MD_LIMIT_BYTES}. Keep each docs-index ` +
      "entry to one line and move the detail into the linked doc.",
  );
});
