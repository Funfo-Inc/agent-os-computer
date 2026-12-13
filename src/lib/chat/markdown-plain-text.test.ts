import assert from "node:assert/strict";
import { test } from "node:test";

import { markdownToPlainText } from "./markdown-plain-text";

test("inline markdown syntax is dropped", () => {
  assert.equal(
    markdownToPlainText("## Summary\n\nThe **report** is in `outputs/sales.csv` and *done*."),
    "Summary\n\nThe report is in outputs/sales.csv and done.",
  );
});

test("lists keep bullets and numbers, nested lists indent", () => {
  assert.equal(
    markdownToPlainText("- one\n- two\n  - two-a\n\n1. first\n2. second"),
    "• one\n• two\n  • two-a\n\n1. first\n2. second",
  );
});

test("task list items show their state", () => {
  assert.equal(markdownToPlainText("- [x] sent\n- [ ] follow up"), "• ☑ sent\n• ☐ follow up");
});

test("tables become tab-separated rows", () => {
  assert.equal(
    markdownToPlainText("| 年度 | 店舗数 |\n| --- | ---: |\n| 2024 | 128 |\n| 2025 | 156 |"),
    "年度\t店舗数\n2024\t128\n2025\t156",
  );
});

test("web links keep their URL, other links keep only their text", () => {
  assert.equal(
    markdownToPlainText(
      "See [the docs](https://example.com/docs), https://example.com/raw, [report.md](sandbox:/users/a/report.md) and [@Leo](#mention:lark-leo).",
    ),
    "See the docs (https://example.com/docs), https://example.com/raw, report.md and @Leo.",
  );
});

test("code blocks keep their content without fences", () => {
  assert.equal(markdownToPlainText("Run:\n\n```bash\npnpm test\n```"), "Run:\n\npnpm test");
});

test("quotes, rules, and line breaks read as text", () => {
  assert.equal(
    markdownToPlainText("> quoted **line**\n\n---\n\nfirst<br>second"),
    "quoted line\n\nfirst\nsecond",
  );
});

test("figure copies keep choices, checked state and exact scores without formatting markup", () => {
  assert.equal(markdownToPlainText("```decision\n# Choice\n\n- **A** — best\n- *B* — later\n- C — possible\n```"), "Choice\n\n● A — best\n× B — later\n○ C — possible");
  assert.equal(markdownToPlainText("```check\n- [x] **Done**\n- [ ] Next\n```"), "• ☑ Done\n• ☐ Next");
  assert.equal(markdownToPlainText("```score\n# 評価\n\n- **品質: 2.5/5**\n```"), "評価\n\n• 品質: 2.5/5");
});

test("figure tables paste into cells while invalid figures and literal code keep their source", () => {
  assert.equal(markdownToPlainText("```compare\n| Feature | **A** | B |\n| --- | --- | --- |\n| Ready | yes | no |\n```"), "Feature\tA\tB\nReady\tyes\tno");
  assert.equal(markdownToPlainText("```table\n| Item | Amount |\n| --- | ---: |\n| Lunch | ¥1,400 |\n```"), "Item\tAmount\nLunch\t¥1,400");
  assert.equal(markdownToPlainText("```score\n- **Invalid: 99/5**\n```"), "- **Invalid: 99/5**");
  assert.equal(markdownToPlainText("```md\n# Literal\n**source**\n```"), "# Literal\n**source**");
});
