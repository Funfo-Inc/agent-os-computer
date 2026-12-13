/**
 * Agent Plugins (https://agent-plugins.org) v1.0.0 support.
 *
 * A plugin is a plain directory: a `plugin.json` manifest at the root, an
 * optional `skills/` directory whose immediate children are Agent-Skills-format
 * skill folders (each with a `SKILL.md`), and an optional `mcp.json` declaring
 * MCP servers. This module implements the client side of the spec for the
 * runtime:
 *
 *   - Validation of `plugin.json` / `mcp.json` against the published 1.0.0
 *     schemas, with the spec's failure boundaries: an invalid manifest rejects
 *     the whole plugin; an invalid `mcp.json` invalidates only the MCP
 *     component; an invalid skill or server entry is skipped individually.
 *   - `${PLUGIN_ROOT}` / `${PLUGIN_DATA}` placeholder expansion (args, env
 *     values, and cwd only — never `command` or env keys), and the reserved
 *     PLUGIN_ROOT/PLUGIN_DATA subprocess env vars for stdio servers.
 *   - Path containment: `./`-relative commands and cwd values must resolve
 *     inside the plugin root (or PLUGIN_DATA for cwd). Bundles are unpacked
 *     from zips by fflate, which writes plain files only, so a lexical
 *     containment check is sufficient — no symlinks can exist in the tree.
 *
 * Installation maps plugin components onto the runtime's existing stores
 * rather than inventing parallel ones:
 *
 *   - Each skill publishes into `editor.skill` through the multi-file bundle
 *     path (blob tree), under a plugin-scoped id `<plugin>-<skillDir>` — the
 *     same prefix-namespacing strategy the lark-/gws- CLI installs use. The
 *     blob-tree path materializes raw bytes, so skill frontmatter the runtime
 *     doesn't model (metadata, compatibility) survives verbatim.
 *   - `mcp.json` becomes ONE stored MCP client per plugin (id = sanitized
 *     plugin name) carrying every valid server, published via
 *     `commitMcpClientSnapshot` like the admin route does.
 *
 * The plugin directory itself is materialized to `<root>/plugins/<name>/`
 * (see config.ts) so `${PLUGIN_ROOT}`-relative references keep working, and a
 * receipt under `<root>/plugins/.receipts/` records which skill ids / MCP
 * client id the plugin owns so uninstall and re-install can clean up
 * precisely — including components whose ids an operator could otherwise
 * collide with.
 */
import { unzipSync } from "fflate";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";

import {
  detectSkillBundleCommonRoot,
  isSkillBundleJunkEntry,
  normalizeSkillBundleEntryPath,
  pluginDataPath,
  pluginInstallPath,
  pluginReceiptsPath,
  tenantPluginsPath,
  type SkillBundleFile,
} from "./config.js";
import {
  agentsAttachedToSkill,
  deleteEditorSkill,
  materializeAttachedSkillsForAgent,
  normalizeSkillId,
  publishEditorSkillBundle,
  summarizeEditorSkill,
  type SkillSummary,
} from "./skill-editor.js";
import { listEditorAgents, upsertEditorAgent, type RuntimeState } from "./agents.js";
import { commitMcpClientSnapshot } from "./mcp.js";
import { evictLiveMcpClient } from "./mcp-live.js";
import { reportSkillEvent } from "./skill-events.js";

export const AGENT_PLUGIN_SCHEMA_ID =
  "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";
export const AGENT_PLUGIN_MCP_SCHEMA_ID =
  "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json";
export const AGENT_PLUGIN_SPEC_VERSION = "1.0.0";

/** Spec name rule: 1–64 chars, lowercase alnum/hyphen/period, no consecutive
 *  `--` or `..`, starts and ends alphanumeric. */
export const AGENT_PLUGIN_NAME_PATTERN =
  /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

// Plugins bundle several skills plus supporting files (the freee skill alone
// is ~110 files), so the caps sit well above the single-skill bundle policy
// while still bounding zip-bomb risk.
export const PLUGIN_BUNDLE_MAX_COMPRESSED_BYTES = 10 * 1024 * 1024;
export const PLUGIN_BUNDLE_MAX_UNCOMPRESSED_BYTES = 40 * 1024 * 1024;
export const PLUGIN_BUNDLE_MAX_FILES = 500;

/** Mirrors SKILL_ID_PATTERN in skill-editor.ts / tools/skills.ts. */
const SKILL_ID_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;
/** Mirrors normalizeIdentifier in server.ts (MCP client ids). */
const MCP_CLIENT_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,63}[a-z0-9])?$/;

export type AgentPluginManifest = {
  name: string;
  version?: string;
  description?: string;
  author?: { name?: string; email?: string; url?: string };
  homepage?: string;
  repository?: string;
  license?: string;
  keywords?: string[];
  extensions?: Record<string, Record<string, unknown>>;
};

