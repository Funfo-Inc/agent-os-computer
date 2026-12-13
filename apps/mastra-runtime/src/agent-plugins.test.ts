import { strict as assert } from "node:assert";
import { test } from "node:test";
import { zipSync, strToU8 } from "fflate";

import {
  AGENT_PLUGIN_MCP_SCHEMA_ID,
  AGENT_PLUGIN_SCHEMA_ID,
  discoverPluginSkills,
  expandPluginPlaceholders,
  isValidAgentPluginName,
  parseAgentPluginManifest,
  parseAgentPluginMcpConfig,
  pluginMcpClientId,
  pluginScopedSkillId,
  unpackAgentPluginArchive,
} from "./agent-plugins.js";

function manifest(extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ $schema: AGENT_PLUGIN_SCHEMA_ID, name: "acme.tools", ...extra });
}

function mcpConfig(servers: Record<string, unknown>): string {
  return JSON.stringify({ $schema: AGENT_PLUGIN_MCP_SCHEMA_ID, mcpServers: servers });
}

// --- plugin name rules ------------------------------------------------------

test("plugin name pattern accepts spec examples and rejects invalid ones", () => {
  for (const valid of ["my-plugin", "acme.tools", "lint3r", "a", "0", "a-b.c"]) {
    assert.equal(isValidAgentPluginName(valid), true, valid);
  }
  for (const invalid of [
    "My-Plugin", // uppercase
    "-start", // leading hyphen
    "end-", // trailing hyphen
    "a--b", // consecutive hyphens
    "a..b", // consecutive periods
    ".start",
    "end.",
    "",
    "a".repeat(65),
    "with space",
    "with/slash",
  ]) {
    assert.equal(isValidAgentPluginName(invalid), false, invalid);
  }
});

// --- plugin.json ------------------------------------------------------------

test("parseAgentPluginManifest accepts a minimal manifest", () => {
  const result = parseAgentPluginManifest(manifest());
  assert.ok(result.ok);
  assert.equal(result.manifest.name, "acme.tools");
  assert.deepEqual(result.warnings, []);
});

test("parseAgentPluginManifest rejects a wrong or missing $schema", () => {
  for (const raw of [
    JSON.stringify({ name: "x" }),
    JSON.stringify({ $schema: "https://example.com/other.json", name: "x" }),
  ]) {
    const result = parseAgentPluginManifest(raw);
    assert.equal(result.ok, false);
  }
});

test("parseAgentPluginManifest rejects invalid names and bad field types", () => {
  assert.equal(parseAgentPluginManifest(manifest({ name: "My-Plugin" })).ok, false);
  assert.equal(parseAgentPluginManifest(manifest({ version: 2 })).ok, false);
  assert.equal(parseAgentPluginManifest(manifest({ keywords: ["a", 1] })).ok, false);
  assert.equal(parseAgentPluginManifest(manifest({ author: "someone" })).ok, false);
  assert.equal(parseAgentPluginManifest(manifest({ author: { name: "a", x: "y" } })).ok, false);
  assert.equal(parseAgentPluginManifest("not json").ok, false);
});

test("parseAgentPluginManifest treats unknown top-level fields as non-fatal warnings", () => {
  const result = parseAgentPluginManifest(manifest({ futureField: { a: 1 } }));
  assert.ok(result.ok);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0]!, /futureField/);
});

test("parseAgentPluginManifest ignores non-object extensions with a warning", () => {
  const result = parseAgentPluginManifest(manifest({ extensions: "nope" }));
  assert.ok(result.ok);
  assert.equal(result.manifest.extensions, undefined);
  assert.equal(result.warnings.length, 1);

  const mixed = parseAgentPluginManifest(
    manifest({ extensions: { "com.example.ok": { a: 1 }, "com.example.bad": 5 } }),
  );
  assert.ok(mixed.ok);
  assert.deepEqual(Object.keys(mixed.manifest.extensions ?? {}), ["com.example.ok"]);
});

test("parseAgentPluginManifest keeps full metadata", () => {
  const result = parseAgentPluginManifest(
    manifest({
      version: "1.2.3",
      description: "d",
      author: { name: "n", email: "e", url: "u" },
      homepage: "https://example.com",
      repository: "https://github.com/x/y",
      license: "MIT",
      keywords: ["a", "b"],
    }),
  );
  assert.ok(result.ok);
  assert.equal(result.manifest.version, "1.2.3");
  assert.deepEqual(result.manifest.keywords, ["a", "b"]);
  assert.deepEqual(result.manifest.author, { name: "n", email: "e", url: "u" });
});

