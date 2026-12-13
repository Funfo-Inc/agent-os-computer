import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * The `migrations` CI job installs the Supabase CLI with `supabase/setup-cli`,
 * and the repo installs its own copy as a devDependency. Those are two separate
 * installs of the same tool, and they only agree because someone kept them in
 * sync by hand.
 *
 * The job used to say `version: latest`, which meant CI could replay migrations
 * and lint the schema on a different CLI than any developer runs — and resolved
 * that version through the unauthenticated GitHub releases API on every run,
 * which rate-limited and failed the job in seconds on PRs with no migrations at
 * all. It is pinned now; this is the guard that keeps the pin honest when the
 * devDependency is bumped.
 */

const WORKFLOW = ".github/workflows/test.yml";
const PACKAGE_JSON = "package.json";

test("the CI Supabase CLI is pinned to the version the repo depends on", () => {
  const workflow = readFileSync(WORKFLOW, "utf8");
  const pinned = /supabase\/setup-cli@v\d+\s+with:\s+version:\s*(\S+)/.exec(
    // Comments between the `uses:` and `with:` lines are noise for this match.
    workflow.replace(/^\s*#.*$/gm, ""),
  )?.[1];

  assert.ok(pinned, `${WORKFLOW}: could not find the setup-cli version input`);
  assert.notEqual(
    pinned,
    "latest",
    `${WORKFLOW}: 'latest' is resolved through the unauthenticated GitHub releases ` +
      "API on every run — it rate-limits, and it lets CI drift onto a CLI nobody " +
      "here runs. Pin the version instead.",
  );

  const pkg = JSON.parse(readFileSync(PACKAGE_JSON, "utf8")) as {
    devDependencies?: Record<string, string>;
    dependencies?: Record<string, string>;
  };
  const declared = pkg.devDependencies?.supabase ?? pkg.dependencies?.supabase;
  assert.ok(declared, `${PACKAGE_JSON}: no 'supabase' dependency to pin against`);

  // The dependency carries a range (`^2.95.4`); the workflow needs one exact
  // version. Comparing the floor is what catches "bumped the dep, forgot CI".
  const floor = declared.replace(/^[^0-9]*/, "");
  assert.equal(
    pinned,
    floor,
    `${WORKFLOW} installs Supabase CLI ${pinned} but ${PACKAGE_JSON} depends on ` +
      `${declared} — CI would lint and replay migrations on a different CLI than ` +
      "developers run. Update both together.",
  );
});