export type AgentPluginMcpServer =
  | {
      type: "stdio";
      command: string;
      args: string[];
      env: Record<string, string>;
      cwd?: string;
    }
  | {
      type: "streamable-http" | "sse";
      url: string;
      headers?: Record<string, string>;
    };

export function isValidAgentPluginName(name: string): boolean {
  return (
    typeof name === "string" &&
    name.length >= 1 &&
    name.length <= 64 &&
    AGENT_PLUGIN_NAME_PATTERN.test(name)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

const MANIFEST_STRING_FIELDS = [
  "version",
  "description",
  "homepage",
  "repository",
  "license",
] as const;

const MANIFEST_KNOWN_FIELDS = new Set<string>([
  "$schema",
  "name",
  ...MANIFEST_STRING_FIELDS,
  "author",
  "keywords",
  "extensions",
]);

/**
 * Parse and validate a `plugin.json` document. Follows the spec's client
 * conformance rules rather than the raw JSON Schema where they differ: an
 * unknown top-level field or a non-object `extensions` value is reported as a
 * warning and ignored (non-fatal); a known field with the wrong type is a
 * validation failure, which rejects the entire plugin.
 */
export function parseAgentPluginManifest(
  raw: string,
): { ok: true; manifest: AgentPluginManifest; warnings: string[] } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return {
      ok: false,
      error: `plugin.json is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!isRecord(parsed)) {
    return { ok: false, error: "plugin.json must be a JSON object" };
  }
  if (parsed.$schema !== AGENT_PLUGIN_SCHEMA_ID) {
    return {
      ok: false,
      error: `plugin.json $schema must be "${AGENT_PLUGIN_SCHEMA_ID}"`,
    };
  }
  if (typeof parsed.name !== "string" || !isValidAgentPluginName(parsed.name)) {
    return {
      ok: false,
      error:
        "plugin.json name must be 1-64 chars of lowercase letters, digits, hyphens, and periods (no leading/trailing/consecutive separators)",
    };
  }

  const warnings: string[] = [];
  const manifest: AgentPluginManifest = { name: parsed.name };

  for (const field of MANIFEST_STRING_FIELDS) {
    const value = parsed[field];
    if (value === undefined) continue;
    if (typeof value !== "string") {
      return { ok: false, error: `plugin.json "${field}" must be a string` };
    }
    manifest[field] = value;
  }

  if (parsed.keywords !== undefined) {
    if (
      !Array.isArray(parsed.keywords) ||
      parsed.keywords.some((entry) => typeof entry !== "string")
    ) {
      return { ok: false, error: 'plugin.json "keywords" must be an array of strings' };
    }
    manifest.keywords = parsed.keywords as string[];
  }

  if (parsed.author !== undefined) {
    if (!isRecord(parsed.author)) {
      return { ok: false, error: 'plugin.json "author" must be an object' };
    }
    const author: AgentPluginManifest["author"] = {};
    for (const [key, value] of Object.entries(parsed.author)) {
      if (key !== "name" && key !== "email" && key !== "url") {
        return { ok: false, error: `plugin.json "author" has unknown field "${key}"` };
      }
      if (typeof value !== "string") {
        return { ok: false, error: `plugin.json "author.${key}" must be a string` };
      }
      author[key] = value;
    }
    manifest.author = author;
  }

  if (parsed.extensions !== undefined) {
    if (!isRecord(parsed.extensions)) {
      warnings.push('plugin.json "extensions" is not an object; ignored');
    } else {
      const extensions: Record<string, Record<string, unknown>> = {};
      for (const [namespace, value] of Object.entries(parsed.extensions)) {
        if (!isRecord(value)) {
          warnings.push(`plugin.json extensions["${namespace}"] is not an object; ignored`);
          continue;
        }
        extensions[namespace] = value;
      }
      manifest.extensions = extensions;
    }
  }

  for (const key of Object.keys(parsed)) {
    if (!MANIFEST_KNOWN_FIELDS.has(key)) {
      warnings.push(`plugin.json has unknown field "${key}"; ignored`);
    }
  }

  return { ok: true, manifest, warnings };
}

const CWD_PATTERN = /^(?:\.\/|\$\{PLUGIN_ROOT\}(?:\/|$)|\$\{PLUGIN_DATA\}(?:\/|$))/;
const RESERVED_ENV_KEYS = new Set(["PLUGIN_ROOT", "PLUGIN_DATA"]);

/**
 * Expand `${PLUGIN_ROOT}` / `${PLUGIN_DATA}` exactly and non-recursively —
 * one pass over the original string; replacement text is never rescanned.
 * Per spec this applies to MCP `args`, `env` VALUES, and `cwd` only.
 */
export function expandPluginPlaceholders(
  value: string,
  subst: { root: string; data: string },
): string {
  return value.replace(/\$\{PLUGIN_(ROOT|DATA)\}/g, (_match, which: string) =>
    which === "ROOT" ? subst.root : subst.data,
  );
}

/** "Single executable token": a bare name (PATH-resolved) or a `./`-relative
 *  plugin path. Anything else — absolute paths, `..`, backslashes — is out. */
function isValidStdioCommand(command: string): boolean {
  if (!command || command.includes("\\") || command.includes("\0")) return false;
  if (command.startsWith("./")) {
    const segments = command.slice(2).split("/");
    return (
      segments.length > 0 &&
      segments.every((segment) => segment && segment !== "." && segment !== "..")
    );
  }
  return !command.includes("/") && command !== "." && command !== "..";
}

function isLoopbackHostname(hostname: string): boolean {
  // WHATWG URL keeps the brackets on IPv6 hostnames.
  if (hostname === "localhost" || hostname === "[::1]" || hostname === "::1") return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname);
}

function validateMcpServerUrl(raw: string): { ok: true; url: string } | { ok: false; reason: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: "url is not a valid absolute URL" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, reason: "url must use http or https" };
  }
  if (url.hash) {
    return { ok: false, reason: "url must not contain a fragment" };
  }
  if (url.protocol === "http:" && !isLoopbackHostname(url.hostname)) {
    return { ok: false, reason: "http urls are only allowed for localhost/loopback hosts" };
  }
  return { ok: true, url: url.toString() };
}

function stringRecordOrNull(value: unknown): Record<string, string> | null {
  if (value === undefined) return {};
  if (!isRecord(value)) return null;
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(value)) {
    if (typeof val !== "string") return null;
    out[key] = val;
  }
  return out;
}

const STDIO_SERVER_FIELDS = new Set(["type", "command", "args", "env", "cwd"]);
const HTTP_SERVER_FIELDS = new Set(["type", "url", "headers"]);

function parseMcpServerEntry(
  value: unknown,
): { ok: true; server: AgentPluginMcpServer } | { ok: false; reason: string } {
  if (!isRecord(value)) return { ok: false, reason: "server entry must be an object" };
  const type = value.type;
  if (type === "stdio") {
    for (const key of Object.keys(value)) {
      if (!STDIO_SERVER_FIELDS.has(key)) {
        return { ok: false, reason: `unknown field "${key}" on stdio server` };
      }
    }
    if (typeof value.command !== "string" || !isValidStdioCommand(value.command)) {
      return {
        ok: false,
        reason: "command must be a bare executable name or a ./-relative plugin path",
      };
    }
    let args: string[] = [];
    if (value.args !== undefined) {
      if (!Array.isArray(value.args) || value.args.some((entry) => typeof entry !== "string")) {
        return { ok: false, reason: "args must be an array of strings" };
      }
      args = value.args as string[];
    }
    const env = stringRecordOrNull(value.env);
    if (env === null) return { ok: false, reason: "env must be an object of string values" };
    for (const key of Object.keys(env)) {
      if (RESERVED_ENV_KEYS.has(key)) {
        return { ok: false, reason: `env must not contain the reserved key "${key}"` };
      }
    }
    let cwd: string | undefined;
    if (value.cwd !== undefined) {
      if (typeof value.cwd !== "string" || !CWD_PATTERN.test(value.cwd)) {
        return {
          ok: false,
          reason: "cwd must be ./-relative or start with ${PLUGIN_ROOT} or ${PLUGIN_DATA}",
        };
      }
      cwd = value.cwd;
    }
    return { ok: true, server: { type: "stdio", command: value.command, args, env, cwd } };
  }
  if (type === "streamable-http" || type === "sse") {
    for (const key of Object.keys(value)) {
      if (!HTTP_SERVER_FIELDS.has(key)) {
        return { ok: false, reason: `unknown field "${key}" on ${type} server` };
      }
    }
    if (typeof value.url !== "string") {
      return { ok: false, reason: "url must be a string" };
    }
    const checked = validateMcpServerUrl(value.url);
    if (!checked.ok) return { ok: false, reason: checked.reason };
    const headers = stringRecordOrNull(value.headers);
    if (headers === null) {
      return { ok: false, reason: "headers must be an object of string values" };
    }
    return {
      ok: true,
      server: {
        type,
        url: checked.url,
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
      },
    };
  }
  return { ok: false, reason: 'type must be "stdio", "streamable-http", or "sse"' };
}

/**
 * Parse and validate an `mcp.json` document. A malformed document invalidates
 * the whole MCP component (`ok: false` — the caller keeps loading skills);
 * an invalid individual server entry is skipped and reported.
 */
export function parseAgentPluginMcpConfig(
  raw: string,
):
  | {
      ok: true;
      servers: Record<string, AgentPluginMcpServer>;
      skippedServers: Array<{ name: string; reason: string }>;
    }
  | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return {
      ok: false,
      error: `mcp.json is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!isRecord(parsed)) return { ok: false, error: "mcp.json must be a JSON object" };
  if (parsed.$schema !== AGENT_PLUGIN_MCP_SCHEMA_ID) {
    return { ok: false, error: `mcp.json $schema must be "${AGENT_PLUGIN_MCP_SCHEMA_ID}"` };
  }
  if (!isRecord(parsed.mcpServers)) {
    return { ok: false, error: 'mcp.json "mcpServers" must be an object' };
  }
  const servers: Record<string, AgentPluginMcpServer> = {};
  const skippedServers: Array<{ name: string; reason: string }> = [];
  for (const [name, value] of Object.entries(parsed.mcpServers)) {
    const entry = parseMcpServerEntry(value);
    if (entry.ok) servers[name] = entry.server;
    else skippedServers.push({ name, reason: entry.reason });
  }
  return { ok: true, servers, skippedServers };
}

export type AgentPluginSkillDir = { dirName: string; files: SkillBundleFile[] };

/**
 * Skill discovery per spec: each immediate child directory of `skills/` that
 * contains a `SKILL.md`. Files elsewhere in the plugin are not skills; a
 * skill dir without SKILL.md is reported as invalid and skipped.
 */
export function discoverPluginSkills(files: SkillBundleFile[]): {
  skills: AgentPluginSkillDir[];
  invalidSkills: Array<{ dirName: string; reason: string }>;
} {
  const groups = new Map<string, SkillBundleFile[]>();
  for (const file of files) {
    const match = file.path.match(/^skills\/([^/]+)\/(.+)$/);
    const dirName = match?.[1];
    const rel = match?.[2];
    if (!dirName || !rel) continue;
    const group = groups.get(dirName) ?? [];
    group.push({ path: rel, data: file.data });
    groups.set(dirName, group);
  }
  const skills: AgentPluginSkillDir[] = [];
  const invalidSkills: Array<{ dirName: string; reason: string }> = [];
  for (const dirName of Array.from(groups.keys()).sort()) {
    const group = groups.get(dirName)!;
    if (!group.some((file) => file.path === "SKILL.md")) {
      invalidSkills.push({ dirName, reason: "missing SKILL.md" });
      continue;
    }
    skills.push({ dirName, files: group });
  }
  return { skills, invalidSkills };
}

/**
 * Runtime skill id for a plugin skill: `<plugin>-<skillDir>`, sanitized to
 * the tenant-global SKILL_ID_PATTERN. The plugin-name prefix namespaces the
 * flat tenant skill library so two plugins shipping a `github/` skill don't
 * collide — the same strategy the lark-/gws- CLI skill imports use.
 */
export function pluginScopedSkillId(pluginName: string, skillDir: string): string | null {
  const base = `${pluginName}-${skillDir}`
    .toLowerCase()
    .replace(/\./g, "-")
    .replace(/[^a-z0-9_-]/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-_]+/, "");
  const prefixed = /^[a-z]/.test(base) ? base : `p-${base}`;
  const id = prefixed.slice(0, 64);
  return SKILL_ID_PATTERN.test(id) ? id : null;
}

