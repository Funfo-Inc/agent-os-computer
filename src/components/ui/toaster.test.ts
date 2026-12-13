import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

/**
 * react-hot-toast's own `Toaster` paints a fixed white card, which sat as a
 * bright block on dark pages. `@/components/ui/toaster` puts toasts on the
 * theme's popover surface instead, and it only helps if every page mounts that
 * one: a page that imports the library's `Toaster` again brings the white card
 * back. `toast()` itself still comes from react-hot-toast.
 */

const ROOT = join(process.cwd(), "src");
const SHARED = join(ROOT, "components/ui/toaster.tsx");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.isFile() && /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const LIBRARY_TOASTER = /import\s+(?:[\w$]+\s*,\s*)?\{[^}]*\bToaster\b[^}]*\}\s*from\s*["']react-hot-toast["']/;

test("pages mount the shared Toaster, not react-hot-toast's", () => {
  const offenders = sourceFiles(ROOT)
    .filter((path) => path !== SHARED)
    .filter((path) => LIBRARY_TOASTER.test(readFileSync(path, "utf8")))
    .map((path) => relative(process.cwd(), path));
  assert.deepEqual(
    offenders,
    [],
    'Import Toaster from "@/components/ui/toaster" so the toast follows the theme.',
  );
});
