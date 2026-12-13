import assert from "node:assert/strict";
import { test } from "node:test";
import { readUsagePages } from "./read-usage-pages";

test("pagination reads beyond a full page and preserves the last row", async () => {
  const rows = Array.from({ length: 1001 }, (_, i) => i);
  const result = await readUsagePages(async (from, to) => ({
    data: rows.slice(from, to + 1),
    error: null,
  }));
  assert.deepEqual(result, rows);
});

test("later page failures and the safety limit never return partial totals", async () => {
  await assert.rejects(
    readUsagePages(
      async (from) =>
        from === 0
          ? { data: [1, 2], error: null }
          : { data: null, error: { message: "offline" } },
      2,
    ),
    /offline/,
  );
  await assert.rejects(
    readUsagePages(async () => ({ data: [1, 2], error: null }), 2, 4),
    /limit/,
  );
});