/** Stored MCP client id for a plugin: the plugin name with periods flattened
 *  to hyphens (client ids don't allow periods). One client per plugin. */
export function pluginMcpClientId(pluginName: string): string | null {
  const id = pluginName.replace(/\./g, "-").replace(/-{2,}/g, "-");
  return MCP_CLIENT_ID_PATTERN.test(id) ? id : null;
}

/**
 * Unzip an uploaded plugin archive into normalized relative file entries.
 * Reuses the skill-bundle pipeline (junk filter, single-wrapper-folder strip,
 * zip-slip-safe path normalization) with plugin-level caps and no text-only
 * extension allowlist — the spec allows arbitrary supporting files, and the
 * caps plus path checks bound the risk.
 */
export function unpackAgentPluginArchive(
  zipBytes: Uint8Array,
): { ok: true; files: SkillBundleFile[] } | { ok: false; error: string; code: string; status: 400 | 413 } {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zipBytes);
  } catch (err) {
    return {
      ok: false,
      error: `not a valid zip archive: ${err instanceof Error ? err.message : String(err)}`,
      code: "invalid_zip",
      status: 400,
    };
  }

  const realEntries: Array<{ rawPath: string; data: Uint8Array }> = [];
  for (const [rawPath, data] of Object.entries(entries)) {
    if (rawPath.endsWith("/") || rawPath.endsWith("\\")) continue;
    if (isSkillBundleJunkEntry(rawPath)) continue;
    realEntries.push({ rawPath, data });
  }

  const commonRoot = detectSkillBundleCommonRoot(realEntries.map((entry) => entry.rawPath));
  const rootPrefix = commonRoot ? `${commonRoot}/` : "";

  const files: SkillBundleFile[] = [];
  let totalUncompressed = 0;
  for (const { rawPath, data } of realEntries) {
    const normalized = rawPath.replace(/\\/g, "/").replace(/^\/+/, "");
    const stripped =
      rootPrefix && normalized.startsWith(rootPrefix)
        ? normalized.slice(rootPrefix.length)
        : normalized;
    const rel = normalizeSkillBundleEntryPath(stripped);
    if (!rel) {
      return {
        ok: false,
        error: `invalid path in plugin archive: ${rawPath}`,
        code: "invalid_path",
        status: 400,
      };
    }
    totalUncompressed += data.byteLength;
    if (totalUncompressed > PLUGIN_BUNDLE_MAX_UNCOMPRESSED_BYTES) {
      return {
        ok: false,
        error: `plugin archive exceeds uncompressed cap (${PLUGIN_BUNDLE_MAX_UNCOMPRESSED_BYTES} bytes)`,
        code: "uncompressed_too_large",
        status: 413,
      };
    }
    files.push({ path: rel, data });
    if (files.length > PLUGIN_BUNDLE_MAX_FILES) {
      return {
        ok: false,
        error: `plugin archive has more than ${PLUGIN_BUNDLE_MAX_FILES} files`,
        code: "too_many_files",
        status: 413,
      };
    }
  }
  if (files.length === 0) {
    return { ok: false, error: "plugin archive is empty", code: "empty", status: 400 };
  }
  return { ok: true, files };
}

