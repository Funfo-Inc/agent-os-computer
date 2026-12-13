import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import {
  cliUpdateAvailable,
  compareCliVersions,
  fetchLatestCliVersion,
  firstChangelogVersion,
  githubReleaseVersion,
  parseCliVersion,
} from "./runtime-tool-versions";

test("parseCliVersion reads each CLI's --version output", () => {
  assert.equal(parseCliVersion("codex-cli 0.166.0"), "0.166.0");
  assert.equal(parseCliVersion("2.1.312 (Claude Code)"), "2.1.312");
  assert.equal(parseCliVersion("aws-cli/2.39.2 Python/3.13.7 Linux/6.1.0 exe/x86_64.debian.12"), "2.39.2");
  assert.equal(parseCliVersion("@salesforce/cli/2.156.8 linux-x64 node-v22.20.0"), "2.156.8");
  assert.equal(parseCliVersion("lark-cli version 1.0.98 "), "1.0.98");
  assert.equal(parseCliVersion("1.19.5"), "1.19.5");
  assert.equal(parseCliVersion("0.2.0-beta.1"), "0.2.0-beta.1");
  assert.equal(parseCliVersion("command not found"), null);
  assert.equal(parseCliVersion(""), null);
  assert.equal(parseCliVersion(null), null);
});

test("compareCliVersions orders numerically, pre-releases first", () => {
  assert.ok(compareCliVersions("0.166.0", "0.153.4") > 0);
  assert.ok(compareCliVersions("2.1.99", "2.1.312") < 0);
  assert.equal(compareCliVersions("1.0.98", "1.0.98"), 0);
  assert.ok(compareCliVersions("1.0.0-rc.1", "1.0.0") < 0);
  assert.ok(compareCliVersions("1.0.0", "1.0.0-rc.1") > 0);
});

test("an update is offered only when the latest is newer than what is installed", () => {
  assert.equal(cliUpdateAvailable("0.153.4", "0.166.0"), true);
  assert.equal(cliUpdateAvailable("0.166.0", "0.166.0"), false);
  assert.equal(cliUpdateAvailable("0.167.0", "0.166.0"), false);
  assert.equal(cliUpdateAvailable(null, "0.166.0"), false);
  assert.equal(cliUpdateAvailable("0.153.4", null), false);
});

test("firstChangelogVersion skips the title and takes the newest release", () => {
  const head = "=========\nCHANGELOG\n=========\n\n2.39.2\n======\n\n* api-change:``cleanrooms``: …\n\n2.39.1\n";
  assert.equal(firstChangelogVersion(head), "2.39.2");
  assert.equal(firstChangelogVersion("no versions here"), null);
});

test("fetchLatestCliVersion reads npm's latest and a changelog's first release", async () => {
  const calls: string[] = [];
  const fakeFetch = (async (url: string | URL | Request) => {
    const href = String(url);
    calls.push(href);
    if (href.startsWith("https://registry.npmjs.org/")) {
      return new Response(JSON.stringify({ version: "0.166.0" }), { status: 200 });
    }
    return new Response("=========\nCHANGELOG\n=========\n\n2.39.2\n======\n", { status: 206 });
  }) as typeof fetch;

  assert.equal(
    await fetchLatestCliVersion({ kind: "npm", package: "@openai/codex-test" }, fakeFetch),
    "0.166.0",
  );
  assert.equal(calls[0], "https://registry.npmjs.org/@openai%2Fcodex-test/latest");
  assert.equal(
    await fetchLatestCliVersion({ kind: "changelog", url: "https://example.test/CHANGELOG.rst" }, fakeFetch),
    "2.39.2",
  );
  // Cached: a second read doesn't fetch again.
  await fetchLatestCliVersion({ kind: "npm", package: "@openai/codex-test" }, fakeFetch);
  assert.equal(calls.length, 2);
});

test("fetchLatestCliVersion reads a GitHub repo's latest release from its redirect", async () => {
  const calls: Array<{ url: string; redirect?: RequestRedirect }> = [];
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), redirect: init?.redirect });
    return new Response(null, {
      status: 302,
      headers: { location: "https://github.com/cli/cli-test/releases/tag/v2.103.3" },
    });
  }) as typeof fetch;
  assert.equal(await fetchLatestCliVersion({ kind: "github", repo: "cli/cli-test" }, fakeFetch), "2.103.3");
  assert.deepEqual(calls, [{ url: "https://github.com/cli/cli-test/releases/latest", redirect: "manual" }]);
  assert.equal(githubReleaseVersion("https://github.com/supabase/cli/releases/tag/v2.122.0"), "2.122.0");
  // No release yet: GitHub sends the releases list instead of a tag.
  assert.equal(githubReleaseVersion("https://github.com/cli/cli/releases"), null);
  assert.equal(githubReleaseVersion(null), null);
});

test("fetchLatestCliVersion returns null when the registry can't be read", async () => {
  const failing = (async () => {
    throw new Error("offline");
  }) as typeof fetch;
  assert.equal(await fetchLatestCliVersion({ kind: "npm", package: "@test/offline-cli" }, failing), null);
  const notFound = (async () => new Response("{}", { status: 404 })) as typeof fetch;
  assert.equal(await fetchLatestCliVersion({ kind: "npm", package: "@test/missing-cli" }, notFound), null);
});

// The catalog plus the install scripts it shares with the image's built-in CLIs.
const catalogSource = ["src/lib/api/runtime-tools.ts", "src/lib/api/runtime-tool-scripts.ts"]
  .map((path) => readFileSync(join(process.cwd(), path), "utf8"))
  .join("\n");

test("no CLI install is pinned to a version", () => {
  assert.doesNotMatch(catalogSource, /\b(CLAUDE_CODE|CODEX)_VERSION="/);
  assert.match(catalogSource, /"@anthropic-ai\/claude-code@latest"/);
  assert.match(catalogSource, /"@openai\/codex@latest"/);
});

test("the Codex install checks the same config.toml keys the codex_pull_token tool writes", () => {
  const probe = catalogSource.match(/<<'CODEX_PROBE_CONFIG'\n([\s\S]*?)\nCODEX_PROBE_CONFIG/);
  assert.ok(probe, "the Codex install script writes a probe config.toml");
  const runtimeSource = readFileSync(
    join(process.cwd(), "apps/mastra-runtime/src/tools/codex-cli.ts"),
    "utf8",
  );
  const managed = runtimeSource.match(/MANAGED_CONFIG_TOML = `([\s\S]*?)`;/);
  assert.ok(managed, "codex-cli.ts defines MANAGED_CONFIG_TOML");
  const settings = (text: string) =>
    text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"))
      .sort();
  assert.deepEqual(settings(probe[1]), settings(managed[1]));
});
