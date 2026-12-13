import assert from "node:assert/strict";
import { test } from "node:test";
import { searchTextMatches } from "./search-text";
import { projectSearchHitUrl } from "../../components/projects/project-paths";

test("literal Unicode matches preserve original offsets, including composed graphemes", () => {
  for (const [text, query, expected] of [
    ["今後７日間の予定", "7日間", ["７日間"]],
    ["A café cafe\u0301", "CAFÉ", ["café", "cafe\u0301"]],
    ["ｶﾞｲﾄﾞ", "ガイド", ["ｶﾞｲﾄﾞ"]],
    ["a+b [task] .*", ".*", [".*"]],
    ["😀 todo TODO", "todo", ["todo", "TODO"]],
    ["foobar foo", "foo foobar", ["foobar", "foo"]],
  ] as [string, string, string[]][]) {
    assert.deepEqual(
      searchTextMatches(text, query).map((match) =>
        text.slice(match.start, match.end),
      ),
      expected,
    );
  }
});
test("search destinations retain row IDs and encode user text without adding URL parameters", () => {
  const query = "7日間 & row=evil # /?";
  const table = new URL(
    projectSearchHitUrl("hq", "project", "~tasks/r-501", query),
    "https://test.local",
  );
  assert.equal(table.pathname, "/hq/projects/project/tables/~tasks");
  assert.equal(table.searchParams.get("row"), "r-501");
  assert.equal(table.searchParams.get("find"), query);
  assert.equal(table.hash, "");
  assert.match(
    projectSearchHitUrl(null, "project", "apps/report.HTML", query),
    /^\/projects\/project\/dashboards\/apps\/report.HTML\?find=/,
  );
  assert.equal(
    projectSearchHitUrl("hq", "project", "pages/a b.md"),
    "/hq/projects/project/pages/pages/a%20b.md",
  );
});