// ---------------------------------------------------------------------------
// Install / uninstall / list (I/O)
// ---------------------------------------------------------------------------

export type AgentPluginReceipt = {
  specVersion: string;
  name: string;
  version: string | null;
  description: string | null;
  installedAt: string;
  skillIds: string[];
  mcpClientId: string | null;
  warnings: string[];
};

export type AgentPluginInstallReport = {
  plugin: { name: string; version: string | null; description: string | null };
  skills: SkillSummary[];
  skippedSkills: Array<{ dirName: string; reason: string }>;
  mcp:
    | {
        clientId: string;
        servers: string[];
        skippedServers: Array<{ name: string; reason: string }>;
      }
    | { skipped: string }
    | null;
  warnings: string[];
  replaced: boolean;
};

const decoder = new TextDecoder("utf-8", { fatal: false });

function receiptPath(root: string, name: string): string {
  return resolve(pluginReceiptsPath(root), `${name}.json`);
}

async function readPluginReceipt(root: string, name: string): Promise<AgentPluginReceipt | null> {
  try {
    const raw = await readFile(receiptPath(root, name), "utf8");
    const parsed = JSON.parse(raw) as AgentPluginReceipt;
    if (!parsed || typeof parsed.name !== "string") return null;
    return {
      ...parsed,
      skillIds: Array.isArray(parsed.skillIds)
        ? parsed.skillIds.filter((id): id is string => typeof id === "string")
        : [],
      mcpClientId: typeof parsed.mcpClientId === "string" ? parsed.mcpClientId : null,
      warnings: Array.isArray(parsed.warnings)
        ? parsed.warnings.filter((w): w is string => typeof w === "string")
        : [],
    };
  } catch {
    return null;
  }
}

