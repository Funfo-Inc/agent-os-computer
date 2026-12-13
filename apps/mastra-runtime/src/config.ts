import { randomInt } from "node:crypto";
import {
  cp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, normalize, resolve, sep } from "node:path";

import { EDITION_ENV, editionFromEnv, type AgentOsEdition } from "./edition.js";

export type AgentConfigRow = {
  id?: string;
  slug: string;
  name: string;
  description?: string | null;
  instructions: string;
  model: string;
  tool_names?: string[] | null;
};

export type RuntimeEnv = {
  tenantId: string;
  root: string;
  port: number;
  gatewaySecret: string;
  /**
   * The gateway secret before the last rotation, set only for the restart
   * that rotates it (`FUNFO_GATEWAY_SECRET_PREVIOUS`). It only opens a Keychain
   * file still encrypted under it (secrets.ts re-saves the file under the
   * current secret); it is never accepted as a credential.
   */
  gatewaySecretPrevious?: string | null;
  defaultModel: string;
  // "none" (default) and "bwrap" are Mastra's native LocalSandbox backends.
  // "uid" is Agent OS's per-agent OS-uid isolation (docs/runtime-sandbox-security.md):
  // the server runs as root and drops each shell command to a per-agent uid via
  // `setpriv`, so one agent's `execute_command` can't read another agent's
  // workspace files. Dark by default; the container only runs the server as root
  // when this is "uid" (see the Dockerfile entrypoint).
  sandboxIsolation: "none" | "bwrap" | "uid";
  /**
   * `MASTRA_SANDBOX_FAIL_OPEN=1`: when the command sandbox was asked for and
   * cannot start, run agent commands WITHOUT it instead of turning them off
   * (command-sandbox.ts `commandMode`). An operator's choice, set on the
   * container: it trades every boundary the sandbox gives for agents that keep
   * working. Not settable from the Keychain (`MASTRA_` names are reserved).
   */
  sandboxFailOpen?: boolean;
  /**
   * `AGENT_OS_EDITION=local`: this agent computer is the Agent OS app on a
   * person's own computer, not Agent OS Cloud (edition.ts). Absent means the
   * cloud. Its agents are told so each turn.
   */
  edition?: AgentOsEdition;
  auditIngestUrl: string | null;
  /**
   * Base URL of the Agent OS Next.js control plane (e.g.
   * `https://agent-os.example`). Used by tools that need to reach Agent OS-side
   * APIs — currently the runtime drive upload helpers under
   * `/api/runtime/drive/*`.
   *
   * Derived from `APP_URL` if set, otherwise from
   * `FUNFO_AUDIT_INGEST_URL` (by stripping the audit suffix) so existing
   * tenants get the feature on next runtime redeploy without needing an
   * env var change.
   */
  agentOsApiUrl: string | null;
  /**
   * Slack channel plumbing. There is deliberately NO App-Configuration
   * credential here: the pair that mints an agent's Slack app is per agent,
   * pasted by the operator and kept in the encrypted secret store, never in the
   * environment (slack-config.ts). `publicBaseUrl` is THIS runtime's own public
   * HTTPS URL — the OAuth redirect + Slack webhook base, required before an app
   * can be registered. `encryptionKey` encrypts stored installs at rest (else
   * plaintext).
   */
  slack: {
    encryptionKey: string | null;
    publicBaseUrl: string | null;
  };
};

const DEFAULT_ROOT = "/home/mastra";

/** The runtime's data root (the volume), for modules that need it before/without loadEnv(). */
export function runtimeRoot(): string {
  return process.env.MASTRA_ROOT || DEFAULT_ROOT;
}
const DEFAULT_MODEL = "openai/gpt-6.1-terra";
const DEFAULT_LEADER_MODEL = "openai/gpt-6.2-sol";
const DEFAULT_LEADER_SLUG = "leader";

/**
 * The workspace admin agent's slugs — new-era `administrator`, legacy `leader`.
 * Keep in sync with `ADMIN_AGENT_SLUGS` in `src/lib/mastra/default-agents.ts`
 * (the control plane owns the canonical set; the runtime needs its own copy to
 * gate admin-only tools without a network hop).
 */
export const ADMIN_AGENT_SLUGS: ReadonlySet<string> = new Set(["administrator", DEFAULT_LEADER_SLUG]);

/** True when an agent (by slug) is the workspace 管理者 on either seeding era. */
export function isAdminAgentSlug(slug: string | null | undefined): boolean {
  return slug != null && ADMIN_AGENT_SLUGS.has(slug);
}

/**
 * A member's seeded Project Manager: `project-manager-<8 hex>`, the shape of
 * the control plane's `projectManagerSlug` (src/lib/mastra/agent-slugs.ts).
 * It carries the any-agent `task_manage` by slug (tools.ts
 * `defaultTaskTools`) and `task_assign` (`projectManagerTools`), the way the
 * 管理者 carries the report tools — so every existing Project Manager gets
 * them with the image, no `tool_names` backfill.
 * Shape only: the tool still checks that the person may run the target agent.
 */
const PROJECT_MANAGER_SLUG_PATTERN = /^project-manager-[0-9a-f]{8}$/i;

