import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

/**
 * A cloud provider's folder is reached only through its driver, and the
 * driver only through `installed-drivers.ts`. The open-source edition swaps
 * that one file for a local-only list and leaves the folder out, so an import
 * from anywhere else breaks its build (and `pnpm oss:export` reports it).
 */
const INSTALLED_DRIVERS = "src/lib/runtime/installed-drivers.ts";
const ALLOWED_IMPORTERS = new Set([INSTALLED_DRIVERS]);

/** The provider folders: every `src/lib/<folder>/` that installed-drivers.ts imports, but its own. */
function providerDirs(installedDrivers: string): string[] {
  const dirs = new Set<string>();
  for (const spec of importsOf(installedDrivers)) {
    const folder = /^@\/lib\/([^/]+)\//.exec(spec)?.[1];
    if (folder && folder !== "runtime") dirs.add(`src/lib/${folder}/`);
  }
  return [...dirs];
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(ts|tsx|mts)$/.test(name)) out.push(full);
  }
  return out;
}

/**
 * Every quoted module path, not only imports: a test that stubs a module by
 * path (`require.resolve("../<provider>/client")`) breaks the same way.
 */
function importsOf(source: string): string[] {
  const specs: string[] = [];
  const pattern = /["']((?:@\/|\.{1,2}\/)[^"'\s]+)["']/g;
  for (const match of source.matchAll(pattern)) specs.push(match[1]);
  return specs;
}

function resolvesInto(file: string, spec: string, dir: string): boolean {
  if (spec.startsWith("@/")) return `src/${spec.slice(2)}/`.startsWith(dir) || `src/${spec.slice(2)}`.startsWith(dir);
  if (!spec.startsWith(".")) return false;
  const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
  return `${target}/`.startsWith(dir) || target.startsWith(dir);
}

test("only installed-drivers.ts names a module in a cloud provider's folder", () => {
  const PROVIDER_DIRS = providerDirs(readFileSync(INSTALLED_DRIVERS, "utf8"));
  const offenders: string[] = [];
  for (const file of sourceFiles("src").map((f) => f.split(path.sep).join("/"))) {
    if (PROVIDER_DIRS.some((dir) => file.startsWith(dir))) continue;
    if (ALLOWED_IMPORTERS.has(file)) continue;
    const source = readFileSync(file, "utf8");
    for (const spec of importsOf(source)) {
      for (const dir of PROVIDER_DIRS) {
        if (resolvesInto(file, spec, dir)) offenders.push(`${file} imports ${spec}`);
      }
    }
  }
  assert.deepEqual(offenders, [], "go through src/lib/runtime/client.ts and the driver instead");
});

test("the boundary check sees relative and aliased imports", () => {
  assert.ok(resolvesInto("src/lib/runtime/client.ts", "@/lib/acme-cloud/client", "src/lib/acme-cloud/"));
  assert.ok(resolvesInto("src/lib/runtime/x.test.ts", "../acme-cloud/client", "src/lib/acme-cloud/"));
  assert.ok(!resolvesInto("src/lib/runtime/client.ts", "./acme-cloud-ish", "src/lib/acme-cloud/"));
  assert.deepEqual(
    importsOf(`import a from "@/x";\nstub("../acme-cloud/client", {});\nawait import("./y");\nconst s = "a b";`),
    ["@/x", "../acme-cloud/client", "./y"],
  );
});

test("the provider folders are the ones installed-drivers.ts imports", () => {
  const sample = [
    `import { acmeDriver } from "@/lib/acme-cloud/driver";`,
    `import type { RuntimeDriver } from "@/lib/runtime/driver";`,
    `import { localDriver } from "@/lib/runtime/local-driver";`,
  ].join("\n");
  assert.deepEqual(providerDirs(sample), ["src/lib/acme-cloud/"]);
});