function within(path: string, base: string): boolean {
  return path === base || path.startsWith(`${base}${sep}`);
}

type StoredMcpServer = {
  type: "stdio" | "http";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  url?: string;
  headers?: Record<string, string>;
};

/**
 * Map validated spec servers onto the runtime's stored MCP server shape,
 * applying placeholder expansion and command/cwd resolution against the
 * materialized plugin root. `streamable-http` maps to the stored `http`
 * transport. Legacy `sse` servers are skipped with a reason: `@mastra/mcp` 2.x
 * speaks Streamable HTTP only, so storing one would leave the agent with a
 * server that lists no tools and says nothing about why.
 */
function buildStoredMcpServers(
  parsed: Record<string, AgentPluginMcpServer>,
  ctx: { pluginRoot: string; dataDir: string },
): {
  servers: Record<string, StoredMcpServer>;
  skippedServers: Array<{ name: string; reason: string }>;
} {
  const servers: Record<string, StoredMcpServer> = {};
  const skippedServers: Array<{ name: string; reason: string }> = [];
  const expand = (value: string) =>
    expandPluginPlaceholders(value, { root: ctx.pluginRoot, data: ctx.dataDir });

  for (const [rawName, def] of Object.entries(parsed)) {
    const serverName = rawName
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "-")
      .replace(/-{2,}/g, "-")
      .replace(/^[-_]+|[-_]+$/g, "");
    if (!serverName) {
      skippedServers.push({ name: rawName, reason: "server name sanitizes to empty" });
      continue;
    }
    if (servers[serverName]) {
      skippedServers.push({ name: rawName, reason: `duplicate server name "${serverName}" after sanitization` });
      continue;
    }
    if (def.type === "stdio") {
      let command = def.command;
      if (command.startsWith("./")) {
        const abs = resolve(ctx.pluginRoot, command.slice(2));
        if (!within(abs, ctx.pluginRoot)) {
          skippedServers.push({ name: rawName, reason: "command escapes the plugin root" });
          continue;
        }
        command = abs;
      }
      let cwd = ctx.pluginRoot; // spec default: plugin root
      if (def.cwd) {
        const expanded = expand(def.cwd);
        const abs = expanded.startsWith("./")
          ? resolve(ctx.pluginRoot, expanded.slice(2))
          : resolve(expanded);
        if (!within(abs, ctx.pluginRoot) && !within(abs, ctx.dataDir)) {
          skippedServers.push({ name: rawName, reason: "cwd escapes the plugin root and data dir" });
          continue;
        }
        cwd = abs;
      }
      servers[serverName] = {
        type: "stdio",
        command,
        args: def.args.map(expand),
        // Spec conformance: subprocesses get PLUGIN_ROOT / PLUGIN_DATA in
        // their environment. The keys are reserved in mcp.json, so this
        // never clobbers author-provided values.
        env: {
          ...Object.fromEntries(Object.entries(def.env).map(([k, v]) => [k, expand(v)])),
          PLUGIN_ROOT: ctx.pluginRoot,
          PLUGIN_DATA: ctx.dataDir,
        },
        cwd,
      };
      continue;
    }
    if (def.type === "sse") {
      skippedServers.push({
        name: rawName,
        reason: "legacy SSE transport is not supported; use the server's Streamable HTTP URL",
      });
      continue;
    }
    servers[serverName] = {
      type: "http",
      url: def.url,
      ...(def.headers ? { headers: def.headers } : {}),
    };
  }
  return { servers, skippedServers };
}