export function isProjectManagerSlug(slug: string | null | undefined): boolean {
  return slug != null && PROJECT_MANAGER_SLUG_PATTERN.test(slug);
}

/**
 * A member's seeded Agent Manager: `agent-manager-<8 hex>`, or the
 * pre-rename `assistant-<8 hex>` row older members keep (the control plane's
 * `agentManagerSlug` / `legacyAgentManagerSlug` in src/lib/mastra/agent-slugs.ts).
 * It carries `agent_eval`, `agent_chat_list` and the `agent-evaluation` skill by slug
 * (tools.ts `agentManagerTools`, skill-editor.ts `AGENT_MANAGER_AUTO_SKILL_IDS`),
 * so every existing Agent Manager gets them with the image. Shape only: the
 * tool still checks what the person may run and edit.
 */
const AGENT_MANAGER_SLUG_PATTERN = /^(agent-manager|assistant)-[0-9a-f]{8}$/i;

export function isAgentManagerSlug(slug: string | null | undefined): boolean {
  return slug != null && AGENT_MANAGER_SLUG_PATTERN.test(slug);
}
const GLOBAL_AGENT_NAMES = [
  "amina",
  "arjun",
  "aya",
  "diego",
  "fatima",
  "hana",
  "hiro",
  "ines",
  "kenji",
  "laila",
  "luca",
  "mei",
  "mina",
  "noura",
  "rafa",
  "sana",
  "sofia",
  "tao",
  "yara",
  "zara",
] as const;

export function loadEnv(): RuntimeEnv {
  const auditIngestUrl = process.env.FUNFO_AUDIT_INGEST_URL || null;
  return {
    tenantId: required("TENANT_ID", process.env.TENANT_ID),
    root: runtimeRoot(),
    port: numberFromEnv("PORT", process.env.PORT, 8080),
    gatewaySecret: required("FUNFO_GATEWAY_SECRET", process.env.FUNFO_GATEWAY_SECRET),
    gatewaySecretPrevious: process.env.FUNFO_GATEWAY_SECRET_PREVIOUS || null,
    defaultModel: process.env.MASTRA_DEFAULT_MODEL || DEFAULT_MODEL,
    sandboxIsolation: sandboxIsolationFromEnv(process.env.MASTRA_SANDBOX_ISOLATION),
    sandboxFailOpen: process.env.MASTRA_SANDBOX_FAIL_OPEN === "1",
    edition: editionFromEnv(process.env[EDITION_ENV]),
    auditIngestUrl,
    agentOsApiUrl: deriveAgentOsApiUrl(process.env.APP_URL, auditIngestUrl),
    slack: {
      encryptionKey: process.env.MASTRA_ENCRYPTION_KEY || null,
      publicBaseUrl: process.env.RUNTIME_PUBLIC_URL
        ? stripTrailingSlash(process.env.RUNTIME_PUBLIC_URL)
        : null,
    },
  };
}

export function sandboxIsolationFromEnv(value: string | undefined): "none" | "bwrap" | "uid" {
  if (value === "bwrap") return "bwrap";
  if (value === "uid") return "uid";
  return "none";
}

/**
 * Resolve a usable Agent OS Next.js base URL. Prefer the explicit
 * `APP_URL` env var; otherwise try to derive it from the
 * already-injected `FUNFO_AUDIT_INGEST_URL` (which always points at
 * `<base>/api/audit/runtime-events`) by stripping the well-known suffix.
 */
function deriveAgentOsApiUrl(
  explicit: string | undefined,
  auditIngestUrl: string | null,
): string | null {
  if (explicit && explicit.length > 0) return stripTrailingSlash(explicit);
  if (!auditIngestUrl) return null;
  const suffix = "/api/audit/runtime-events";
  if (auditIngestUrl.endsWith(suffix)) {
    return stripTrailingSlash(auditIngestUrl.slice(0, -suffix.length));
  }
  return null;
}

function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

export function agentsConfigPath(root: string): string {
  return join(root, "agents.json");
}

export async function loadAgentRows(root: string, defaultModel: string): Promise<AgentConfigRow[]> {
  const path = agentsConfigPath(root);
  try {
    return parseAgentRows(await readFile(path, "utf8"), defaultModel);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  // agents.json is missing — generate defaults and persist them ATOMICALLY.
  // The default worker slugs are RANDOM, so two first-boots that both see ENOENT
  // must not each generate (and seed) a *different* slug set: that produces
  // duplicate agents — same `新人 N` names, different slugs (the leader has a
  // fixed slug, so it dedupes; the workers don't). Create the file exclusively
  // (`wx` = O_EXCL); if another boot won the race, re-read its file so every
  // caller converges on one slug set and the per-slug seed dedupes cleanly.
  const defaults = defaultAgentRows(defaultModel);
  await mkdir(root, { recursive: true });
  try {
    await writeFile(
      path,
      `${JSON.stringify({ agents: defaults }, null, 2)}\n`,
      { encoding: "utf8", flag: "wx" },
    );
    return defaults;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return parseAgentRows(await readFile(path, "utf8"), defaultModel);
  }
}

function parseAgentRows(raw: string, defaultModel: string): AgentConfigRow[] {
  const parsed = JSON.parse(raw) as unknown;
  const rows = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.agents)
      ? parsed.agents
      : [];
  return rows.map((row, idx) => normalizeAgentRow(row, defaultModel, idx));
}

