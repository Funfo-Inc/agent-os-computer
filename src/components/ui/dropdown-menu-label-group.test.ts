import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

/**
 * `DropdownMenuLabel` is Base UI's `Menu.GroupLabel`: it reads its group from
 * context and THROWS when there isn't one ("MenuGroupRootContext is missing"),
 * taking the whole page down the first time that menu is opened. Nothing else
 * catches it — it type-checks, it renders fine while closed, and the crash only
 * arrives on the click. One shipped that way and reached production.
 *
 * So the invariant is checked here instead: every label sits inside an open
 * `<DropdownMenuGroup>`.
 */

const ROOT = join(process.cwd(), "src");

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return tsxFiles(path);
    return entry.isFile() && entry.name.endsWith(".tsx") ? [path] : [];
  });
}

/** Occurrence indexes of `needle` in `source`. */
function indexesOf(source: string, needle: string): number[] {
  const found: number[] = [];
  for (let at = source.indexOf(needle); at >= 0; at = source.indexOf(needle, at + 1)) {
    found.push(at);
  }
  return found;
}

function countOf(source: string, needle: string): number {
  return indexesOf(source, needle).length;
}

test("every DropdownMenuLabel renders inside a DropdownMenuGroup", () => {
  const offenders: string[] = [];

  for (const file of tsxFiles(ROOT)) {
    const source = readFileSync(file, "utf8");
    // The primitive's own definition names the component without rendering it.
    if (file.endsWith(join("ui", "dropdown-menu.tsx"))) continue;

    for (const at of indexesOf(source, "<DropdownMenuLabel")) {
      const before = source.slice(0, at);
      const open = countOf(before, "<DropdownMenuGroup");
      const closed = countOf(before, "</DropdownMenuGroup>");
      if (open <= closed) {
        const line = before.split("\n").length;
        offenders.push(`${file.slice(process.cwd().length + 1)}:${line}`);
      }
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `DropdownMenuLabel outside a DropdownMenuGroup (throws when the menu opens): ${offenders.join(", ")}`,
  );
});