async function removePluginSkill(
  state: RuntimeState,
  skillId: string,
): Promise<{ existed: boolean; attached: string[] }> {
  const resolved = await state.editor.skill.getById(skillId).catch(() => null);
  if (!resolved) return { existed: false, attached: [] };
  const attached = await agentsAttachedToSkill(state, skillId);
  await deleteEditorSkill(state, skillId);
  for (const slug of attached) {
    const row = state.rows.find((agent) => agent.slug === slug);
    const remaining = (row?.skill_names ?? []).filter(
      (name) => normalizeSkillId(name) !== skillId,
    );
    await materializeAttachedSkillsForAgent(state, slug, remaining);
  }
  reportSkillEvent(state.env, { kind: "deleted", skillId });
  return { existed: true, attached };
}

async function removePluginMcpClient(state: RuntimeState, clientId: string): Promise<boolean> {
  const stored = await state.editor.mcp.getById(clientId).catch(() => null);
  if (!stored) return false;
  const rows = await listEditorAgents(state);
  for (const row of rows) {
    if ((row.mcp_client_ids ?? []).includes(clientId)) {
      await upsertEditorAgent(state, {
        slug: row.slug,
        mcp_client_ids: (row.mcp_client_ids ?? []).filter((id) => id !== clientId),
      });
    }
  }
  await state.editor.mcp.delete(clientId);
  evictLiveMcpClient(clientId);
  return true;
}

async function rematerializeAgentsAttachedTo(state: RuntimeState, skillId: string): Promise<void> {
  const attached = await agentsAttachedToSkill(state, skillId);
  for (const slug of attached) {
    const row = state.rows.find((agent) => agent.slug === slug);
    if (!row) continue;
    await materializeAttachedSkillsForAgent(state, slug, row.skill_names);
  }
}

export async function installAgentPlugin(
  state: RuntimeState,
  files: SkillBundleFile[],
): Promise<
  | { ok: true; report: AgentPluginInstallReport }
  | { ok: false; error: string; code: string; status: 400 }