// --- mcp.json ---------------------------------------------------------------

test("parseAgentPluginMcpConfig accepts valid stdio, streamable-http, and sse servers", () => {
  const result = parseAgentPluginMcpConfig(
    mcpConfig({
      local: { type: "stdio", command: "./bin/server", args: ["--flag"], env: { A: "1" } },
      remote: { type: "streamable-http", url: "https://mcp.example.com/mcp", headers: { "X-Key": "v" } },
      legacy: { type: "sse", url: "https://mcp.example.com/sse" },
    }),
  );
  assert.ok(result.ok);
  assert.deepEqual(Object.keys(result.servers).sort(), ["legacy", "local", "remote"]);
  assert.deepEqual(result.skippedServers, []);
});

test("parseAgentPluginMcpConfig rejects the whole document on schema-level failures", () => {
  assert.equal(parseAgentPluginMcpConfig("not json").ok, false);
  assert.equal(
    parseAgentPluginMcpConfig(JSON.stringify({ mcpServers: {} })).ok,
    false,
    "missing $schema",
  );
  assert.equal(
    parseAgentPluginMcpConfig(JSON.stringify({ $schema: AGENT_PLUGIN_MCP_SCHEMA_ID })).ok,
    false,
    "missing mcpServers",
  );
});

test("parseAgentPluginMcpConfig skips invalid entries individually", () => {
  const result = parseAgentPluginMcpConfig(
    mcpConfig({
      ok: { type: "stdio", command: "npx" },
      badType: { type: "websocket", url: "wss://x" },
      insecure: { type: "streamable-http", url: "http://mcp.example.com/mcp" },
      fragment: { type: "streamable-http", url: "https://mcp.example.com/mcp#frag" },
      reservedEnv: { type: "stdio", command: "npx", env: { PLUGIN_ROOT: "/x" } },
      badCwd: { type: "stdio", command: "npx", cwd: "/absolute" },
      escapeCommand: { type: "stdio", command: "../../bin/sh" },
      absCommand: { type: "stdio", command: "/bin/sh" },
      unknownField: { type: "stdio", command: "npx", extra: true },
    }),
  );
  assert.ok(result.ok);
  assert.deepEqual(Object.keys(result.servers), ["ok"]);
  assert.equal(result.skippedServers.length, 8);
});

test("parseAgentPluginMcpConfig allows plain http only for loopback hosts", () => {
  const result = parseAgentPluginMcpConfig(
    mcpConfig({
      localhost: { type: "streamable-http", url: "http://localhost:3000/mcp" },
      loopback: { type: "streamable-http", url: "http://127.0.0.1:8080/mcp" },
      v6: { type: "streamable-http", url: "http://[::1]:8080/mcp" },
      remote: { type: "streamable-http", url: "http://example.com/mcp" },
    }),
  );
  assert.ok(result.ok);
  assert.deepEqual(Object.keys(result.servers).sort(), ["localhost", "loopback", "v6"]);
  assert.equal(result.skippedServers.length, 1);
  assert.equal(result.skippedServers[0]!.name, "remote");
});

test("parseAgentPluginMcpConfig accepts spec cwd forms", () => {
  const result = parseAgentPluginMcpConfig(
    mcpConfig({
      rel: { type: "stdio", command: "npx", cwd: "./sub" },
      root: { type: "stdio", command: "npx", cwd: "${PLUGIN_ROOT}/sub" },
      rootBare: { type: "stdio", command: "npx", cwd: "${PLUGIN_ROOT}" },
      data: { type: "stdio", command: "npx", cwd: "${PLUGIN_DATA}/cache" },
    }),
  );
  assert.ok(result.ok);
  assert.equal(Object.keys(result.servers).length, 4);
  assert.deepEqual(result.skippedServers, []);
});

// --- placeholder expansion --------------------------------------------------