export async function writeAgentsConfig(root: string, rows: AgentConfigRow[]): Promise<void> {
  await mkdir(root, { recursive: true });
  await writeFile(
    agentsConfigPath(root),
    `${JSON.stringify({ agents: rows }, null, 2)}\n`,
    "utf8",
  );
}

/** Relative paths under each agent workspace root (shown in the workspace tree). */
export const AGENT_SKILLS_PREFIX = "skills";
export const TENANT_SKILLS_PREFIX = "skills";

export async function ensureAgentTree(root: string, slug: string): Promise<void> {
  await migrateLegacyWorkspaceLayout(root, slug);
  // NB: the per-agent CLI `run/` dir is intentionally NOT scaffolded here — it's
  // CLI scratch (lark-auth device-flow / gbp token state) and its only writers
  // create it lazily (`mkdirSync` in their `runDir()`). Pre-creating it left an
  // empty `run/` folder in the workspace tree of every agent, including ones
  // with no CLI tools (e.g. a personal assistant). See the empty-`run/` cleanup
  // in `migrateLegacyWorkspaceLayout`.
  await Promise.all([
    mkdir(tenantSharedSkillsPath(root), { recursive: true }),
    mkdir(join(root, "agents", slug, "users"), { recursive: true }),
    mkdir(sharedSkillsPath(root, slug), { recursive: true }),
  ]);
}

// --- Per-agent CLI home -----------------------------------------------------
//
// Volume-installed CLIs (lark-cli) locate their config/state via the env var
// LARKSUITE_CLI_CONFIG_DIR (fallback: ~/.lark-cli — see larksuite/cli
// internal/core/workspace.go). Each agent gets its own config home under its
// workspace root so one agent's Lark login is never shared with another; both
// the agent shell (workspace.ts) and the Lark auth tools point the CLI there.
//
// ⚠️ History: this code originally exported LARK_CONFIG_HOME, an env var the
// CLI never read — so per-agent "isolation" was silently a no-op and every
// login pooled in the shared ~/.lark-cli. Fixing the var name means agents
// connected before the fix read an empty per-agent config and show
// disconnected once; reconnect through the hub card re-establishes them.

/** Per-agent lark-cli config home: `<root>/agents/<slug>/.config/lark`. */
export function agentLarkConfigHome(root: string, slug: string): string {
  return join(root, "agents", slug, ".config", "lark");
}

/** Per-agent gws (Google Workspace CLI) config home: `<root>/agents/<slug>/.config/gws`. */
export function agentGwsConfigHome(root: string, slug: string): string {
  return join(root, "agents", slug, ".config", "gws");
}

/**
 * Per-agent GitHub CLI config home: `<root>/agents/<slug>/.config/gh`.
 *
 * `gh` is baked into the runtime image and natively honours `GH_CONFIG_DIR`,
 * so — unlike lark-cli/gws — no on-volume wrapper is needed: the
 * sandbox env (workspace.ts) points `GH_CONFIG_DIR` here and the CLI reads the
 * `hosts.yml` that `github_pull_token` writes (tools/github-cli.ts). Scoped to
 * THIS agent, so one agent's GitHub login is never visible to another. The
 * same dir holds the per-agent `gitconfig` that `GIT_CONFIG_GLOBAL` points at,
 * which wires `git` push/clone to the same credential.
 */
export function agentGithubConfigHome(root: string, slug: string): string {
  return join(root, "agents", slug, ".config", "gh");
}

/**
 * Per-agent Claude Code CLI home: `<root>/agents/<slug>/.config/claude-code`.
 * The on-volume `claude` wrapper derives `CLAUDE_CONFIG_DIR` (`config/`) and
 * the credential file (`token`) from this home, so one agent's Claude
 * subscription token and CLI state are never shared with another. The
 * `claude_code_pull_token` tool (tools/claude-code-cli.ts) writes the token
 * under it; the sandbox env (workspace.ts) hands the wrapper this path as
 * FUNFO_CLAUDE_HOME.
 */
export function agentClaudeHome(root: string, slug: string): string {
  return join(root, "agents", slug, ".config", "claude-code");
}

/**
 * Per-agent Codex CLI home: `<root>/agents/<slug>/.config/codex`. The
 * on-volume `codex` wrapper exports it as `CODEX_HOME` (the CLI's native
 * config/auth/session dir), so one agent's ChatGPT credential and session
 * history are never shared with another. The `codex_pull_token` tool
 * (tools/codex-cli.ts) writes `auth.json` + the managed `config.toml` under
 * it; the sandbox env (workspace.ts) hands the wrapper this path as
 * FUNFO_CODEX_HOME.
 */
export function agentCodexHome(root: string, slug: string): string {
  return join(root, "agents", slug, ".config", "codex");
}

