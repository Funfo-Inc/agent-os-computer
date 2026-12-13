import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Modules that embed a shell/Node script and ship it to the runtime verbatim
// through `runtimeExec`. TypeScript happily accepts a raw control character
// inside a string literal, but the transport does not: a NUL truncates the
// script at the C-string boundary, so the runtime silently executes a PREFIX of
// what we wrote and returns no JSON marker. That failure looks like a runtime
// problem, not a source problem, which is what makes it expensive.
//
// It has bitten once already — a stray NUL used as a hash separator in
// `workspace-file-render-pdf.ts` truncated the whole conversion script.
const EXEC_SCRIPT_MODULES = [
  "src/lib/api/workspace-file-read.ts",
  "src/lib/api/workspace-file-render-pdf.ts",
  "src/app/api/workspace/file/route.ts",
];

test("runtime exec scripts carry no raw control characters", () => {
  for (const file of EXEC_SCRIPT_MODULES) {
    const text = readFileSync(file, "utf8");
    // Tab (09) / newline (0a) / carriage return (0d) are the only control
    // characters that legitimately appear in source. The class below is written
    // with escapes on purpose — spelling them literally is the bug this test
    // exists to catch.
    // eslint-disable-next-line no-control-regex
    const bad = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.exec(text);
    assert.equal(
      bad,
      null,
      `${file}: raw control character U+${bad?.[0].charCodeAt(0).toString(16).padStart(4, "0")} at index ${bad?.index} — escape it (\\u0000) or use a printable separator`,
    );
  }
});

test("runtime exec scripts contain no backtick inside their heredoc", () => {
  // The scripts are embedded in String.raw`...` templates, so a backtick ends
  // the literal — usually as a confusing parse error several lines later, and
  // in the worst case as a silently different script.
  for (const file of EXEC_SCRIPT_MODULES) {
    const text = readFileSync(file, "utf8");
    for (const block of text.split("node <<'NODE'").slice(1)) {
      const body = block.split("\nNODE")[0] ?? "";
      assert.ok(
        !body.includes("`"),
        `${file}: backtick inside an embedded NODE heredoc closes the String.raw template`,
      );
    }
  }
});