> {
  const manifestEntry = files.find((file) => file.path === "plugin.json");
  if (!manifestEntry) {
    return {
      ok: false,
      error: "plugin archive is missing plugin.json at its root",
      code: "missing_plugin_json",
      status: 400,
    };
  }
  // Failure boundary 1: an invalid plugin.json rejects the entire plugin.
  const parsed = parseAgentPluginManifest(decoder.decode(manifestEntry.data));
  if (!parsed.ok) {
    return { ok: false, error: parsed.error, code: "invalid_manifest", status: 400 };
  }
  const { manifest } = parsed;
  const warnings = [...parsed.warnings];
  const root = state.env.root;
  const previous = await readPluginReceipt(root, manifest.name);

  // Materialize the plugin directory verbatim — the directory IS the package,
  // and ${PLUGIN_ROOT}-relative commands/args need it on disk.
  const pluginRoot = pluginInstallPath(root, manifest.name);
  if (!within(pluginRoot, tenantPluginsPath(root))) {
    return { ok: false, error: "invalid plugin name", code: "invalid_manifest", status: 400 };
  }
  await rm(pluginRoot, { recursive: true, force: true }).catch(() => undefined);
  await mkdir(pluginRoot, { recursive: true });
  for (const file of files) {
    const target = resolve(pluginRoot, file.path);
    if (!within(target, pluginRoot) || target === pluginRoot) {
      return {
        ok: false,
        error: `plugin entry escapes the plugin dir: ${file.path}`,
        code: "invalid_path",
        status: 400,
      };
    }
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file.data);
  }
  // PLUGIN_DATA persists across re-installs by design — only uninstall removes it.
  const dataDir = pluginDataPath(root, manifest.name);
  await mkdir(dataDir, { recursive: true });

  // --- Skills (failure boundary 3: skip individually) ----------------------
  const { skills: skillDirs, invalidSkills } = discoverPluginSkills(files);
  const skippedSkills = [...invalidSkills];
  const installedSkills: SkillSummary[] = [];
  const skillIds: string[] = [];
  // Ids the new package version ships, whether or not they publish cleanly.
  // The stale-cleanup below only removes previously-owned ids OUTSIDE this
  // set, so a transient publish failure downgrades to "skipped" instead of
  // deleting the previously working skill.
  const attemptedSkillIds = new Set<string>();
  for (const dir of skillDirs) {
    const skillId = pluginScopedSkillId(manifest.name, dir.dirName);
    if (!skillId) {
      skippedSkills.push({ dirName: dir.dirName, reason: "cannot derive a valid skill id" });
      continue;
    }
    attemptedSkillIds.add(skillId);
    const existing = await state.editor.skill.getById(skillId).catch(() => null);
    if (existing && !previous?.skillIds.includes(skillId)) {
      skippedSkills.push({
        dirName: dir.dirName,
        reason: `skill id "${skillId}" already exists and is not owned by this plugin`,
      });
      continue;
    }
    try {
      const resolved = await publishEditorSkillBundle(state, { skillId, files: dir.files });
      installedSkills.push(await summarizeEditorSkill(state, resolved));
      skillIds.push(skillId);
      // A re-install of an attached skill must refresh the agents' on-disk copy.
      await rematerializeAgentsAttachedTo(state, skillId);
    } catch (err) {
      skippedSkills.push({
        dirName: dir.dirName,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // --- MCP (failure boundary 2: a malformed mcp.json invalidates only this
  // component; boundary 4: invalid server entries are skipped individually) --
  let mcpReport: AgentPluginInstallReport["mcp"] = null;
  let mcpClientId: string | null = null;
  const mcpEntry = files.find((file) => file.path === "mcp.json");
  if (mcpEntry) {
    const parsedMcp = parseAgentPluginMcpConfig(decoder.decode(mcpEntry.data));
    if (!parsedMcp.ok) {
      mcpReport = { skipped: parsedMcp.error };
    } else {
      const clientId = pluginMcpClientId(manifest.name);
      const existing = clientId
        ? await state.editor.mcp.getById(clientId).catch(() => null)
        : null;
      if (!clientId) {
        mcpReport = { skipped: "cannot derive a valid MCP client id from the plugin name" };
      } else if (existing && previous?.mcpClientId !== clientId) {
        mcpReport = {
          skipped: `MCP client id "${clientId}" already exists and is not owned by this plugin`,
        };
      } else {
        const { servers, skippedServers } = buildStoredMcpServers(parsedMcp.servers, {
          pluginRoot,
          dataDir,
        });
        const allSkipped = [...parsedMcp.skippedServers, ...skippedServers];
        if (Object.keys(servers).length === 0) {
          mcpReport = {
            skipped:
              allSkipped.length > 0
                ? `no usable MCP servers (${allSkipped
                    .map((entry) => `${entry.name}: ${entry.reason}`)
                    .join("; ")})`
                : "mcpServers is empty",
          };
        } else {
          if (!existing) {
            await state.editor.mcp.create({
              id: clientId,
              name: manifest.name,
              description: manifest.description,
              servers,
            });
          }
          await commitMcpClientSnapshot(
            state,
            clientId,
            {
              name: manifest.name,
              description: manifest.description,
              servers,
            },
            { status: "published" },
          );
          evictLiveMcpClient(clientId);
          mcpClientId = clientId;
          mcpReport = { clientId, servers: Object.keys(servers), skippedServers: allSkipped };
        }
      }
    }
  }

  // --- Clean up components a previous install owned but the new package
  // version no longer ships. Components the new version ships but failed to
  // install stay in place (reported as skipped) rather than being deleted. ---
  if (previous) {
    for (const staleId of previous.skillIds) {
      if (!attemptedSkillIds.has(staleId)) await removePluginSkill(state, staleId);
    }
    const attemptedMcpClientId = mcpEntry ? pluginMcpClientId(manifest.name) : null;
    if (previous.mcpClientId && previous.mcpClientId !== attemptedMcpClientId) {
      await removePluginMcpClient(state, previous.mcpClientId);
    }
  }

  // Receipt ownership = everything this plugin now owns: freshly published
  // ids plus previously-owned ids that were attempted but failed to republish
  // (those stay installed at their old version, and must stay owned so a
  // later uninstall or retry can still touch them).
  const ownedSkillIds = Array.from(
    new Set([
      ...skillIds,
      ...(previous?.skillIds ?? []).filter((id) => attemptedSkillIds.has(id)),
    ]),
  );
  const ownedMcpClientId =
    mcpClientId ??
    (mcpEntry && previous?.mcpClientId === pluginMcpClientId(manifest.name)
      ? previous.mcpClientId
      : null);
  const receipt: AgentPluginReceipt = {
    specVersion: AGENT_PLUGIN_SPEC_VERSION,
    name: manifest.name,
    version: manifest.version ?? null,
    description: manifest.description ?? null,
    installedAt: new Date().toISOString(),
    skillIds: ownedSkillIds,
    mcpClientId: ownedMcpClientId,
    warnings,
  };
  await mkdir(pluginReceiptsPath(root), { recursive: true });
  await writeFile(receiptPath(root, manifest.name), `${JSON.stringify(receipt, null, 2)}\n`, "utf8");

  return {
    ok: true,
    report: {
      plugin: {
        name: manifest.name,
        version: manifest.version ?? null,
        description: manifest.description ?? null,
      },
      skills: installedSkills,
      skippedSkills,
      mcp: mcpReport,
      warnings,
      replaced: !!previous,
    },
  };
}

export type AgentPluginUninstallReport = {
  name: string;
  removedSkills: string[];
  removedMcpClientId: string | null;
  detachedAgents: string[];
};

export async function uninstallAgentPlugin(
  state: RuntimeState,
  pluginName: string,
): Promise<
  | { ok: true; report: AgentPluginUninstallReport }
  | { ok: false; error: string; status: 400 | 404 }
> {
  if (!isValidAgentPluginName(pluginName)) {
    return { ok: false, error: "invalid plugin name", status: 400 };
  }
  const root = state.env.root;
  const receipt = await readPluginReceipt(root, pluginName);
  const pluginRoot = pluginInstallPath(root, pluginName);
  const dirManifest = await stat(resolve(pluginRoot, "plugin.json")).catch(() => null);
  if (!receipt && !dirManifest?.isFile()) {
    return { ok: false, error: "plugin is not installed", status: 404 };
  }

  // Without a receipt (e.g. it was lost), re-derive owned component ids from
  // the on-disk plugin dir via the same deterministic mapping install used.
  let skillIds = receipt?.skillIds ?? [];
  let mcpClientId = receipt?.mcpClientId ?? null;
  if (!receipt) {
    const skillsDir = resolve(pluginRoot, "skills");
    const entries = await readdir(skillsDir).catch(() => [] as string[]);
    skillIds = entries
      .map((entry) => pluginScopedSkillId(pluginName, entry))
      .filter((id): id is string => !!id);
    const mcpStat = await stat(resolve(pluginRoot, "mcp.json")).catch(() => null);
    mcpClientId = mcpStat?.isFile() ? pluginMcpClientId(pluginName) : null;
  }

  const removedSkills: string[] = [];
  const detachedAgents = new Set<string>();
  for (const skillId of skillIds) {
    const { existed, attached } = await removePluginSkill(state, skillId);
    if (existed) removedSkills.push(skillId);
    for (const slug of attached) detachedAgents.add(slug);
  }
  let removedMcpClientId: string | null = null;
  if (mcpClientId && (await removePluginMcpClient(state, mcpClientId))) {
    removedMcpClientId = mcpClientId;
  }

  await rm(pluginRoot, { recursive: true, force: true }).catch(() => undefined);
  await rm(pluginDataPath(root, pluginName), { recursive: true, force: true }).catch(
    () => undefined,
  );
  await rm(receiptPath(root, pluginName), { force: true }).catch(() => undefined);

  return {
    ok: true,
    report: {
      name: pluginName,
      removedSkills,
      removedMcpClientId,
      detachedAgents: Array.from(detachedAgents),
    },
  };
}

export type AgentPluginSummary = {
  name: string;
  version: string | null;
  description: string | null;
  installedAt: string | null;
  skillIds: string[];
  mcpClientId: string | null;
  warnings: string[];
};

export async function listInstalledAgentPlugins(root: string): Promise<AgentPluginSummary[]> {
  const base = tenantPluginsPath(root);
  const entries = await readdir(base).catch(() => [] as string[]);
  const summaries: AgentPluginSummary[] = [];
  for (const entry of entries.sort()) {
    if (!isValidAgentPluginName(entry)) continue; // skips .receipts and junk
    const manifestRaw = await readFile(resolve(base, entry, "plugin.json"), "utf8").catch(
      () => null,
    );
    if (manifestRaw === null) continue;
    const parsed = parseAgentPluginManifest(manifestRaw);
    const receipt = await readPluginReceipt(root, entry);
    summaries.push({
      name: entry,
      version: (parsed.ok ? parsed.manifest.version : receipt?.version) ?? null,
      description: (parsed.ok ? parsed.manifest.description : receipt?.description) ?? null,
      installedAt: receipt?.installedAt ?? null,
      skillIds: receipt?.skillIds ?? [],
      mcpClientId: receipt?.mcpClientId ?? null,
      warnings: receipt?.warnings ?? [],
    });
  }
  return summaries;
}