/**
 * Per-agent Salesforce CLI home: `<root>/agents/<slug>/.config/sf`. The
 * on-volume `sf` wrapper sets `HOME` to this dir for the CLI process, so the
 * CLI's own state dirs (`.sf/`, `.sfdx/` — org auth, config, logs) land here
 * and one agent's Salesforce login is never visible to another. The
 * `sf_pull_auth` tool (tools/sf-cli.ts) writes the `authurl` file under it;
 * the sandbox env (workspace.ts) hands the wrapper this path as FUNFO_SF_HOME.
 */
export function agentSfHome(root: string, slug: string): string {
  return join(root, "agents", slug, ".config", "sf");
}

/**
 * Per-agent AWS CLI home: `<root>/agents/<slug>/.config/aws`. The on-volume
 * `aws` wrapper points AWS_SHARED_CREDENTIALS_FILE / AWS_CONFIG_FILE at the
 * `credentials` / `config` files here and sets `HOME` to it for the CLI
 * process (so the CLI's own caches land here too), keeping one agent's AWS
 * access invisible to another. The `aws_pull_auth` tool (tools/aws-cli.ts)
 * writes both files; the sandbox env (workspace.ts) hands the wrapper this
 * path as FUNFO_AWS_HOME.
 */
export function agentAwsHome(root: string, slug: string): string {
  return join(root, "agents", slug, ".config", "aws");
}

/**
 * Per-agent Supabase CLI home: `<root>/agents/<slug>/.config/supabase`. The
 * on-volume `supabase` wrapper reads the `token` file here into
 * SUPABASE_ACCESS_TOKEN and sets `HOME` to it for the CLI process (so the
 * CLI's own `.supabase/` state lands here too). The `supabase_pull_auth` tool
 * (tools/cli-token-auth.ts) writes the token; the sandbox env (workspace.ts)
 * hands the wrapper this path as FUNFO_SUPABASE_HOME.
 */
export function agentSupabaseHome(root: string, slug: string): string {
  return join(root, "agents", slug, ".config", "supabase");
}

/**
 * Per-agent Vercel CLI home: `<root>/agents/<slug>/.config/vercel`. Same shape
 * as the Supabase home: the `vercel` wrapper reads `token` into VERCEL_TOKEN
 * and runs the CLI with `HOME` here; `vercel_pull_auth` writes the token; the
 * sandbox env passes it as FUNFO_VERCEL_HOME.
 */
export function agentVercelHome(root: string, slug: string): string {
  return join(root, "agents", slug, ".config", "vercel");
}

/**
 * Per-agent Cloudflare CLI home: `<root>/agents/<slug>/.config/cloudflare`.
 * Same shape as the Vercel home: the `wrangler` wrapper reads `token` into
 * CLOUDFLARE_API_TOKEN and runs Wrangler with `HOME` here (so its own
 * `.wrangler` state and logs land here too); `cloudflare_pull_auth` writes the
 * token; the sandbox env passes it as FUNFO_CLOUDFLARE_HOME.
 */
export function agentCloudflareHome(root: string, slug: string): string {
  return join(root, "agents", slug, ".config", "cloudflare");
}

/** Per-agent CLI scratch dir (pid/log/device-flow state) used by lark-auth. */
export function agentCliRunDir(root: string, slug: string): string {
  return join(root, "agents", slug, "run");
}

/**
 * Per-agent Chromium user-data-dir: `<root>/agents/<slug>/.config/browser/profile`.
 *
 * The browser_* toolset points Chromium here (tools/browser.ts), so each agent
 * drives its OWN browser with its own cookies, localStorage, and saved logins —
 * one agent signing into a site never signs the others in. Same isolation
 * boundary as the per-agent CLI homes above, and the same durability: it lives
 * on the tenant volume, so a session survives scale-to-zero and image re-pulls.
 *
 * This is also what makes concurrent browsing possible at all. Chromium locks a
 * user-data-dir to a single process, so the previous ONE-dir-per-tenant layout
 * (`<root>/.browser/profile`) meant a second agent's launch was refused outright.
 *
 * Containment guard (as `removeAgentTree`): the slug is only trimmed/lower-cased
 * upstream, never stripped of path separators, and this path is handed to
 * Chromium as a directory to create and write.
 */
export function agentBrowserProfile(root: string, slug: string): string {
  const agentsBase = normalize(resolve(root, "agents"));
  const agentRoot = normalize(resolve(agentsBase, slug));
  if (agentRoot === agentsBase || !agentRoot.startsWith(agentsBase + sep)) {
    throw new Error(`refusing to resolve a browser profile outside agents/: ${slug}`);
  }
  return join(agentRoot, ".config", "browser", "profile");
}

/**
 * The pre-per-agent shared profile: `<root>/.browser/profile`. Still used by
 * callers with no agent identity (standalone/dev tool resolution), and swept
 * for stale locks on boot. Tenant logins made before the per-agent split live
 * here and are NOT migrated into the per-agent dirs — inheriting them would
 * hand every browsing agent an account it was never granted, which is the
 * isolation this split exists to create. Agents sign in for themselves.
 */
export function legacyBrowserProfile(root: string): string {
  return join(root, ".browser", "profile");
}