test("expandPluginPlaceholders replaces both placeholders exactly", () => {
  const subst = { root: "/vol/plugins/p", data: "/vol/plugin-data/p" };
  assert.equal(
    expandPluginPlaceholders("${PLUGIN_ROOT}/bin:${PLUGIN_DATA}", subst),
    "/vol/plugins/p/bin:/vol/plugin-data/p",
  );
  assert.equal(expandPluginPlaceholders("no placeholders", subst), "no placeholders");
  // Partial/lookalike tokens are left alone.
  assert.equal(expandPluginPlaceholders("$PLUGIN_ROOT ${PLUGIN_HOME}", subst), "$PLUGIN_ROOT ${PLUGIN_HOME}");
});

test("expandPluginPlaceholders is non-recursive", () => {
  // A replacement value containing a placeholder token must not be re-expanded.
  const subst = { root: "/weird/${PLUGIN_DATA}", data: "/data" };
  assert.equal(expandPluginPlaceholders("${PLUGIN_ROOT}/x", subst), "/weird/${PLUGIN_DATA}/x");
});

// --- skill discovery --------------------------------------------------------

test("discoverPluginSkills groups skills/<dir>/ entries and validates SKILL.md", () => {
  const data = new Uint8Array([1]);
  const { skills, invalidSkills } = discoverPluginSkills([
    { path: "plugin.json", data },
    { path: "skills/alpha/SKILL.md", data },
    { path: "skills/alpha/references/notes.md", data },
    { path: "skills/beta/README.md", data }, // no SKILL.md → invalid
    { path: "skills/loose-file.md", data }, // not a skill dir → ignored
    { path: "other/skills/gamma/SKILL.md", data }, // not the fixed location → ignored
  ]);
  assert.deepEqual(
    skills.map((skill) => skill.dirName),
    ["alpha"],
  );
  assert.deepEqual(skills[0]!.files.map((file) => file.path).sort(), [
    "SKILL.md",
    "references/notes.md",
  ]);
  assert.deepEqual(invalidSkills, [{ dirName: "beta", reason: "missing SKILL.md" }]);
});

// --- id mapping -------------------------------------------------------------

test("pluginScopedSkillId namespaces skills under a sanitized plugin prefix", () => {
  assert.equal(pluginScopedSkillId("acme.tools", "github"), "acme-tools-github");
  assert.equal(pluginScopedSkillId("my-plugin", "data_cleaner"), "my-plugin-data_cleaner");
  // Digit-leading names get a letter prefix to satisfy the runtime id rule.
  assert.equal(pluginScopedSkillId("3d-tools", "mesh"), "p-3d-tools-mesh");
  // Truncated to the 64-char id cap.
  const long = pluginScopedSkillId("a".repeat(64), "b".repeat(64));
  assert.ok(long);
  assert.ok(long.length <= 64);
});

test("pluginMcpClientId flattens periods to hyphens", () => {
  assert.equal(pluginMcpClientId("acme.tools"), "acme-tools");
  assert.equal(pluginMcpClientId("my-plugin"), "my-plugin");
  assert.equal(pluginMcpClientId("lint3r"), "lint3r");
});

// --- archive unpack ---------------------------------------------------------

test("unpackAgentPluginArchive strips a single wrapper folder and keeps structure", () => {
  const zipped = zipSync({
    "my-plugin/plugin.json": strToU8(manifest()),
    "my-plugin/skills/alpha/SKILL.md": strToU8("---\ndescription: a\n---\nbody"),
    "my-plugin/mcp.json": strToU8(mcpConfig({})),
    "my-plugin/assets/logo.png": new Uint8Array([137, 80, 78, 71]),
    "__MACOSX/junk": strToU8("x"),
    "my-plugin/.DS_Store": strToU8("x"),
  });
  const result = unpackAgentPluginArchive(zipped);
  assert.ok(result.ok);
  assert.deepEqual(result.files.map((file) => file.path).sort(), [
    "assets/logo.png",
    "mcp.json",
    "plugin.json",
    "skills/alpha/SKILL.md",
  ]);
});

test("unpackAgentPluginArchive rejects traversal paths and non-zip bytes", () => {
  // A root-level file alongside the traversal entry prevents the
  // single-wrapper-folder strip from masking it.
  const traversal = zipSync({ "plugin.json": strToU8(manifest()), "../evil.txt": strToU8("x") });
  const result = unpackAgentPluginArchive(traversal);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "invalid_path");

  const garbage = unpackAgentPluginArchive(new Uint8Array([1, 2, 3]));
  assert.equal(garbage.ok, false);
  if (!garbage.ok) assert.equal(garbage.code, "invalid_zip");
});