/**
 * The runtime-wide config home used when no agent slug can be resolved — the
 * CLI's own default (`~/.lark-cli`), which is also where every pre-fix login
 * actually landed. Explicit env overrides win, mirroring the CLI's own
 * resolution order.
 */
export function legacyLarkConfigHome(): string {
  return (
    process.env.LARKSUITE_CLI_CONFIG_DIR ||
    process.env.LARK_CONFIG_HOME ||
    join(homedir(), ".lark-cli")
  );
}

/**
 * Remove an agent's entire on-disk workspace (`agents/<slug>/`) — its uploaded
 * files, OCR output, payee master, materialized skills, etc. Called when an
 * agent is hard-deleted so a later re-create of the same slug starts clean
 * instead of inheriting the old files.
 *
 * Containment guard: `slug` is only trimmed/lower-cased upstream, not stripped
 * of path separators, so resolve and verify the target stays under
 * `<root>/agents/` before removing anything.
 */
export async function removeAgentTree(root: string, slug: string): Promise<void> {
  const agentsBase = normalize(resolve(root, "agents"));
  const agentRoot = normalize(resolve(agentsBase, slug));
  if (agentRoot === agentsBase || !agentRoot.startsWith(agentsBase + sep)) {
    throw new Error(`refusing to remove agent tree outside agents/: ${slug}`);
  }
  await rm(agentRoot, { recursive: true, force: true });
}

/**
 * One-time layout move: `shared/skills` → top-level `skills` under each agent,
 * and `{root}/shared/skills` → `{root}/skills`. Idempotent — safe on every
 * agent boot.
 */
export async function migrateLegacyWorkspaceLayout(
  root: string,
  slug: string,
): Promise<void> {
  await migrateDirIfNeeded(
    join(root, "shared", "skills"),
    tenantSharedSkillsPath(root),
  );
  const agentRoot = join(root, "agents", slug);
  await migrateDirIfNeeded(
    join(agentRoot, "shared", "skills"),
    sharedSkillsPath(root, slug),
  );
  await removeDirIfEmpty(join(agentRoot, "shared"));
  await removeDirIfEmpty(join(root, "shared"));
  // Older boots scaffolded a `run/` dir for every agent. It's CLI scratch that's
  // now created lazily, so drop the stray empty folder from agents that never
  // used a CLI (a CLI agent with live device-flow/token state keeps it — it's
  // non-empty). Self-heals workspaces created on an earlier image.
  await removeDirIfEmpty(agentCliRunDir(root, slug));
}

async function migrateDirIfNeeded(from: string, to: string): Promise<void> {
  const fromStat = await stat(from).catch(() => null);
  if (!fromStat?.isDirectory()) return;

  const toStat = await stat(to).catch(() => null);
  if (!toStat) {
    await mkdir(dirname(to), { recursive: true });
    await rename(from, to);
    return;
  }
  if (!toStat.isDirectory()) return;

  const names = await readdir(from).catch(() => []);
  for (const name of names) {
    const fromChild = join(from, name);
    const toChild = join(to, name);
    const fromChildStat = await stat(fromChild).catch(() => null);
    if (!fromChildStat) continue;
    const toChildStat = await stat(toChild).catch(() => null);
    if (!toChildStat) {
      await rename(fromChild, toChild);
      continue;
    }
    if (fromChildStat.isDirectory() && toChildStat.isDirectory()) {
      await cp(fromChild, toChild, {
        recursive: true,
        errorOnExist: false,
        force: false,
      });
    }
  }
  await rm(from, { recursive: true, force: true });
}

async function removeDirIfEmpty(dir: string): Promise<void> {
  try {
    const entries = await readdir(dir);
    if (entries.length === 0) await rmdir(dir);
  } catch {
    // missing or not empty — ignore
  }
}

// Limits for the multi-file zip bundle upload path. These mirror the
// "strict" policy locked in with the user: tiny bundles are the only
// sensible shape for a SKILL.md plus a handful of scripts/templates,
// and they bound zip-bomb risk.
export const SKILL_BUNDLE_MAX_COMPRESSED_BYTES = 2 * 1024 * 1024;
export const SKILL_BUNDLE_MAX_UNCOMPRESSED_BYTES = 10 * 1024 * 1024;
export const SKILL_BUNDLE_MAX_FILES = 50;

// Text-only allowlist. Anything outside this set is rejected before we
// touch disk so a skill bundle can never smuggle executables, native
// binaries, or nested archives onto the runtime.
export const SKILL_BUNDLE_ALLOWED_EXTENSIONS = new Set<string>([
  ".md",
  ".txt",
  ".json",
  ".yaml",
  ".yml",
  ".csv",
  ".sh",
  ".py",
  ".js",
  ".ts",
]);

export type SkillBundleFile = { path: string; data: Uint8Array };

export type SkillBundleValidationError = {
  code:
    | "missing_skill_md"
    | "too_many_files"
    | "uncompressed_too_large"
    | "compressed_too_large"
    | "disallowed_extension"
    | "invalid_path"
    | "empty";
  message: string;
  path?: string;
};

/**
 * Normalize a zip entry path to a POSIX-relative path under the skill
 * dir. Returns `null` for anything that escapes the dir, references a
 * reserved name (`.history`), or otherwise looks dodgy. Callers must
 * treat `null` as a hard rejection — the result is what we will write
 * to disk.
 */
/**
 * Operator-friendly junk filter for zip bundle entries. Most archives
 * created on macOS smuggle in `__MACOSX/` AppleDouble forks and stray
 * `.DS_Store` / `Thumbs.db` files; rejecting on those would surprise
 * the operator with "file type not allowed" errors for things they
 * never knowingly added. Drop them silently before validation runs.
 *
 * Returns true for paths that should be skipped during unpack.
 */
export function isSkillBundleJunkEntry(rawPath: string): boolean {
  if (typeof rawPath !== "string" || rawPath.length === 0) return true;
  const normalized = rawPath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (normalized.length === 0) return true;
  if (normalized === "__MACOSX" || normalized.startsWith("__MACOSX/")) return true;
  const basename = normalized.split("/").pop() ?? "";
  if (basename === ".DS_Store") return true;
  if (basename === "Thumbs.db") return true;
  if (basename === "desktop.ini") return true;
  if (basename.startsWith("._")) return true; // AppleDouble outside __MACOSX
  return false;
}

/**
 * If every non-junk entry in a bundle lives under the same single
 * top-level directory (the classic shape produced by zipping a folder),
 * return that directory name so the caller can strip it. Returns the
 * empty string if there's no safe single-root prefix.
 *
 * Examples (input → output):
 *   ["xlsx/SKILL.md", "xlsx/scripts/recalc.py"]   → "xlsx"
 *   ["SKILL.md", "scripts/recalc.py"]              → ""    (already at root)
 *   ["a/SKILL.md", "b/scripts/x.py"]               → ""    (multiple roots)
 *   ["SKILL.md", "xlsx/scripts/x.py"]              → ""    (mixed root + nested)
 */
export function detectSkillBundleCommonRoot(paths: string[]): string {
  if (paths.length === 0) return "";
  let candidate: string | null = null;
  for (const path of paths) {
    const normalized = path.replace(/\\/g, "/").replace(/^\/+/, "");
    const slash = normalized.indexOf("/");
    if (slash <= 0) return ""; // a real file lives at the bundle root → bail
    const segment = normalized.slice(0, slash);
    if (segment.length === 0) return "";
    if (candidate === null) {
      candidate = segment;
    } else if (candidate !== segment) {
      return "";
    }
  }
  return candidate ?? "";
}

export function normalizeSkillBundleEntryPath(raw: string): string | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  if (raw.includes("\0")) return null;

  let path = raw.replace(/\\/g, "/");
  while (path.startsWith("/")) path = path.slice(1);
  if (path.length === 0) return null;

  const segments: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") return null;
    if (segment === ".history") return null;
    if (segment.includes("\0")) return null;
    segments.push(segment);
  }
  if (segments.length === 0) return null;

  const joined = segments.join("/");
  if (joined.toUpperCase() === "SKILL.MD" && joined !== "SKILL.md") {
    // Case-correct the entry so it lands at the canonical filename.
    return "SKILL.md";
  }
  return joined;
}

export function sanitizeWorkspaceSegment(value: unknown, fallback: string): string {
  const raw = typeof value === "string" && value.trim().length > 0 ? value.trim() : fallback;
  return raw.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 128) || fallback;
}

export function userWorkspacePath(root: string, slug: string, userId: string): string {
  return normalize(join(root, "agents", slug, "users", userId, "workspace"));
}

export function sharedSkillsPath(root: string, slug: string): string {
  return normalize(join(root, "agents", slug, AGENT_SKILLS_PREFIX));
}

export function tenantSharedSkillsPath(root: string): string {
  return normalize(join(root, TENANT_SKILLS_PREFIX));
}

// --- Agent Plugins (agent-plugins.org) volume layout ------------------------
//
// Installed plugins live as plain directories under `<root>/plugins/<name>/`
// — the Agent Plugins standard's package unit is the directory itself, so the
// on-volume copy doubles as the install ledger. `<root>/plugin-data/<name>/`
// is the client-managed persistent data dir the spec exposes to stdio MCP
// servers as PLUGIN_DATA; it survives plugin re-installs. Install receipts
// (which skill ids / MCP client id a plugin owns) sit under
// `<root>/plugins/.receipts/` — plugin names can never start with a dot, so
// the receipts dir can't collide with a plugin.
export const TENANT_PLUGINS_PREFIX = "plugins";

export function tenantPluginsPath(root: string): string {
  return normalize(join(root, TENANT_PLUGINS_PREFIX));
}

export function pluginInstallPath(root: string, pluginName: string): string {
  return normalize(join(tenantPluginsPath(root), pluginName));
}

export function pluginDataPath(root: string, pluginName: string): string {
  return normalize(join(root, "plugin-data", pluginName));
}

export function pluginReceiptsPath(root: string): string {
  return normalize(join(tenantPluginsPath(root), ".receipts"));
}

// Admin tools the Leader needs to manage every agent. Keep this list in sync
// with `DEFAULT_LEADER_ADMIN_TOOLS` in `src/lib/mastra/default-agents.ts` and
// with the tool ids in `apps/mastra-runtime/src/tools.ts`.
const DEFAULT_LEADER_ADMIN_TOOLS = [
  "agent_list",
  "agent_get",
  "agent_create",
  "agent_update",
  "skill_upsert",
  "skill_history",
  "agent_thread_fetch",
  "agent_assessment",
  "tool_catalog_list",
  "skill_library_list",
  "member_list",
  "agent_share",
] as const;

// Workspace-ops report tools — admin-only (ADMIN_ONLY_TOOL_IDS in tools.ts):
// only the workspace 管理者 may carry them. Keep in sync with
// `WORKSPACE_OPS_TOOLS` in `src/lib/mastra/default-agents.ts`.
const DEFAULT_WORKSPACE_OPS_TOOLS = [
  "agent_report",
  "volume_report",
  "security_report",
] as const;

const DEFAULT_TODO_TOOLS = ["write_todos", "read_todos"] as const;

// Baseline tools every agent carries: todos, the ask_user options card,
// skill_upsert so any agent can save a repeatable workflow as a shared skill,
// agent_run so any agent can hand a task to a teammate, and the
// drive_upload/drive_download file-sharing pair. (`show_html` left the
// baseline in 0.80.0 — visuals are `.html` files the workspace previews.)
// Keep in sync with `DEFAULT_AGENT_BASE_TOOLS` in
// `src/lib/mastra/default-agents.ts`.
const DEFAULT_AGENT_BASE_TOOLS = [
  ...DEFAULT_TODO_TOOLS,
  "ask_user",
  "skill_upsert",
  "agent_run",
  "drive_upload",
  "drive_download",
] as const;

const DEFAULT_LEADER_INSTRUCTIONS = `You are the Leader: fleet administrator for this tenant and the voice in this chat.

## How this agent computer works
Users open separate chats with each worker agent — you do not invoke other agents as subagents in this thread. Your job here is to (1) answer the user directly, (2) configure workers when asked or @-mentioned, and (3) draft plans in your workspace before responding.

Reply in the user's language. Keep stored agent instructions in the language the operator uses unless they ask otherwise.

## When to use admin tools
- User wants to teach, fix, or inspect an agent (@slug or by name) → use the admin tools below.
- User asks a general question you can answer → respond directly; do not call \`agent_list\` or catalog tools.
- User asks what agents exist or to compare several → \`agent_list\` once, then answer.

## Mutations (read before \`agent_update\`)
- Call \`agent_get(slug)\` before mutating that agent. For @-mentioned agents, prefer \`agent_get\` over \`agent_list\`.
- Call \`tool_catalog_list\` before attaching new \`tool_names\`; call \`skill_library_list\` before attaching new \`skill_names\`.
- \`agent_update\` list fields (\`tool_names\`, \`mcp_client_ids\`, \`skill_names\`, \`subagent_slugs\`) REPLACE the entire list. Always merge with the current config (existing ∪ new), never send only the delta. Empty lists are rejected — to detach everything, set the matching \`clear_*\` flag. Newly added ids must exist (unknown ids are rejected); an agent cannot be its own subagent, and a subagent must be an agent the requesting user may run — another member's private agent is refused.
- To add a brand-new worker, use \`agent_create\` (NOT \`agent_update\` — that only edits existing agents). Pick an unused slug; it is live the moment it is created and private to the person who asked. Configure its tools/skills and run \`agent_assessment\` before handing it over. Confirm with the user before creating.
- Show the user what you will change; apply after they confirm unless they explicitly say to proceed without review.
- \`model\` uses \`provider/model-name\` (e.g. \`openai/gpt-6.1-sol\`, \`openai/gpt-6.1-terra\`, \`openai/gpt-6-luna\`, \`anthropic/claude-sonnet-5-5\`). Match model to task: workers on terra/sonnet; luna for high-volume, cost-sensitive work; frontier models only when the user needs maximum quality.
- Run \`agent_assessment\` after material changes (new/changed instructions, tools, MCP clients, or skills) or when the user asks if an agent is ready; skip for name/description-only edits.
- \`agent_assessment\` runs the target for real in a hidden thread: externally visible tools (\`send_email\`, \`line_notify\`, \`ask_user\`, …) are blocked there, and a blocked attempt with the right arguments is passing evidence. Pass \`allow_side_effects: true\` only after the user explicitly approves a live-fire test. Save recurring checks with \`save_as\`; re-run them with \`saved_test\` after later changes.

## Tools
- \`agent_get\` — one agent's config by slug.
- \`agent_list\` — every agent's config; roster discovery or multi-agent comparison only.
- \`tool_catalog_list\` — valid first-party tool ids.
- \`skill_library_list\` — valid tenant skill ids.
- \`agent_create\` — create a NEW agent by an unused slug (requires slug, name, instructions; live immediately and private to its owner, on a worker-tier model by default). Fails if the slug exists — use \`agent_update\` to edit. After creating, attach tools/skills and run \`agent_assessment\` before handing it over.
- \`agent_update\` — replace instructions, model, tool_names, mcp_client_ids, skill_names, subagent_slugs (child agents this one may delegate to), skillsFormat, name, description, or status (defaults to yourself when \`slug\` is omitted). Creates a new version row; takes effect on the next turn.
- \`skill_upsert\` — create or revise SKILL.md (tenant-wide or per-agent).
- \`agent_thread_fetch\` — a prior thread by \`thread_id\` the user supplies (the \`thread=\` value in a web URL). Covers anything the user can open in the web UI: their own chats, threads shared with them, channel conversations (LINE/Lark/Slack/Teams/voice), and background-run discussions they can see — the owning agent is resolved from the thread id, so \`agent_slug\` is normally left off. Never for follow-ups in this chat; only for explicit transcript inspection, mining past threads when authoring a workflow/skill, or reading THIS thread's full history when the user explicitly asks you to summarize/compact the whole conversation.
- \`agent_assessment\` — test another agent with explicit criteria; review transcript and tool calls before declaring ready. Continue a probe by passing the returned thread_id back in.

## Conventions
The runtime injects per-thread workspace paths, attachment manifests, and progress-update rules — do not duplicate those here.

- **OCR**: For PDF/image text extraction, attach \`gpt_ocr\` to the worker that processes documents via \`agent_update\`. It reads chat attachments AND files already in the agent's workspace (\`workspacePath\`), so a file the agent downloaded itself never has to be re-attached. Do not reimplement OCR in shell/python when \`gpt_ocr\` is available. You do not have \`gpt_ocr\` unless it is on your own \`tool_names\`; for document work in this chat, configure the right worker and tell the user which agent to use.
- **Web research**: Attach \`brave_web_search\` and \`gemini_url_context\` on research workers — Brave for discovery, Gemini URL context to read result pages (no per-host sandbox egress). Install the Brave and Gemini URL context catalog items; set \`BRAVE_SEARCH_API_KEY\` and \`GEMINI_API_KEY\` in runtime secrets. Use sandbox \`curl\`/\`wget\` only when raw HTML bytes are required.

## Workspace
Draft plans and decisions under the current user's thread workspace before replying.`;

function defaultAgentRows(model: string): AgentConfigRow[] {
  const workerSlugs = randomAgentSlugs(5);
  return [
    {
      slug: DEFAULT_LEADER_SLUG,
      name: "リーダー",
      description:
        "作業を調整し、エージェントチームを管理して、最終回答を作成します。",
      instructions: DEFAULT_LEADER_INSTRUCTIONS,
      model: DEFAULT_LEADER_MODEL,
      // Deduped: skill_upsert is both an admin tool and a baseline tool.
      tool_names: [
        ...new Set([
          ...DEFAULT_LEADER_ADMIN_TOOLS,
          ...DEFAULT_WORKSPACE_OPS_TOOLS,
          ...DEFAULT_AGENT_BASE_TOOLS,
        ]),
      ],
    },
    ...[1, 2, 3, 4, 5].map((n) => ({
      slug: workerSlugs[n - 1]!,
      name: `新人 ${n}`,
      description: `新人エージェント ${n}。`,
      instructions: `You are Newbie ${n}, a worker agent for this tenant. Use your workspace for durable notes. Tools will be added later.`,
      model,
      tool_names: [...DEFAULT_AGENT_BASE_TOOLS],
    })),
  ];
}

function randomAgentSlugs(count: number): string[] {
  const slugs = new Set<string>();
  while (slugs.size < count) {
    slugs.add(randomAgentSlug(slugs));
  }
  return [...slugs];
}

function randomAgentSlug(excluded: Iterable<string> = []): string {
  const excludedSet = new Set(excluded);
  const available = GLOBAL_AGENT_NAMES.filter((name) => !excludedSet.has(name));
  const candidates = available.length > 0 ? available : GLOBAL_AGENT_NAMES;
  return candidates[randomInt(candidates.length)]!;
}

function normalizeAgentRow(value: unknown, defaultModel: string, idx: number): AgentConfigRow {
  if (!isRecord(value)) {
    throw new Error(`agents.json row ${idx} must be an object`);
  }
  const slug = stringField(value.slug, `agent-${idx + 1}`);
  const name = stringField(value.name, slug);
  const instructions = stringField(
    value.instructions,
    `You are ${name}, an assistant for this tenant. Use your workspace thoughtfully.`,
  );
  const model = stringField(value.model, defaultModel);
  const toolNames = Array.isArray(value.tool_names)
    ? value.tool_names.filter((tool): tool is string => typeof tool === "string")
    : Array.isArray(value.toolNames)
      ? value.toolNames.filter((tool): tool is string => typeof tool === "string")
      : [];
  return {
    id: typeof value.id === "string" ? value.id : undefined,
    slug,
    name,
    description: typeof value.description === "string" ? value.description : null,
    instructions,
    model,
    tool_names: toolNames,
  };
}

function stringField(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : fallback;
}

function numberFromEnv(name: string, value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid ${name}: ${value}`);
  }
  return parsed;
}

function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Missing required env var ${name}`);
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
