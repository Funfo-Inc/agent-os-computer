import "server-only";

import { loadRuntimeAgents } from "@/lib/api/runtime-agents";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/locales";
import { loadTenantRuntime, runtimeExec } from "@/lib/runtime/client";
import { runtimeProviderCan } from "@/lib/runtime/driver-registry";
import { installLarkCliPostInstall } from "./runtime-tools-lark";
import { installGwsPostInstall } from "./runtime-tools-gws";
import { installSfPostInstall, uninstallSfPostUninstall } from "./runtime-tools-sf";
import { installAwsPostInstall, uninstallAwsPostUninstall } from "./runtime-tools-aws";
import {
  installCloudflarePostInstall,
  installSupabasePostInstall,
  installVercelPostInstall,
  uninstallCloudflarePostUninstall,
  uninstallSupabasePostUninstall,
  uninstallVercelPostUninstall,
} from "./runtime-tools-bundled-skills";
import {
  CLAUDE_CODE_PRINT_RUN_CHECK,
  SUPABASE_SQL_HELPER,
  VERCEL_API_HELPER,
} from "./runtime-tools-cli-helpers";
import {
  CODEX_INSTALL_SCRIPT,
  GWS_CLI_INSTALL_SCRIPT,
  LARK_CLI_INSTALL_SCRIPT,
  scriptToolDetectScript,
} from "./runtime-tool-scripts";
import { installGbpPostInstall, uninstallGbpPostUninstall } from "./runtime-tools-gbp";
import { installBrowserPostInstall, uninstallBrowserPostUninstall } from "./runtime-tools-browser";
import {
  installClaudeCodePostInstall,
  uninstallClaudeCodePostUninstall,
} from "./runtime-tools-claude-code";
import { installCodexPostInstall } from "./runtime-tools-codex";
import { type CliVersionSource, parseCliVersion } from "./runtime-tool-versions";

/**
 * Catalog of optional runtime extensions that a workspace owner can install
 * from the Integrations page. These exist for opt-in tools that aren't baked
 * into the runtime image — chiefly third-party CLIs (e.g. lark-cli) that drop a
 * static binary onto the persistent volume.
 *
 * The spreadsheet stack (LibreOffice + pandas/openpyxl + CJK fonts) is NOT here:
 * it's baked into the base image (apps/mastra-runtime/Dockerfile) because an
 * apt install into the ephemeral container fs cannot survive an image re-pull
 * or a scale-to-zero wake. Only put a tool here when it can live on the volume.
 *
 * Adding a tool:
 *   1. Append an entry below with a stable `key`, user-facing copy, and an
 *      install strategy. Use `apt` for Debian packages and `script` for
 *      npm/curl-style installers. Add explicit network allow-list entries
 *      when the install pulls from outside the default package mirrors.
 *   2. Bump the dictionary with translations for any new copy strings.
 *   3. (Optional) Add a tool-specific post-install hook for runtime-side
 *      registration, such as importing skills or creating an agent.
 *
 * "comingSoon" tools render in the UI as disabled cards so users can see
 * the roadmap without being able to trigger an install that doesn't work.
 */
export type RuntimeToolKey =
  | "lark-cli"
  | "gws-cli"
  | "sf-cli"
  | "aws-cli"
  | "github-cli"
  | "supabase-cli"
  | "vercel-cli"
  | "cloudflare-cli"
  | "claude-code"
  | "codex"
  | "gbp"
  | "browser";

export type RuntimeToolInstallContext = {
  tenantId: string;
  runtimeLabel: string;
  tool: RuntimeToolDefinition;
  onStage: (stage: InstallStage) => void;
  /**
   * Install-time preference. Currently only the Lark post-install honors it:
   * when `false`, the CLI + skills are installed but no managed agent is
   * auto-created. The caller defaults it to `true`.
   */
  createAgent: boolean;
  /**
   * Install-time preference: may this install change the workspace's compute
   * plan? Only the Browser post-install reads it, and only to move the tenant
   * UP to the provider's browser plan (`runtimeSizeDefaults().browserPlan`).
   *
   * Defaults to **false** — resizing the runtime doubles the workspace's bill
   * and restarts the container, so it is the owner's decision, never a side
   * effect of installing. Browser works without it (Chromium is baked into the
   * image; the install only writes an activation marker) — a smaller box just
   * has less headroom to run it alongside agents.
   */
  upgradePlan: boolean;
  /**
   * Operator's preferred language for any agent the post-install seeds (e.g.
   * the managed Lark agent's name/description/system prompt). Defaults to
   * `DEFAULT_LOCALE`; irrelevant on the uninstall path.
   */
  locale: Locale;
  /**
   * The member who triggered the install. The managed agent a post-install
   * seeds is put on THIS member's team (owner = them, `run_visibility='private'`)
   * — "adding a specialist adds it to your team". A CLI tool's binary stays
   * workspace-level shared infra; only the agent on top is per-member. Undefined
   * on non-interactive paths (republish) and the uninstall path, where the
   * post-install falls back to the workspace owner.
   */
  ownerUserId?: string;
};

type RuntimeToolInstallStrategy =
  | {
      kind: "apt";
      packages: string[];
    }
  | {
      kind: "script";
      /** Shell command that exits 0 when the CLI/binary side is installed. */
      detectCommand: string;
      /** User-facing missing item label surfaced in the API payload. */
      detectLabel: string;
      /** Optional runtime-side artifact that must exist too (e.g. an agent). */
      verifyAgent?: { slug: string; label: string };
      installScript: string;
      successMarker: string;
      stageMarkers?: Array<{ marker: string; stage: InstallStage }>;
      failureMarkers?: Array<{ marker: string; message: string }>;
      postInstall?: (context: RuntimeToolInstallContext) => Promise<void>;
      /**
       * Shell script that removes the binary/artifacts this tool installed.
       * Presence of this field is what makes a script tool uninstallable.
       */
      uninstallScript?: string;
      /** Marker the uninstall script prints on success. */
      uninstallSuccessMarker?: string;
      uninstallFailureMarkers?: Array<{ marker: string; message: string }>;
      /**
       * Runtime-side cleanup that mirrors `postInstall` (e.g. archiving the
       * auto-created agent). Runs after the uninstall script succeeds.
       */
      postUninstall?: (context: RuntimeToolInstallContext) => Promise<void>;
    };

export type RuntimeToolDefinition = {
  key: RuntimeToolKey;
  /** Stable English label fed through `useT()` on the client. */
  label: string;
  /** One-line description shown under the label on the install card. */
  description: string;
  /** Approximate on-disk footprint, displayed to set expectations. */
  size: string;
  /** Approximate install time on a cold VM, displayed to set expectations. */
  duration: string;
  /** How the tool is detected and installed inside the agent computer. */
  install: RuntimeToolInstallStrategy;
  /**
   * Extra outbound domains the install needs temporarily allow-listed (in
   * addition to the default apt mirrors). Use sparingly — every extra entry
   * is a real network policy mutation during install.
   */
  extraAllowDomains?: string[];
  /**
   * Outbound domains the installed tool needs at *runtime* (e.g. the API hosts
   * an installed CLI talks to). Unlike {@link extraAllowDomains}, these are
   * runtime egress hosts an installed CLI talks to. Outbound egress is open on
   * this launch path, so these are documentation metadata only.
   */
  runtimeAllowDomains?: string[];
  /**
   * `"available"` tools render with a working Install button. `"comingSoon"`
   * tools render disabled with a "Coming soon" badge so the UI can advertise
   * the roadmap.
   */
  status: "available" | "comingSoon";
  /**
   * Whether this is a genuine CLI install — the install downloads a binary
   * onto the runtime that agents invoke from the shell (lark-cli). Only
   * these surface on the Settings → CLI tools page. In-process capabilities
   * (Browser: an npm library the server drives, install = activation marker)
   * and specialist-bundled activations (GBP: install = create the Reviews
   * Specialist) are excluded — the specialist gallery drives those.
   */
  cli: boolean;
  /**
   * How Settings → CLI reads the installed version (`command`, run on the
   * agent computer with the tools' bin dir first on PATH; the first `x.y.z`
   * it prints) and the newest published one (`latest`). CLI installs always
   * take the latest release, so an update is a reinstall.
   */
  version?: { command: string; latest: CliVersionSource };
};

export const RUNTIME_TOOL_CATALOG: RuntimeToolDefinition[] = [
  // The spreadsheet stack (LibreOffice + pandas/openpyxl + CJK fonts) used to be
  // an on-demand `apt` tool here; it's now baked into the base image
  // (apps/mastra-runtime/Dockerfile) so it survives image re-pulls and
  // scale-to-zero, and is no longer an optional install.
  // GitHub CLI (`gh`) used to be an on-demand `apt` tool here. Like the
  // spreadsheet stack, it's now BAKED INTO the base image
  // (apps/mastra-runtime/Dockerfile) so it survives image re-pulls /
  // scale-to-zero and doesn't depend on the passwordless-apt sudo rule (a
  // prompt-injection → root escalation path) that was removed. Agents invoke
  // `gh` directly; it's no longer a listed install. There are no `apt`-kind
  // tools left in this catalog — re-adding one would need either baking it in
  // or restoring elevated apt, which we deliberately dropped.
  {
    key: "lark-cli",
    label: "Lark CLI",
    description:
      "Official Lark/Feishu CLI (`lark-cli`) and its Agent Skills, built into every agent computer. Auth is completed later inside an agent. Updating installs the latest release on the agent computer, where it takes the place of the built-in copy.",
    size: "~60 MB",
    duration: "~60s",
    install: {
      kind: "script",
      detectCommand:
        'PATH="${MASTRA_ROOT:-/home/mastra}/bin:$PATH" command -v lark-cli',
      detectLabel: "lark-cli",
      // The auto-created Lark agent is optional (the install dialog lets the
      // user opt out), so it is NOT a detection requirement: "installed" means
      // the `lark-cli` binary is present. The agent is created/removed as a
      // post-install / post-uninstall side effect.
      installScript: LARK_CLI_INSTALL_SCRIPT,
      successMarker: "LARK_SKILLS_OK",
      stageMarkers: [{ marker: "LARK_CLI_OK", stage: "install" }],
      failureMarkers: [
        {
          marker: "NO_NPM",
          message: "npm is not available on this runtime image.",
        },
        {
          marker: "LARK_CLI_VERSION_FAILED",
          message:
            "Could not resolve the published Lark CLI version from the npm registry.",
        },
        {
          marker: "LARK_CLI_ARCH_UNSUPPORTED",
          message: "This runtime CPU architecture is not supported by Lark CLI.",
        },
        {
          marker: "LARK_CLI_DOWNLOAD_FAILED",
          message: "Failed to download the Lark CLI release binary from GitHub.",
        },
        {
          marker: "LARK_CLI_EXTRACT_FAILED",
          message: "Failed to extract the Lark CLI release binary.",
        },
        {
          marker: "LARK_CLI_BINARY_MISSING",
          message: "The Lark CLI release archive did not contain a `lark-cli` binary.",
        },
        {
          marker: "LARK_CLI_VERIFY_FAILED",
          message: "The downloaded Lark CLI binary failed to run.",
        },
        {
          marker: "LARK_SKILLS_FETCH_FAILED",
          message: "Failed to download the official Lark skills bundle.",
        },
        {
          marker: "LARK_SKILLS_EXTRACT_FAILED",
          message: "Failed to extract the official Lark skills bundle.",
        },
        {
          marker: "LARK_SKILLS_MISSING",
          message: "The official Lark skills bundle did not contain a skills directory.",
        },
      ],
      postInstall: installLarkCliPostInstall,
    },
    extraAllowDomains: [
      // `npm view` (version resolution) hits the npm registry.
      "registry.npmjs.org",
      "*.npmjs.org",
      // We fetch the release binary and the skills tarball directly from
      // GitHub. A `releases/download` URL 302-redirects to a
      // `*.githubusercontent.com` asset host (`objects.` on older releases,
      // `release-assets.` on newer ones); curl follows the redirect without
      // re-checking the host, so those asset hosts must be allow-listed too.
      "github.com",
      "codeload.github.com",
      "raw.githubusercontent.com",
      "objects.githubusercontent.com",
      "release-assets.githubusercontent.com",
      "*.githubusercontent.com",
    ],
    // Hosts the installed `lark-cli` (and thus the Lark agent) must reach at
    // runtime: the OAuth/registration endpoints used by `config init` /
    // `auth login`, the open-platform APIs, and the file/CDN hosts used for
    // Drive uploads. Persisted into the network policy so the agent can
    // actually use the CLI after install. Both Feishu (China) and Lark
    // (international) tenants are covered since the endpoint differs per region.
    runtimeAllowDomains: [
      // Feishu (China)
      "feishu.cn",
      "*.feishu.cn",
      "accounts.feishu.cn",
      "open.feishu.cn",
      "*.feishucdn.com",
      // Lark (international)
      "larksuite.com",
      "*.larksuite.com",
      "accounts.larksuite.com",
      "open.larksuite.com",
      "*.larksuitecdn.com",
      "*.larkoffice.com",
    ],
    version: {
      command: "lark-cli --version",
      latest: { kind: "npm", package: "@larksuite/cli" },
    },
    status: "available",
    cli: true,
  },
  {
    key: "gws-cli",
    label: "Google Workspace CLI",
    description:
      "Official Google Workspace CLI (`gws`) and its Agent Skills for Gmail, Calendar, Drive, Docs and Sheets, built into every agent computer. Google is connected later from an agent's page. Updating installs the latest release on the agent computer, where it takes the place of the built-in copy.",
    size: "~20 MB",
    duration: "~30s",
    install: {
      kind: "script",
      detectCommand:
        'PATH="${MASTRA_ROOT:-/home/mastra}/bin:$PATH" command -v gws',
      detectLabel: "gws",
      // The auto-created specialist is optional (the install dialog lets the
      // user opt out), so it is NOT a detection requirement: "installed" means
      // the `gws` wrapper is present.
      installScript: GWS_CLI_INSTALL_SCRIPT,
      successMarker: "GWS_SKILLS_OK",
      stageMarkers: [{ marker: "GWS_CLI_OK", stage: "install" }],
      failureMarkers: [
        {
          marker: "GWS_CLI_ARCH_UNSUPPORTED",
          message: "This runtime CPU architecture is not supported by the Google Workspace CLI.",
        },
        {
          marker: "GWS_CLI_DOWNLOAD_FAILED",
          message: "Failed to download the Google Workspace CLI release binary from GitHub.",
        },
        {
          marker: "GWS_CLI_EXTRACT_FAILED",
          message: "Failed to extract the Google Workspace CLI release binary.",
        },
        {
          marker: "GWS_CLI_BINARY_MISSING",
          message: "The Google Workspace CLI release archive did not contain a `gws` binary.",
        },
        {
          marker: "GWS_CLI_VERIFY_FAILED",
          message: "The downloaded Google Workspace CLI binary failed verification.",
        },
        {
          marker: "GWS_SKILLS_FETCH_FAILED",
          message: "Failed to download the official Google Workspace skills bundle.",
        },
        {
          marker: "GWS_SKILLS_EXTRACT_FAILED",
          message: "Failed to extract the official Google Workspace skills bundle.",
        },
        {
          marker: "GWS_SKILLS_MISSING",
          message: "The official bundle did not contain any `gws-*` skill directories.",
        },
      ],
      postInstall: installGwsPostInstall,
    },
    extraAllowDomains: [
      // Release binary + skills tarball come straight from GitHub. A
      // \`releases/latest/download\` URL 302-redirects to a
      // \`*.githubusercontent.com\` asset host; curl follows the redirect, so
      // those hosts must be allow-listed too.
      "github.com",
      "codeload.github.com",
      "raw.githubusercontent.com",
      "objects.githubusercontent.com",
      "release-assets.githubusercontent.com",
      "*.githubusercontent.com",
    ],
    // Hosts the installed `gws` CLI talks to at runtime: every Workspace API
    // lives on a *.googleapis.com host (gmail, calendar-json, docs, sheets,
    // slides, tasks, people, forms, drive/www).
    runtimeAllowDomains: ["www.googleapis.com", "*.googleapis.com", "accounts.google.com"],
    version: {
      command: "gws --version",
      latest: { kind: "npm", package: "@googleworkspace/cli" },
    },
    status: "available",
    cli: true,
  },
  {
    key: "sf-cli",
    label: "Salesforce CLI",
    description:
      "Official Salesforce CLI (`sf`) and a data-export skill for SOQL queries, bulk CSV exports, and org-wide data sweeps. The Salesforce org is connected later from an agent's page (an auth URL pasted into its Salesforce card).",
    size: "~700 MB",
    duration: "~3 min",
    install: {
      kind: "script",
      detectCommand:
        'PATH="${MASTRA_ROOT:-/home/mastra}/bin:$PATH" command -v sf',
      detectLabel: "sf",
      // The auto-created specialist is optional (the install dialog lets the
      // user opt out), so it is NOT a detection requirement: "installed" means
      // the `sf` wrapper is present.
      installScript: `set -uo pipefail
ROOT="\${MASTRA_ROOT:-/home/mastra}"
mkdir -p "$ROOT/bin"
export PATH="$ROOT/bin:$PATH"

if ! command -v npm >/dev/null 2>&1; then
  echo NO_NPM
  exit 0
fi

echo SF_CLI_INSTALL_START

# npm-install onto the volume (the image's global npm prefix is read-only, and
# only volume installs survive an image re-pull). @salesforce/cli is pure JS —
# no postinstall binary downloads — so the default npm mirror is the only
# network dependency.
mkdir -p "$ROOT/sf-cli"
if ! npm install --prefix "$ROOT/sf-cli" --no-audit --no-fund --loglevel=error @salesforce/cli@latest 2>&1; then
  echo SF_CLI_INSTALL_FAILED
  exit 0
fi
SF_BIN="$ROOT/sf-cli/node_modules/.bin/sf"
if [ ! -x "$SF_BIN" ]; then
  echo SF_CLI_BINARY_MISSING
  exit 0
fi
if ! "$SF_BIN" --version >/dev/null 2>&1; then
  echo SF_CLI_VERIFY_FAILED
  exit 0
fi

# The real CLI stays under sf-cli/node_modules; \`sf\` is a wrapper that scopes
# the CLI's state to the calling agent (HOME → FUNFO_SF_HOME, injected per
# agent by the sandbox env) and applies the credential the sf_pull_auth tool
# staged (lazy \`sf org login sfdx-url\`) before running the command.
cat > "$ROOT/bin/sf" <<'SF_WRAPPER'
#!/usr/bin/env bash
# Agent OS wrapper for the Salesforce CLI. Auth comes from the authurl file the
# sf_pull_auth tool writes into this agent's Salesforce home; the platform
# manages login — never run \`sf org login web\` here.
set -u
SELF_DIR="$(cd "$(dirname "$0")" && pwd)"
SF_BIN="$SELF_DIR/../sf-cli/node_modules/.bin/sf"
if [ ! -x "$SF_BIN" ]; then
  echo "sf: the Salesforce CLI is not installed on this agent computer." >&2
  exit 127
fi
export SF_AUTOUPDATE_DISABLE=true
export SF_DISABLE_TELEMETRY=true
export SF_CONTAINER_MODE=true
if [ -n "\${FUNFO_SF_HOME:-}" ]; then
  mkdir -p "$FUNFO_SF_HOME"
  chmod 700 "$FUNFO_SF_HOME" 2>/dev/null || true
  export HOME="$FUNFO_SF_HOME"
  AUTH_URL_FILE="$FUNFO_SF_HOME/authurl"
  APPLIED_MARK="$FUNFO_SF_HOME/.auth-applied"
  if [ -f "$AUTH_URL_FILE" ]; then
    if [ ! -f "$APPLIED_MARK" ] || [ "$AUTH_URL_FILE" -nt "$APPLIED_MARK" ]; then
      if "$SF_BIN" org login sfdx-url --sfdx-url-file "$AUTH_URL_FILE" --set-default --alias funfo-org >/dev/null 2>&1; then
        touch "$APPLIED_MARK"
      else
        echo "sf: could not sign in with the stored Salesforce credential — call the sf_pull_auth tool to refresh it, then retry." >&2
      fi
    fi
  elif [ ! -f "$APPLIED_MARK" ]; then
    echo "sf: no Salesforce credential found — call the sf_pull_auth tool first, then retry." >&2
  fi
fi
exec "$SF_BIN" "$@"
SF_WRAPPER
chmod +x "$ROOT/bin/sf"
echo SF_CLI_OK

# The data-export skill ships inline (Salesforce publishes no agent-skill
# bundle the way googleworkspace/cli does); the post-install publishes it into
# the tenant skill store.
mkdir -p "$ROOT/skills/salesforce-export"
cat > "$ROOT/skills/salesforce-export/SKILL.md" <<'SF_SKILL'
---
name: salesforce-export
description: "Export data from the connected Salesforce org with the \`sf\` CLI — SOQL queries, bulk CSV exports, record trees, and whole-org sweeps. Read this before your first \`sf\` command: it covers authentication, which export command fits which job, per-object orchestration, and the limits to expect."
metadata:
  version: "1.0.0"
  tags: "salesforce sf sfdx export data soql bulk csv"
---

# Exporting Salesforce data with the \`sf\` CLI

## Authentication (platform-managed)

- Call the \`sf_pull_auth\` tool once before your first \`sf\` command of a
  session, and again whenever a command fails with an authentication error;
  then retry. The next \`sf\` command signs in automatically (default org,
  alias \`funfo-org\`). The credential is the org connected to THIS agent (the
  "Salesforce" card on its page), falling back to the agent computer-wide
  SFDX_AUTH_URL secret (Settings → Keychain).
- Never run \`sf org login web\` or any other \`sf org login ...\` command —
  browser login cannot complete on the agent computer, and the platform
  manages the credential. If \`sf_pull_auth\` reports no credential, show the
  connect card with \`request_connection\` (lane \`salesforce\`): the user
  produces an auth URL with \`sf org login web --alias agent-os\` +
  \`sf org auth show-sfdx-auth-url --target-org agent-os\` on their own computer and pastes the
  force:// URL into the card — never into a chat message.
- \`sf org display --json\` confirms which org and user you are connected as.

## Choosing the export command

- **Quick lookups / small result sets** — \`sf data query --query "<SOQL>"
  --result-format csv --json\`: synchronous, best under a few thousand rows.
- **Large exports (thousands to millions of rows)** — \`sf data export bulk
  --query "<SOQL>" --output-file <object>.csv --result-format csv --wait 30
  --json\`: Bulk API 2.0. One object per query; no GROUP BY, LIMIT, OFFSET,
  TYPEOF, or aggregate functions in the SOQL.
- **Small related-record trees for re-import** — \`sf data export tree
  --query "<SOQL with subqueries>" --plan --output-dir <dir>\`: JSON meant for
  \`sf data import tree\`; the query returns at most 2,000 records, so never
  use it for full exports.

## Discovering what to export

- \`sf sobject list --sobject all --json\` lists every object;
  \`sf sobject list --sobject custom --json\` just the custom ones.
- \`sf sobject describe --sobject <Name> --json\` lists fields. Build the
  SELECT from the concrete field names it returns — \`FIELDS(ALL)\` is not
  supported in Bulk API queries.

## Whole-org export playbook

There is no single "export everything" command — orchestrate per object:

1. List objects and keep the queryable ones the user cares about (their
   custom objects plus the core standard ones: Account, Contact, Lead,
   Opportunity, Case, Task, Event, Campaign, ...). Confirm the object list
   with the user before a long run.
2. For each object: describe → build a SELECT of its concrete field names →
   \`sf data export bulk\` to \`<object>.csv\`.
3. Collect the CSVs into one dated folder, zip it, and report per-object row
   counts and any objects that failed or were skipped.

## Limits and gotchas

- Always pass \`--json\` when you parse output; check the \`status\` field
  (0 = success) instead of scraping text.
- Bulk queries run against the org's daily API allowance. Some editions
  (e.g. Professional without the API add-on) have no API access at all — if
  every command fails with an API-permission error, tell the user their
  Salesforce edition/permissions block API access; do not retry.
- File/attachment binaries (ContentVersion.VersionData, Attachment.Body) do
  not come through CSV exports — flag them as not included rather than
  exporting base64 columns.
- Reports (the Salesforce Reports feature) are not exportable through the
  \`sf data\` commands — offer the underlying object data instead.

## Safety

- Exporting is read-only and always safe. Anything that writes to the org —
  \`sf data import\`, \`sf data update\`, \`sf data delete\`, \`sf data
  upsert\`, \`sf project deploy\` — needs the user's explicit confirmation
  first, with a summary of exactly what will change.
SF_SKILL
echo SF_SKILLS_OK
`,
      successMarker: "SF_SKILLS_OK",
      stageMarkers: [{ marker: "SF_CLI_OK", stage: "install" }],
      failureMarkers: [
        {
          marker: "NO_NPM",
          message: "npm is not available on this runtime image.",
        },
        {
          marker: "SF_CLI_INSTALL_FAILED",
          message: "npm could not install @salesforce/cli onto the agent computer volume.",
        },
        {
          marker: "SF_CLI_BINARY_MISSING",
          message: "The @salesforce/cli install did not produce an `sf` binary.",
        },
        {
          marker: "SF_CLI_VERIFY_FAILED",
          message: "The installed Salesforce CLI failed to run.",
        },
      ],
      postInstall: installSfPostInstall,
      uninstallScript: `set -uo pipefail
ROOT="\${MASTRA_ROOT:-/home/mastra}"
rm -f "$ROOT/bin/sf"
rm -rf "$ROOT/sf-cli"
# Remove the bundled skill folders the install wrote. Only the \`salesforce-*\`
# ids the importer uses are touched, so unrelated skills survive.
if [ -d "$ROOT/skills" ]; then
  find "$ROOT/skills" -mindepth 1 -maxdepth 1 -type d -name 'salesforce-*' -exec rm -rf {} + 2>/dev/null || true
fi
echo SF_UNINSTALL_OK
`,
      uninstallSuccessMarker: "SF_UNINSTALL_OK",
      postUninstall: uninstallSfPostUninstall,
    },
    // Hosts the installed `sf` CLI talks to at runtime: login + token refresh
    // go to login.salesforce.com, API calls to the org's My Domain host
    // (*.my.salesforce.com; sandboxes/scratch orgs use *.salesforce.com and
    // *.force.com variants).
    runtimeAllowDomains: [
      "login.salesforce.com",
      "test.salesforce.com",
      "*.salesforce.com",
      "*.my.salesforce.com",
      "*.force.com",
    ],
    version: {
      command: "sf --version",
      latest: { kind: "npm", package: "@salesforce/cli" },
    },
    status: "available",
    cli: true,
  },
  {
    key: "aws-cli",
    label: "AWS CLI",
    description:
      "Official AWS CLI v2 (`aws`) and an operations skill for inspecting and managing AWS resources — S3, EC2, Lambda, CloudWatch logs, costs and more. The AWS account is connected later from an agent's page (an IAM access key pasted into its AWS card).",
    size: "~250 MB",
    duration: "~90s",
    install: {
      kind: "script",
      detectCommand:
        'PATH="${MASTRA_ROOT:-/home/mastra}/bin:$PATH" command -v aws',
      detectLabel: "aws",
      // The auto-created specialist is optional (the install dialog lets the
      // user opt out), so it is NOT a detection requirement: "installed" means
      // the `aws` wrapper is present.
      installScript: `set -uo pipefail
ROOT="\${MASTRA_ROOT:-/home/mastra}"
mkdir -p "$ROOT/bin"
export PATH="$ROOT/bin:$PATH"

if ! command -v python3 >/dev/null 2>&1; then
  echo NO_PYTHON
  exit 0
fi

echo AWS_CLI_INSTALL_START

UNAME_ARCH="$(uname -m)"
case "$UNAME_ARCH" in
  x86_64|amd64) AWS_ARCH="x86_64" ;;
  aarch64|arm64) AWS_ARCH="aarch64" ;;
  *) echo "AWS_CLI_ARCH_UNSUPPORTED $UNAME_ARCH"; exit 0 ;;
esac

TMP="$(mktemp -d)"
cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

# AWS's official self-contained bundle (it carries its own Python), from the
# one URL AWS documents for Linux installs. Unpinned on purpose: v2 keeps a
# stable CLI surface, and nothing on the platform side parses its files.
if ! curl -fsSL --connect-timeout 20 --max-time 600 --retry 3 \\
  "https://awscli.amazonaws.com/awscli-exe-linux-$AWS_ARCH.zip" -o "$TMP/awscliv2.zip" 2>&1; then
  echo AWS_CLI_DOWNLOAD_FAILED
  exit 0
fi

# The image has no \`unzip\`, so Python's zipfile unpacks it — restoring the
# exec bits and symlinks zipfile.extract drops, which the bundled installer
# and binaries need.
if ! python3 - "$TMP/awscliv2.zip" "$TMP" <<'AWS_UNZIP'
import os, stat, sys, zipfile
src, dest = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(src) as zf:
    for info in zf.infolist():
        mode = info.external_attr >> 16
        target = os.path.join(dest, info.filename)
        if stat.S_ISLNK(mode):
            os.makedirs(os.path.dirname(target), exist_ok=True)
            os.symlink(zf.read(info).decode(), target)
            continue
        path = zf.extract(info, dest)
        if mode & 0o777:
            os.chmod(path, mode & 0o777)
AWS_UNZIP
then
  echo AWS_CLI_EXTRACT_FAILED
  exit 0
fi

# Install onto the volume (only volume installs survive an image re-pull).
# --update replaces an earlier install in place on a reinstall.
if ! "$TMP/aws/install" --install-dir "$ROOT/aws-cli" --bin-dir "$ROOT/aws-cli/bin" --update >/dev/null 2>&1; then
  echo AWS_CLI_INSTALL_FAILED
  exit 0
fi
if ! "$ROOT/aws-cli/bin/aws" --version >/dev/null 2>&1; then
  echo AWS_CLI_VERIFY_FAILED
  exit 0
fi

# The real CLI stays under aws-cli/; \`aws\` is a wrapper that points the CLI at
# the calling agent's own credentials/config (FUNFO_AWS_HOME, injected per
# agent by the sandbox env), which the aws_pull_auth tool writes.
cat > "$ROOT/bin/aws" <<'AWS_WRAPPER'
#!/usr/bin/env bash
# Agent OS wrapper for the AWS CLI. Credentials come from the files the
# aws_pull_auth tool writes into this agent's AWS home; the platform manages
# them — never run \`aws configure\` or \`aws sso login\` here.
set -u
SELF_DIR="$(cd "$(dirname "$0")" && pwd)"
AWS_BIN="$SELF_DIR/../aws-cli/bin/aws"
if [ ! -x "$AWS_BIN" ]; then
  echo "aws: the AWS CLI is not installed on this agent computer." >&2
  exit 127
fi
# No pager or interactive prompt: there is no terminal to page into.
export AWS_PAGER=""
export AWS_CLI_AUTO_PROMPT=off
if [ -n "\${FUNFO_AWS_HOME:-}" ]; then
  mkdir -p "$FUNFO_AWS_HOME"
  chmod 700 "$FUNFO_AWS_HOME" 2>/dev/null || true
  export HOME="$FUNFO_AWS_HOME"
  export AWS_SHARED_CREDENTIALS_FILE="$FUNFO_AWS_HOME/credentials"
  export AWS_CONFIG_FILE="$FUNFO_AWS_HOME/config"
  # The staged files are the agent's identity: credential env vars (which the
  # CLI would otherwise prefer) never override them.
  unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_PROFILE AWS_DEFAULT_PROFILE
  if [ ! -f "$AWS_SHARED_CREDENTIALS_FILE" ]; then
    echo "aws: no AWS credential found — call the aws_pull_auth tool first, then retry." >&2
  fi
fi
exec "$AWS_BIN" "$@"
AWS_WRAPPER
chmod +x "$ROOT/bin/aws"
echo AWS_CLI_OK

# The operations skill ships inline (AWS publishes no agent-skill bundle for
# the CLI); the post-install publishes it into the tenant skill store.
mkdir -p "$ROOT/skills/aws-cli"
cat > "$ROOT/skills/aws-cli/SKILL.md" <<'AWS_SKILL'
---
name: aws-cli
description: "Inspect and manage AWS resources with the \`aws\` CLI (v2) — S3, EC2, Lambda, CloudWatch logs, IAM, costs and more. Read this before your first \`aws\` command: it covers authentication, regions, output handling, and which actions need the user's confirmation."
metadata:
  version: "1.0.0"
  tags: "aws amazon cloud s3 ec2 lambda cloudwatch iam cost cli"
---

# Working in AWS with the \`aws\` CLI

## Authentication (platform-managed)

- Call the \`aws_pull_auth\` tool once before your first \`aws\` command of a
  session, and again whenever a command fails with an authentication error
  (\`InvalidClientTokenId\`, \`SignatureDoesNotMatch\`, \`ExpiredToken\`,
  "Unable to locate credentials"); then retry. The credential is the IAM
  access key connected to THIS agent (the "AWS" card on its page), falling
  back to the agent computer-wide AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY
  secrets (Settings → Keychain).
- Never run \`aws configure\`, \`aws sso login\` or \`aws login\`, and never ask
  for keys in chat. If \`aws_pull_auth\` reports no credential, show the
  connect card with \`request_connection\` (lane \`aws\`).
- Start with \`aws sts get-caller-identity\` to confirm the account id and
  identity you act as, and tell the user which account you are in before
  doing anything that matters.

## Regions

- Most services are regional. If \`aws_pull_auth\` reported no default region,
  pass \`--region <code>\` on every command; when the user hasn't said which
  region, ask, or survey with \`aws ec2 describe-regions --query
  "Regions[].RegionName" --output text\` and loop.
- IAM, Organizations, Route 53 and CloudFront are global; Cost Explorer
  (\`aws ce\`) is served from \`us-east-1\`.

## Output

- Use \`--output json\` and parse it, or \`--query\` (JMESPath) to cut a large
  response down to the fields you need. \`--output table\` only for showing a
  small result to the user.
- The CLI paginates automatically; for very large listings add
  \`--max-items\` and continue with \`--starting-token\`.
- Unsure of a command's surface? \`aws <service> help\` and
  \`aws <service> <command> help\` are authoritative — don't guess flags.

## Common jobs

- **Inventory**: \`aws ec2 describe-instances\`, \`aws s3api list-buckets\`,
  \`aws lambda list-functions\`, \`aws rds describe-db-instances\`,
  \`aws ecs list-clusters\` — per region where regional.
- **Logs**: \`aws logs describe-log-groups\`, then
  \`aws logs filter-log-events --log-group-name <g> --start-time <ms>
  --filter-pattern <p>\`, or \`aws logs tail <g> --since 1h\`.
- **Metrics / alarms**: \`aws cloudwatch describe-alarms --state-value ALARM\`,
  \`aws cloudwatch get-metric-statistics\`.
- **Costs**: \`aws ce get-cost-and-usage --time-period Start=YYYY-MM-DD,End=YYYY-MM-DD
  --granularity MONTHLY --metrics UnblendedCost --group-by Type=DIMENSION,Key=SERVICE
  --region us-east-1\`. Each Cost Explorer request is billed by AWS — batch
  questions into few calls.
- **Files**: \`aws s3 ls s3://bucket/prefix/\`, \`aws s3 cp\` to download into the
  workspace for analysis.

## Permissions

- An \`AccessDenied\` / \`UnauthorizedOperation\` error means the key's IAM
  policy does not allow the action. Say which action was denied; don't
  retry, and don't try other ways around it. The user decides whether to
  grant it.

## Safety

- Reading (\`describe-*\`, \`list-*\`, \`get-*\`, \`s3 ls\`, \`s3 cp\` downloads,
  logs) is safe.
- Anything that creates, changes, deletes, starts/stops or costs money —
  \`run-instances\`, \`terminate-instances\`, \`s3 rm\`, \`s3 sync --delete\`,
  \`delete-*\`, \`put-*\`, \`update-*\`, IAM changes, \`cloudformation deploy\` —
  needs the user's explicit confirmation first, with the exact command(s),
  the account and region, and what will change. Prefer \`--dry-run\` where the
  command supports it.
- Never print secret values (Secrets Manager, SSM SecureString, access keys)
  into chat; summarize that they exist instead.
AWS_SKILL
echo AWS_SKILLS_OK
`,
      successMarker: "AWS_SKILLS_OK",
      stageMarkers: [{ marker: "AWS_CLI_OK", stage: "install" }],
      failureMarkers: [
        {
          marker: "NO_PYTHON",
          message: "python3 is not available on this agent computer.",
        },
        {
          marker: "AWS_CLI_ARCH_UNSUPPORTED",
          message: "The AWS CLI has no build for this agent computer's CPU architecture.",
        },
        {
          marker: "AWS_CLI_DOWNLOAD_FAILED",
          message: "The AWS CLI bundle could not be downloaded from awscli.amazonaws.com.",
        },
        {
          marker: "AWS_CLI_EXTRACT_FAILED",
          message: "The AWS CLI bundle could not be unpacked.",
        },
        {
          marker: "AWS_CLI_INSTALL_FAILED",
          message: "The AWS CLI installer failed on the agent computer volume.",
        },
        {
          marker: "AWS_CLI_VERIFY_FAILED",
          message: "The installed AWS CLI failed to run.",
        },
      ],
      postInstall: installAwsPostInstall,
      uninstallScript: `set -uo pipefail
ROOT="\${MASTRA_ROOT:-/home/mastra}"
rm -f "$ROOT/bin/aws"
rm -rf "$ROOT/aws-cli"
# Remove the bundled skill folder the install wrote — exactly \`aws-cli\`, so a
# user's own \`aws-cost-report\` or similar survives.
if [ -d "$ROOT/skills" ]; then
  rm -rf "$ROOT/skills/aws-cli"
fi
echo AWS_UNINSTALL_OK
`,
      uninstallSuccessMarker: "AWS_UNINSTALL_OK",
      postUninstall: uninstallAwsPostUninstall,
    },
    extraAllowDomains: ["awscli.amazonaws.com"],
    // Hosts the installed `aws` CLI talks to at runtime: every service
    // endpoint lives under amazonaws.com (regional `<svc>.<region>.amazonaws.com`
    // and the global ones such as iam/sts).
    runtimeAllowDomains: ["*.amazonaws.com", "*.api.aws"],
    version: {
      command: "aws --version",
      latest: {
        kind: "changelog",
        url: "https://raw.githubusercontent.com/aws/aws-cli/v2/CHANGELOG.rst",
      },
    },
    status: "available",
    cli: true,
  },
  {
    key: "github-cli",
    label: "GitHub CLI",
    description:
      "GitHub's official CLI (`gh`), built into every agent computer. Agents use it with the GitHub account connected on their page. Updating installs the latest release on the agent computer, where it takes the place of the built-in copy.",
    size: "~50 MB",
    duration: "~30s",
    install: {
      kind: "script",
      // `gh` is baked into the runtime image (Dockerfile), so this always
      // detects: the card reads as installed from day one and only ever offers
      // Update. An update lands in the volume's bin/, which is ahead of
      // /usr/bin on PATH. That copy then shadows the image's, including a NEWER
      // one a later image ships, until the next Update — the card shows the
      // version in use either way. No uninstall: removing the volume copy
      // would leave the built-in one, still detected.
      detectCommand: 'PATH="${MASTRA_ROOT:-/home/mastra}/bin:$PATH" command -v gh',
      detectLabel: "gh",
      installScript: `set -uo pipefail
ROOT="\${MASTRA_ROOT:-/home/mastra}"
mkdir -p "$ROOT/bin"

UNAME_ARCH="$(uname -m)"
case "$UNAME_ARCH" in
  x86_64|amd64) GH_ARCH="amd64" ;;
  aarch64|arm64) GH_ARCH="arm64" ;;
  *) echo "GH_CLI_ARCH_UNSUPPORTED $UNAME_ARCH"; exit 0 ;;
esac

echo GH_CLI_INSTALL_START

# The newest release's tag, from where releases/latest redirects. Not the REST
# API: its 60 unauthenticated reads an hour are per IP, and agent computers
# share one.
LATEST_URL="$(curl -fsSI -o /dev/null -w '%{redirect_url}' --connect-timeout 20 --max-time 60 https://github.com/cli/cli/releases/latest 2>/dev/null || true)"
GH_TAG="\${LATEST_URL##*/tag/}"
GH_VERSION="\${GH_TAG#v}"
case "$GH_VERSION" in
  [0-9]*.[0-9]*.[0-9]*) ;;
  *) echo GH_CLI_VERSION_UNKNOWN; exit 0 ;;
esac

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
GH_DIR="gh_\${GH_VERSION}_linux_$GH_ARCH"
if ! curl -fsSL --connect-timeout 20 --max-time 300 --retry 3 \\
  "https://github.com/cli/cli/releases/download/v$GH_VERSION/$GH_DIR.tar.gz" -o "$TMP/gh.tar.gz" 2>&1; then
  echo GH_CLI_DOWNLOAD_FAILED
  exit 0
fi
if ! tar -xzf "$TMP/gh.tar.gz" -C "$TMP" 2>&1; then
  echo GH_CLI_EXTRACT_FAILED
  exit 0
fi
if [ ! -f "$TMP/$GH_DIR/bin/gh" ]; then
  echo GH_CLI_BINARY_MISSING
  exit 0
fi

# Verify the new copy before it replaces anything; the old one stays on failure.
NEXT="$ROOT/bin/gh.next"
cp "$TMP/$GH_DIR/bin/gh" "$NEXT"
chmod +x "$NEXT"
if ! "$NEXT" --version >/dev/null 2>&1; then
  rm -f "$NEXT"
  echo GH_CLI_VERIFY_FAILED
  exit 0
fi
mv -f "$NEXT" "$ROOT/bin/gh"
echo GH_CLI_OK
`,
      successMarker: "GH_CLI_OK",
      stageMarkers: [{ marker: "GH_CLI_INSTALL_START", stage: "install" }],
      failureMarkers: [
        {
          marker: "GH_CLI_ARCH_UNSUPPORTED",
          message: "The GitHub CLI has no build for this agent computer's CPU architecture.",
        },
        {
          marker: "GH_CLI_VERSION_UNKNOWN",
          message: "Could not read the latest GitHub CLI release from github.com.",
        },
        {
          marker: "GH_CLI_DOWNLOAD_FAILED",
          message: "Failed to download the GitHub CLI release from GitHub.",
        },
        {
          marker: "GH_CLI_EXTRACT_FAILED",
          message: "Failed to extract the GitHub CLI release.",
        },
        {
          marker: "GH_CLI_BINARY_MISSING",
          message: "The GitHub CLI release archive did not contain a `gh` binary.",
        },
        {
          marker: "GH_CLI_VERIFY_FAILED",
          message: "The downloaded GitHub CLI failed to run; the previous version was kept.",
        },
      ],
    },
    extraAllowDomains: [
      "github.com",
      "objects.githubusercontent.com",
      "release-assets.githubusercontent.com",
      "*.githubusercontent.com",
    ],
    runtimeAllowDomains: ["github.com", "api.github.com", "*.githubusercontent.com"],
    version: {
      command: "gh --version",
      latest: { kind: "github", repo: "cli/cli" },
    },
    status: "available",
    cli: true,
  },
  {
    key: "supabase-cli",
    label: "Supabase CLI",
    description:
      "Official Supabase CLI (`supabase`), a read-only SQL helper (`supabase-sql`) and a skill for working with Supabase projects — schemas and data, migrations, generated types, Edge Functions and secrets. Each agent connects its own access token from its page.",
    size: "~160 MB",
    duration: "~60s",
    install: {
      kind: "script",
      // The helper is part of the install: a copy from before it existed reads
      // as not installed, so adding the specialist reinstalls it in place.
      detectCommand:
        'PATH="${MASTRA_ROOT:-/home/mastra}/bin:$PATH" command -v supabase && [ -x "${MASTRA_ROOT:-/home/mastra}/bin/supabase-sql" ]',
      detectLabel: "supabase",
      installScript: `set -uo pipefail
ROOT="\${MASTRA_ROOT:-/home/mastra}"
mkdir -p "$ROOT/bin" "$ROOT/opt"

UNAME_ARCH="$(uname -m)"
case "$UNAME_ARCH" in
  x86_64|amd64) SB_ARCH="amd64" ;;
  aarch64|arm64) SB_ARCH="arm64" ;;
  *) echo "SUPABASE_CLI_ARCH_UNSUPPORTED $UNAME_ARCH"; exit 0 ;;
esac

echo SUPABASE_CLI_INSTALL_START

TMP="$(mktemp -d)"
NEXT="$ROOT/opt/supabase.next"
OLD="$ROOT/opt/supabase.old"
trap 'rm -rf "$TMP" "$NEXT"' EXIT

# Supabase's release build, unpinned: releases/latest/download always serves
# the newest release.
if ! curl -fsSL --connect-timeout 20 --max-time 600 --retry 3 \\
  "https://github.com/supabase/cli/releases/latest/download/supabase_linux_$SB_ARCH.tar.gz" -o "$TMP/supabase.tar.gz" 2>&1; then
  echo SUPABASE_CLI_DOWNLOAD_FAILED
  exit 0
fi
rm -rf "$NEXT"
mkdir -p "$NEXT"
if ! tar -xzf "$TMP/supabase.tar.gz" -C "$NEXT" 2>&1; then
  echo SUPABASE_CLI_EXTRACT_FAILED
  exit 0
fi
if [ ! -f "$NEXT/supabase" ]; then
  echo SUPABASE_CLI_BINARY_MISSING
  exit 0
fi
# The archive ships more than one binary; they stay together, as released.
chmod +x "$NEXT"/* 2>/dev/null || true
if ! HOME="$TMP" "$NEXT/supabase" --version >/dev/null 2>&1; then
  echo SUPABASE_CLI_VERIFY_FAILED
  exit 0
fi
rm -rf "$OLD"
if [ -d "$ROOT/opt/supabase" ]; then mv "$ROOT/opt/supabase" "$OLD"; fi
mv "$NEXT" "$ROOT/opt/supabase"
rm -rf "$OLD"

# The real CLI stays under opt/supabase; \`supabase\` is a wrapper that runs it
# as the calling agent: HOME → FUNFO_SUPABASE_HOME (injected per agent by the
# sandbox env), with the token the supabase_pull_auth tool staged there.
cat > "$ROOT/bin/supabase" <<'SUPABASE_WRAPPER'
#!/usr/bin/env bash
# Agent OS wrapper for the Supabase CLI. The access token comes from the file
# the supabase_pull_auth tool writes into this agent's Supabase home; the
# platform manages sign-in — never run \`supabase login\` here.
set -u
SELF_DIR="$(cd "$(dirname "$0")" && pwd)"
SUPABASE_BIN="$SELF_DIR/../opt/supabase/supabase"
if [ ! -x "$SUPABASE_BIN" ]; then
  echo "supabase: the Supabase CLI is not installed on this agent computer." >&2
  exit 127
fi
if [ -n "\${FUNFO_SUPABASE_HOME:-}" ]; then
  mkdir -p "$FUNFO_SUPABASE_HOME"
  chmod 700 "$FUNFO_SUPABASE_HOME" 2>/dev/null || true
  export HOME="$FUNFO_SUPABASE_HOME"
  # The staged token is the agent's identity: an env var never overrides it.
  if [ -s "$FUNFO_SUPABASE_HOME/token" ]; then
    SUPABASE_ACCESS_TOKEN="$(tr -d '[:space:]' < "$FUNFO_SUPABASE_HOME/token")"
    export SUPABASE_ACCESS_TOKEN
  else
    echo "supabase: no Supabase token found — call the supabase_pull_auth tool first, then retry." >&2
  fi
fi
exec "$SUPABASE_BIN" "$@"
SUPABASE_WRAPPER
chmod +x "$ROOT/bin/supabase"

# Read-only SQL through the Management API, for tokens the CLI's own
# \`db query --linked\` refuses (runtime-tools-cli-helpers.ts).
cat > "$ROOT/bin/supabase-sql" <<'SUPABASE_SQL_SCRIPT'
${SUPABASE_SQL_HELPER}SUPABASE_SQL_SCRIPT
chmod +x "$ROOT/bin/supabase-sql"
echo SUPABASE_CLI_OK

# The working skill ships inline (Supabase publishes no agent-skill bundle for
# the CLI); the post-install publishes it into the tenant skill store.
mkdir -p "$ROOT/skills/supabase-cli"
cat > "$ROOT/skills/supabase-cli/SKILL.md" <<'SUPABASE_SKILL'
---
name: supabase-cli
description: "Work with Supabase projects through the \`supabase\` CLI and the read-only \`supabase-sql\` helper — list projects, query schemas and data safely, check and push database migrations, generate TypeScript types, deploy Edge Functions and manage their secrets. Read this before your first \`supabase\` command: it covers authentication, what works on this agent computer, and which commands need the user's confirmation."
metadata:
  version: "1.1.0"
  tags: "supabase postgres database sql migrations edge-functions types cli"
---

# Working with Supabase through the \`supabase\` CLI

## Authentication (platform-managed)

- Call the \`supabase_pull_auth\` tool once before your first \`supabase\` or
  \`supabase-sql\` command of a session, and again whenever one fails with an
  authentication error ("Invalid access token", "Unauthorized", "Access token
  not provided"); then retry. The token is the one connected to THIS agent
  (the "Supabase" card on its page), falling back to the agent computer-wide
  SUPABASE_ACCESS_TOKEN secret (Settings → Keychain).
- Never run \`supabase login\`, and never ask for a token in chat. If
  \`supabase_pull_auth\` reports no token, show the connect card with
  \`request_connection\` (lane \`supabase\`).
- Start with \`supabase projects list\` to see which projects the token reaches
  (\`supabase orgs list\` can be empty when the account is a member of a
  project rather than of its organization), and confirm with the user which
  project (its reference id) you are acting on before changing anything.

## What the token's role allows

A token acts with its account's role. Management commands — \`projects\`,
\`functions\`, \`secrets list\`, \`branches list\`, \`backups list\`,
\`gen types\` — work for any member. Commands that connect to the database
itself — \`db query --linked\`, \`migration list\`, \`inspect db\`, \`db push\` —
first create a temporary login role, which needs the \`database_write\`
permission. For a read-only member they fail with "Missing required
permission(s): database_write": say that the account's role doesn't allow it,
use \`supabase-sql\` for reading, and leave granting more access to the user.

## Reading data and schema: \`supabase-sql\`

\`supabase-sql\` runs SQL through Supabase's read-only endpoint, as
\`supabase_read_only_user\`, so the server refuses any write whatever the SQL
says. It works for every role. Use it first for any question about the schema
or the data.

- \`supabase-sql --project-ref <ref> "select ..."\` — or run
  \`supabase link --project-ref <ref>\` once in a folder and leave off
  \`--project-ref\`. \`-f query.sql\` or SQL on stdin also work.
- Output is JSON rows. Add \`limit\` to exploratory queries, and save large
  results to a file rather than printing them.
- Useful starting points: tables and sizes from \`pg_stat_user_tables\`,
  columns from \`information_schema.columns\`, and applied migrations from
  \`supabase_migrations.schema_migrations\` (compare it with the repo's
  \`supabase/migrations\` folder when \`migration list\` is not allowed).

## What works on this agent computer

- There is no Docker here. Commands that run containers — the local stack
  (\`supabase start\`, \`supabase stop\`), \`supabase functions serve\`,
  \`supabase db diff\`, \`supabase db dump\` — fail. Say so and suggest the
  hosted alternative instead of retrying.
- Everything that talks to a hosted project works: pass \`--project-ref <ref>\`
  or run \`supabase link --project-ref <ref>\` once inside the repository
  folder (no database password needed), then use \`--linked\`.
- Commands run without a terminal and print tables; add \`-o json\` where a
  command offers it when you need to process the output. Prefer flags over
  prompts; if a command still waits for input, stop and ask the user how to
  proceed rather than guessing.

## Common jobs

- **Projects**: \`supabase projects list\`, \`supabase projects api-keys
  --project-ref <ref>\` (keys are secrets: say they exist, never paste them
  into chat).
- **Migrations** (in a repo with a \`supabase/migrations\` folder):
  \`supabase migration list --linked\` to compare local and remote, then
  \`supabase db push --linked --dry-run\` to see what would run.
- **Types**: \`supabase gen types --project-id <ref> --lang typescript >
  types.ts\`.
- **Edge Functions**: \`supabase functions list --project-ref <ref>\`;
  \`supabase functions deploy <name> --project-ref <ref> --use-api\` bundles
  on Supabase's side, without Docker.
- **Function secrets**: \`supabase secrets list --project-ref <ref>\` shows
  names and digests, never values.
- **Backups and branches**: \`supabase backups list --project-ref <ref>\`,
  \`supabase branches list --project-ref <ref>\`.
- Unsure of a flag? \`supabase <command> --help\` is authoritative — don't
  guess.

## Safety

- Reading (\`list\`, \`supabase-sql\`, \`--dry-run\`, \`gen types\`) is safe.
- Anything that changes a hosted project needs the user's explicit
  confirmation first, with the exact command, the project ref, and what will
  change: \`db push\` (run \`--dry-run\` first and show its output),
  \`db reset --linked\` (it ERASES the remote database), \`functions deploy\` /
  \`functions delete\`, \`secrets set\` / \`secrets unset\`, \`branches\`
  create/delete, \`projects create\` / \`projects delete\`.
- Never print secret values (API keys, the service role key, database
  passwords, function secrets) into chat.
SUPABASE_SKILL
echo SUPABASE_SKILLS_OK
`,
      successMarker: "SUPABASE_SKILLS_OK",
      stageMarkers: [{ marker: "SUPABASE_CLI_OK", stage: "install" }],
      failureMarkers: [
        {
          marker: "SUPABASE_CLI_ARCH_UNSUPPORTED",
          message: "The Supabase CLI has no build for this agent computer's CPU architecture.",
        },
        {
          marker: "SUPABASE_CLI_DOWNLOAD_FAILED",
          message: "Failed to download the Supabase CLI release from GitHub.",
        },
        {
          marker: "SUPABASE_CLI_EXTRACT_FAILED",
          message: "Failed to extract the Supabase CLI release.",
        },
        {
          marker: "SUPABASE_CLI_BINARY_MISSING",
          message: "The Supabase CLI release archive did not contain a `supabase` binary.",
        },
        {
          marker: "SUPABASE_CLI_VERIFY_FAILED",
          message: "The downloaded Supabase CLI failed to run; the previous version was kept.",
        },
      ],
      postInstall: installSupabasePostInstall,
      uninstallScript: `set -uo pipefail
ROOT="\${MASTRA_ROOT:-/home/mastra}"
rm -f "$ROOT/bin/supabase" "$ROOT/bin/supabase-sql"
rm -rf "$ROOT/opt/supabase" "$ROOT/opt/supabase.next" "$ROOT/opt/supabase.old"
# Exactly the bundled skill folder, so a user's own supabase-* skill survives.
if [ -d "$ROOT/skills" ]; then
  rm -rf "$ROOT/skills/supabase-cli"
fi
echo SUPABASE_UNINSTALL_OK
`,
      uninstallSuccessMarker: "SUPABASE_UNINSTALL_OK",
      postUninstall: uninstallSupabasePostUninstall,
    },
    extraAllowDomains: [
      "github.com",
      "objects.githubusercontent.com",
      "release-assets.githubusercontent.com",
      "*.githubusercontent.com",
    ],
    // The Management API and every hosted project (`<ref>.supabase.co`).
    runtimeAllowDomains: ["api.supabase.com", "*.supabase.co", "*.supabase.com"],
    version: {
      command: "supabase --version",
      latest: { kind: "npm", package: "supabase" },
    },
    status: "available",
    cli: true,
  },
  {
    key: "vercel-cli",
    label: "Vercel CLI",
    description:
      "Official Vercel CLI (`vercel`), a read-only API helper (`vercel-api`) and a skill for deploying and managing Vercel projects — deployments, build logs, environment variables and domains. Each agent connects its own token from its page.",
    size: "~180 MB",
    duration: "~90s",
    install: {
      kind: "script",
      // As for supabase-sql: an install from before vercel-api existed reads as
      // not installed.
      detectCommand:
        'PATH="${MASTRA_ROOT:-/home/mastra}/bin:$PATH" command -v vercel && [ -x "${MASTRA_ROOT:-/home/mastra}/bin/vercel-api" ]',
      detectLabel: "vercel",
      installScript: `set -uo pipefail
ROOT="\${MASTRA_ROOT:-/home/mastra}"
mkdir -p "$ROOT/bin" "$ROOT/opt"

if ! command -v npm >/dev/null 2>&1; then
  echo NO_NPM
  exit 0
fi

echo VERCEL_CLI_INSTALL_START

TMP="$(mktemp -d)"
NEXT="$ROOT/opt/vercel-cli.next"
OLD="$ROOT/opt/vercel-cli.old"
trap 'rm -rf "$TMP" "$NEXT"' EXIT

vercel_runs() {
  HOME="$TMP" VERCEL_CLI_USE_NATIVE_BINARY=0 NO_UPDATE_NOTIFIER=1 VERCEL_TELEMETRY_DISABLED=1 \\
    "$1/node_modules/.bin/vercel" --version >/dev/null 2>&1
}

# npm-install onto the volume (the image's global npm prefix is read-only, and
# only volume installs survive an image re-pull). --omit=optional skips the
# CLI's ~170 MB native build: the wrapper runs the Node.js build instead,
# because the CLI would otherwise download the native one into every agent's
# home. The npm cache stays in the temp dir, off the volume.
rm -rf "$NEXT"
mkdir -p "$NEXT"
if ! npm install --prefix "$NEXT" --cache "$TMP/npm-cache" --omit=optional --no-audit --no-fund --loglevel=error vercel@latest 2>&1; then
  echo VERCEL_CLI_INSTALL_FAILED
  exit 0
fi
if [ ! -e "$NEXT/node_modules/.bin/vercel" ]; then
  echo VERCEL_CLI_BINARY_MISSING
  exit 0
fi
if ! vercel_runs "$NEXT"; then
  echo VERCEL_CLI_VERIFY_FAILED
  exit 0
fi
rm -rf "$OLD"
if [ -d "$ROOT/opt/vercel-cli" ]; then mv "$ROOT/opt/vercel-cli" "$OLD"; fi
mv "$NEXT" "$ROOT/opt/vercel-cli"
# Check it again where it now lives; put the previous one back if it broke.
if ! vercel_runs "$ROOT/opt/vercel-cli"; then
  rm -rf "$ROOT/opt/vercel-cli"
  if [ -d "$OLD" ]; then mv "$OLD" "$ROOT/opt/vercel-cli"; fi
  echo VERCEL_CLI_VERIFY_FAILED
  exit 0
fi
rm -rf "$OLD"

# The real CLI stays under opt/vercel-cli; \`vercel\` is a wrapper that runs it
# as the calling agent: HOME → FUNFO_VERCEL_HOME (injected per agent by the
# sandbox env), with the token the vercel_pull_auth tool staged there.
cat > "$ROOT/bin/vercel" <<'VERCEL_WRAPPER'
#!/usr/bin/env bash
# Agent OS wrapper for the Vercel CLI. The token comes from the file the
# vercel_pull_auth tool writes into this agent's Vercel home; the platform
# manages sign-in — never run \`vercel login\` here.
set -u
SELF_DIR="$(cd "$(dirname "$0")" && pwd)"
VERCEL_BIN="$SELF_DIR/../opt/vercel-cli/node_modules/.bin/vercel"
if [ ! -e "$VERCEL_BIN" ]; then
  echo "vercel: the Vercel CLI is not installed on this agent computer." >&2
  exit 127
fi
# The Node.js build, with no self-updates or telemetry: updates come from
# Settings → CLI.
export VERCEL_CLI_USE_NATIVE_BINARY=0
export NO_UPDATE_NOTIFIER=1
export VERCEL_TELEMETRY_DISABLED=1
if [ -n "\${FUNFO_VERCEL_HOME:-}" ]; then
  mkdir -p "$FUNFO_VERCEL_HOME"
  chmod 700 "$FUNFO_VERCEL_HOME" 2>/dev/null || true
  export HOME="$FUNFO_VERCEL_HOME"
  unset XDG_DATA_HOME XDG_CONFIG_HOME XDG_CACHE_HOME
  # The staged token is the agent's identity: an env var never overrides it.
  if [ -s "$FUNFO_VERCEL_HOME/token" ]; then
    VERCEL_TOKEN="$(tr -d '[:space:]' < "$FUNFO_VERCEL_HOME/token")"
    export VERCEL_TOKEN
  else
    echo "vercel: no Vercel token found — call the vercel_pull_auth tool first, then retry." >&2
  fi
fi
exec "$VERCEL_BIN" "$@"
VERCEL_WRAPPER
chmod +x "$ROOT/bin/vercel"

# Read-only REST API calls, for the tokens the CLI can't use — a token scoped
# to one project (runtime-tools-cli-helpers.ts).
cat > "$ROOT/bin/vercel-api" <<'VERCEL_API_SCRIPT'
${VERCEL_API_HELPER}VERCEL_API_SCRIPT
chmod +x "$ROOT/bin/vercel-api"
echo VERCEL_CLI_OK

# The working skill ships inline; the post-install publishes it into the
# tenant skill store.
mkdir -p "$ROOT/skills/vercel-cli"
cat > "$ROOT/skills/vercel-cli/SKILL.md" <<'VERCEL_SKILL'
---
name: vercel-cli
description: "Deploy and manage Vercel projects with the \`vercel\` CLI and the read-only \`vercel-api\` helper — deployments and their build logs, promotion and rollback, environment variables, domains. Read this before your first \`vercel\` command: it covers authentication and token scope, running without prompts, and which commands need the user's confirmation."
metadata:
  version: "1.1.0"
  tags: "vercel deploy deployment hosting environment domains logs api cli"
---

# Working with Vercel through the \`vercel\` CLI

## Authentication (platform-managed)

- Call the \`vercel_pull_auth\` tool once before your first \`vercel\` or
  \`vercel-api\` command of a session, and again whenever one fails with an
  authentication error ("The token … is not valid", \`login_required\`); then
  retry. The token is the one connected to THIS agent (the "Vercel" card on
  its page), falling back to the agent computer-wide VERCEL_TOKEN secret
  (Settings → Keychain).
- Never run \`vercel login\` or \`vercel logout\`, and never ask for a token in
  chat. If \`vercel_pull_auth\` reports no token, show the connect card with
  \`request_connection\` (lane \`vercel\`).

## Token scope decides what works

A Vercel token is scoped to the whole account, to one team, or to one project.

- **Account or team token**: the \`vercel\` CLI works. Start with
  \`vercel whoami\` and \`vercel teams ls\`; projects belong to a team, so pass
  \`--scope <team-slug>\` on every command for a team's project.
- **Project token**: the CLI does not work — it always loads the token's user
  account first and fails with "User not found". Use \`vercel-api\` for that
  project instead: it reads everything the token's project allows, but cannot
  deploy or change anything. If the user wants changes, they need a team
  token; say so.

## Reading through the API: \`vercel-api\`

\`vercel-api <path>\` sends a GET to \`https://api.vercel.com\` as this agent and
prints the JSON. It refuses anything but GET, and hides environment variable
values (names, targets and types only). A project token implies its project and
a team token its team; a full-account token reaching a team's resources needs
\`--team <team_id | team-slug>\`.

- Projects: \`vercel-api /v9/projects\`, then \`vercel-api /v9/projects/<id>\`.
- Recent deployments: \`vercel-api "/v7/deployments?limit=10"\` (add
  \`&projectId=<id>\` or \`&target=production\` to narrow it).
- A build's log: \`vercel-api "/v3/deployments/<id>/events"\` — each event's
  \`text\` is one line of build output; failed builds end with the error.
- Environment variables (names): \`vercel-api /v9/projects/<id>/env\`.
- Domains: \`vercel-api /v9/projects/<id>/domains\`.

## Running the CLI without a terminal

- There is no terminal to answer prompts. Pass \`--yes\` to commands that
  would ask (\`link\`, \`deploy\`, \`env pull\`), name the project explicitly
  (\`vercel link --yes --project <name> --scope <team>\`), and use \`--cwd
  <dir>\` instead of relying on the current folder.
- Errors come back as JSON with a \`reason\` and a \`hint\` — read the hint
  before retrying.
- \`vercel logs\` can keep streaming; give the command a timeout, or start it
  with the command tool's \`background: true\`.
- Unsure of a flag? \`vercel <command> --help\` is authoritative — don't guess.

## Common jobs

- **Inventory**: \`vercel project ls\`, \`vercel ls <project>\` (recent
  deployments), \`vercel inspect <deployment-url>\`, \`vercel domains ls\`.
- **Logs**: \`vercel inspect <deployment-url> --logs\` for build output,
  \`vercel logs <deployment-url>\` for runtime logs.
- **Environment variables**: \`vercel env ls\` lists names per environment.
  \`vercel env pull <file> --yes\` writes the VALUES into a file — only when
  the user asks, and never print them into chat.
- **Deploy**: \`vercel deploy\` makes a preview deployment;
  \`vercel deploy --prod\` goes to production.

## Safety

- Reading (\`ls\`, \`inspect\`, \`logs\`, \`whoami\`, \`vercel-api\`) is safe.
- Anything that changes what users see or what a project runs with needs the
  user's explicit confirmation first, with the exact command, the team scope
  and project: \`deploy\` (a preview URL is public), \`deploy --prod\`,
  \`promote\`, \`rollback\`, \`remove\`, \`env add\` / \`env rm\`, \`domains\`
  and \`dns\` changes, \`project rm\`.
- Never print secret values (environment variables, tokens) into chat.
VERCEL_SKILL
echo VERCEL_SKILLS_OK
`,
      successMarker: "VERCEL_SKILLS_OK",
      stageMarkers: [{ marker: "VERCEL_CLI_OK", stage: "install" }],
      failureMarkers: [
        {
          marker: "NO_NPM",
          message: "npm is not available on this agent computer.",
        },
        {
          marker: "VERCEL_CLI_INSTALL_FAILED",
          message: "npm could not install the Vercel CLI.",
        },
        {
          marker: "VERCEL_CLI_BINARY_MISSING",
          message: "The Vercel CLI package did not provide a `vercel` command.",
        },
        {
          marker: "VERCEL_CLI_VERIFY_FAILED",
          message: "The installed Vercel CLI failed to run; the previous version was kept.",
        },
      ],
      postInstall: installVercelPostInstall,
      uninstallScript: `set -uo pipefail
ROOT="\${MASTRA_ROOT:-/home/mastra}"
rm -f "$ROOT/bin/vercel" "$ROOT/bin/vercel-api"
rm -rf "$ROOT/opt/vercel-cli" "$ROOT/opt/vercel-cli.next" "$ROOT/opt/vercel-cli.old"
# Exactly the bundled skill folder, so a user's own vercel-* skill survives.
if [ -d "$ROOT/skills" ]; then
  rm -rf "$ROOT/skills/vercel-cli"
fi
echo VERCEL_UNINSTALL_OK
`,
      uninstallSuccessMarker: "VERCEL_UNINSTALL_OK",
      postUninstall: uninstallVercelPostUninstall,
    },
    runtimeAllowDomains: ["vercel.com", "api.vercel.com", "*.vercel.com", "*.vercel.app"],
    version: {
      command: "vercel --version",
      latest: { kind: "npm", package: "vercel" },
    },
    status: "available",
    cli: true,
  },
  {
    key: "cloudflare-cli",
    label: "Cloudflare CLI",
    description:
      "Cloudflare's official CLI (`wrangler`) and a skill for deploying and managing Cloudflare Workers — upload a version for review, publish it, roll back. Each agent connects its own API token from its page.",
    size: "~300 MB",
    duration: "~90s",
    install: {
      kind: "script",
      detectCommand: 'PATH="${MASTRA_ROOT:-/home/mastra}/bin:$PATH" command -v wrangler',
      detectLabel: "wrangler",
      installScript: `set -uo pipefail
ROOT="\${MASTRA_ROOT:-/home/mastra}"
mkdir -p "$ROOT/bin" "$ROOT/opt"

if ! command -v npm >/dev/null 2>&1; then
  echo NO_NPM
  exit 0
fi

echo CLOUDFLARE_CLI_INSTALL_START

TMP="$(mktemp -d)"
NEXT="$ROOT/opt/cloudflare-cli.next"
OLD="$ROOT/opt/cloudflare-cli.old"
trap 'rm -rf "$TMP" "$NEXT"' EXIT

wrangler_runs() {
  HOME="$TMP" WRANGLER_SEND_METRICS=false WRANGLER_NO_SKILLS_UPDATE_PROMPTS=true \\
    "$1/node_modules/.bin/wrangler" --version >/dev/null 2>&1
}

# npm-install onto the volume (the image's global npm prefix is read-only, and
# only volume installs survive an image re-pull). Optional dependencies stay:
# they are the platform's esbuild and workerd binaries, which building a
# Worker and \`wrangler dev\` need. The npm cache stays in the temp dir.
rm -rf "$NEXT"
mkdir -p "$NEXT"
if ! npm install --prefix "$NEXT" --cache "$TMP/npm-cache" --no-audit --no-fund --loglevel=error wrangler@latest 2>&1; then
  echo CLOUDFLARE_CLI_INSTALL_FAILED
  exit 0
fi
if [ ! -e "$NEXT/node_modules/.bin/wrangler" ]; then
  echo CLOUDFLARE_CLI_BINARY_MISSING
  exit 0
fi
if ! wrangler_runs "$NEXT"; then
  echo CLOUDFLARE_CLI_VERIFY_FAILED
  exit 0
fi
rm -rf "$OLD"
if [ -d "$ROOT/opt/cloudflare-cli" ]; then mv "$ROOT/opt/cloudflare-cli" "$OLD"; fi
mv "$NEXT" "$ROOT/opt/cloudflare-cli"
# Check it again where it now lives; put the previous one back if it broke.
if ! wrangler_runs "$ROOT/opt/cloudflare-cli"; then
  rm -rf "$ROOT/opt/cloudflare-cli"
  if [ -d "$OLD" ]; then mv "$OLD" "$ROOT/opt/cloudflare-cli"; fi
  echo CLOUDFLARE_CLI_VERIFY_FAILED
  exit 0
fi
rm -rf "$OLD"

# The real CLI stays under opt/cloudflare-cli; \`wrangler\` is a wrapper that
# runs it as the calling agent: HOME → FUNFO_CLOUDFLARE_HOME (injected per
# agent by the sandbox env), with the token cloudflare_pull_auth staged there.
cat > "$ROOT/bin/wrangler" <<'WRANGLER_WRAPPER'
#!/usr/bin/env bash
# Agent OS wrapper for Cloudflare's Wrangler. The token comes from the file the
# cloudflare_pull_auth tool writes into this agent's Cloudflare home; the
# platform manages sign-in — never run \`wrangler login\` here.
set -u
SELF_DIR="$(cd "$(dirname "$0")" && pwd)"
WRANGLER_BIN="$SELF_DIR/../opt/cloudflare-cli/node_modules/.bin/wrangler"
if [ ! -e "$WRANGLER_BIN" ]; then
  echo "wrangler: the Cloudflare CLI is not installed on this agent computer." >&2
  exit 127
fi
# No telemetry and no offers to install skills: updates come from Settings → CLI.
export WRANGLER_SEND_METRICS=false
export WRANGLER_SEND_ERROR_REPORTS=false
export WRANGLER_NO_SKILLS_UPDATE_PROMPTS=true
if [ -n "\${FUNFO_CLOUDFLARE_HOME:-}" ]; then
  mkdir -p "$FUNFO_CLOUDFLARE_HOME"
  chmod 700 "$FUNFO_CLOUDFLARE_HOME" 2>/dev/null || true
  export HOME="$FUNFO_CLOUDFLARE_HOME"
  unset XDG_DATA_HOME XDG_CONFIG_HOME XDG_CACHE_HOME
  # The staged token is the agent's identity: no other way of signing in
  # (a global API key, an old variable name) may stand in for it.
  unset CLOUDFLARE_API_KEY CLOUDFLARE_EMAIL CF_API_KEY CF_EMAIL CF_API_TOKEN
  if [ -s "$FUNFO_CLOUDFLARE_HOME/token" ]; then
    CLOUDFLARE_API_TOKEN="$(tr -d '[:space:]' < "$FUNFO_CLOUDFLARE_HOME/token")"
    export CLOUDFLARE_API_TOKEN
  else
    unset CLOUDFLARE_API_TOKEN
    echo "wrangler: no Cloudflare token found — call the cloudflare_pull_auth tool first, then retry." >&2
  fi
fi
exec "$WRANGLER_BIN" "$@"
WRANGLER_WRAPPER
chmod +x "$ROOT/bin/wrangler"
echo CLOUDFLARE_CLI_OK

# The working skill ships inline; the post-install publishes it into the
# tenant skill store.
mkdir -p "$ROOT/skills/cloudflare-cli"
cat > "$ROOT/skills/cloudflare-cli/SKILL.md" <<'CLOUDFLARE_SKILL'
---
name: cloudflare-cli
description: "Deploy and manage Cloudflare Workers with the \`wrangler\` CLI: upload a version for review, publish the reviewed version, roll back, and read what is live. Read this before your first \`wrangler\` command: it covers authentication, accounts, running without prompts, and which commands need the user's confirmation."
metadata:
  version: "1.0.0"
  tags: "cloudflare workers wrangler deploy preview version rollback static-assets cli"
---

# Working with Cloudflare Workers through \`wrangler\`

## Authentication (platform-managed)

- Call the \`cloudflare_pull_auth\` tool once before your first \`wrangler\`
  command of a session, and again whenever one fails with an authentication
  error ("Authentication error", "Invalid access token", or "it's necessary to
  set a CLOUDFLARE_API_TOKEN"); then retry. The token is the one connected to
  THIS agent (the "Cloudflare" card on its page), falling back to the agent
  computer-wide CLOUDFLARE_API_TOKEN secret (Settings → Keychain).
- Never run \`wrangler login\` or \`wrangler logout\`, and never ask for a token
  in chat. If \`cloudflare_pull_auth\` reports no token, show the connect card
  with \`request_connection\` (lane \`cloudflare\`).
- Run \`wrangler\` itself. \`npx wrangler\`, \`npm run deploy\` and other
  package.json scripts run the project's own copy, which does not carry this
  agent's token.
- Start with \`wrangler whoami\`: it names the accounts the token reaches and
  what it may do in them.

## Accounts

A token made for one account just works. When it reaches several, Wrangler
cannot choose without a terminal: prefix the command with
\`CLOUDFLARE_ACCOUNT_ID=<id>\`, or put \`account_id\` in the project's Wrangler
configuration (a change to the customer's repository, so with their OK). The
ids are in \`wrangler whoami\`.

## Running without a terminal

- There is no terminal to answer prompts. Pass \`--yes\` where a command offers
  it (\`versions deploy\`, \`rollback\`), and name the Worker with \`--name\` when you
  are not in its project folder.
- \`wrangler dev\` and \`wrangler tail\` keep running: start them with the command
  tool's \`background: true\`, and stop them when done.
- Unsure of a flag? \`wrangler <command> --help\` is authoritative. Don't guess.

## Common jobs

- **Look**: \`wrangler whoami\`; \`wrangler deployments list --name <worker>\`
  (what is live, newest first); \`wrangler versions list --name <worker>\`;
  \`wrangler versions view <version-id> --name <worker>\`. Add \`--json\` to read
  the output exactly.
- **Upload a version for review** (visitors keep seeing the live one): from
  the project folder, after its build, \`wrangler versions upload --tag
  <short-commit> --message "<what changed>"\`. It prints the
  \`Worker Version ID\` and, when previews are on for the Worker, a
  \`Version Preview URL\` for exactly that version. \`--preview-alias <name>\`
  adds an address that moves to each new upload under that name.
- **Publish the reviewed version**: \`wrangler versions deploy
  <version-id>@100% --yes --message "<why>"\`. All traffic goes to exactly the
  version that was reviewed. Nothing is built again.
- **Roll back**: \`wrangler rollback <version-id> --yes --message "<why>"\`,
  with a version id from \`deployments list\`.
- **Deploy in one step**: \`wrangler deploy\` builds, uploads and publishes at
  once, skipping review. Use it only for a Worker's first deploy, which also
  creates the Worker, or when the user asks for exactly that. On an existing
  Worker it also re-applies the addresses in the configuration: with no
  \`routes\` and no \`"workers_dev": false\`, it turns the workers.dev address
  back on.
- **Change addresses** (routes, custom domains, workers.dev, preview URLs):
  edit the configuration, show \`wrangler triggers deploy --dry-run
  --show-diff\`, and run it without \`--dry-run\` only after a yes.
  \`versions deploy\` never changes addresses.

## Safety

- Reading (\`whoami\`, \`deployments list\`, \`versions list\` / \`view\`) is safe.
- Anything that changes what visitors see needs the user's explicit
  confirmation first, with the exact command, account and Worker: \`deploy\`,
  \`versions deploy\`, \`rollback\`, \`delete\`, routes and custom domains,
  \`triggers deploy\`, and secrets (\`secret put\` / \`secret delete\`).
- An uploaded version is public at its preview address unless the Worker is
  behind Cloudflare Access. Agree on who may see it before uploading anything
  confidential.
- Never add \`--temporary\`: it publishes to a throwaway Cloudflare account
  that is not the customer's, where nobody can manage or remove it.
- Never print secret values or the token into chat.
CLOUDFLARE_SKILL
echo CLOUDFLARE_SKILLS_OK
`,
      successMarker: "CLOUDFLARE_SKILLS_OK",
      stageMarkers: [{ marker: "CLOUDFLARE_CLI_OK", stage: "install" }],
      failureMarkers: [
        {
          marker: "NO_NPM",
          message: "npm is not available on this agent computer.",
        },
        {
          marker: "CLOUDFLARE_CLI_INSTALL_FAILED",
          message: "npm could not install the Cloudflare CLI.",
        },
        {
          marker: "CLOUDFLARE_CLI_BINARY_MISSING",
          message: "The Cloudflare CLI package did not provide a `wrangler` command.",
        },
        {
          marker: "CLOUDFLARE_CLI_VERIFY_FAILED",
          message: "The installed Cloudflare CLI failed to run; the previous version was kept.",
        },
      ],
      postInstall: installCloudflarePostInstall,
      uninstallScript: `set -uo pipefail
ROOT="\${MASTRA_ROOT:-/home/mastra}"
rm -f "$ROOT/bin/wrangler"
rm -rf "$ROOT/opt/cloudflare-cli" "$ROOT/opt/cloudflare-cli.next" "$ROOT/opt/cloudflare-cli.old"
# Exactly the bundled skill folder, so a user's own cloudflare-* skill survives.
if [ -d "$ROOT/skills" ]; then
  rm -rf "$ROOT/skills/cloudflare-cli"
fi
echo CLOUDFLARE_UNINSTALL_OK
`,
      uninstallSuccessMarker: "CLOUDFLARE_UNINSTALL_OK",
      postUninstall: uninstallCloudflarePostUninstall,
    },
    runtimeAllowDomains: ["api.cloudflare.com", "dash.cloudflare.com", "*.workers.dev"],
    version: {
      command: "wrangler --version",
      latest: { kind: "npm", package: "wrangler" },
    },
    status: "available",
    cli: true,
  },
  {
    key: "claude-code",
    label: "Claude Code CLI",
    description:
      "Claude Code (`claude`) — Anthropic's coding-agent CLI for building scripts, automations and small tools in the agent computer; it runs on the Claude subscription connected on the agent's page.",
    size: "~200 MB",
    duration: "~90s",
    install: {
      kind: "script",
      detectCommand: 'PATH="${MASTRA_ROOT:-/home/mastra}/bin:$PATH" command -v claude',
      detectLabel: "claude",
      // The auto-created specialist is optional (the install dialog lets the
      // user opt out), so it is NOT a detection requirement: "installed" means
      // the `claude` wrapper is present.
      installScript: `set -uo pipefail
ROOT="\${MASTRA_ROOT:-/home/mastra}"
mkdir -p "$ROOT/bin" "$ROOT/opt"
export PATH="$ROOT/bin:$PATH"

echo CLAUDE_CODE_INSTALL_START

# Always the latest release; Settings → CLI updates by running this again. The
# previous copy is kept until the new one passes the checks below, so a broken
# release never replaces a working one. The npm package resolves the right
# per-platform native binary via optionalDependencies and wires it in its
# postinstall.
PREFIX="$ROOT/opt/claude-code"
PREV="$ROOT/opt/claude-code.prev"
restore() { rm -rf "$PREFIX"; if [ -d "$PREV" ]; then mv "$PREV" "$PREFIX"; fi; }

rm -rf "$PREV"
if [ -d "$PREFIX" ]; then mv "$PREFIX" "$PREV"; fi
mkdir -p "$PREFIX"
if ! npm install --prefix "$PREFIX" --no-audit --no-fund --loglevel=error \\
  "@anthropic-ai/claude-code@latest"; then
  restore; echo CLAUDE_CODE_DOWNLOAD_FAILED; exit 0
fi
BIN="$PREFIX/node_modules/.bin/claude"
if [ ! -x "$BIN" ]; then restore; echo CLAUDE_CODE_BINARY_MISSING; exit 0; fi
if ! DISABLE_AUTOUPDATER=1 "$BIN" --version >/dev/null 2>&1; then
  restore; echo CLAUDE_CODE_VERIFY_FAILED; exit 0
fi
# The wrapper below signs each agent in through CLAUDE_CONFIG_DIR and
# CLAUDE_CODE_OAUTH_TOKEN. Check this release still reads both; \`auth status\`
# answers offline and doesn't validate the token.
PROBE="$(mktemp -d)"
AUTH_STATUS="$(CLAUDE_CONFIG_DIR="$PROBE" CLAUDE_CODE_OAUTH_TOKEN=agent-os-probe \\
  DISABLE_AUTOUPDATER=1 CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \\
  "$BIN" auth status 2>/dev/null)"
rm -rf "$PROBE"
if ! printf '%s' "$AUTH_STATUS" | grep -Eq '"authMethod": *"oauth_token"'; then
  restore; echo CLAUDE_CODE_CONTRACT_FAILED; exit 0
fi
# Agents start it as \`claude -p\`, which \`auth status\` says nothing about:
# check a print run still signs in with that token too (why and how:
# CLAUDE_CODE_PRINT_RUN_CHECK in runtime-tools-cli-helpers.ts).
${CLAUDE_CODE_PRINT_RUN_CHECK}
if ! claude_print_run_signs_in "$BIN"; then
  restore; echo CLAUDE_CODE_CONTRACT_FAILED; exit 0
fi
rm -rf "$PREV"
echo CLAUDE_CODE_DOWNLOADED

# The real CLI lives under opt/; \`claude\` is a wrapper that scopes config +
# credential to the calling agent (FUNFO_CLAUDE_HOME, injected per agent by
# the sandbox env) and blocks runs with no sign-in so agents get an actionable
# message instead of an interactive login prompt. Agent commands on a current
# agent computer reach the same rules through the image's own front
# (apps/mastra-runtime/shims/claude), which comes first on their PATH; keep
# the two in step.
cat > "$ROOT/bin/claude" <<'CLAUDE_WRAPPER'
#!/bin/sh
# Agent OS wrapper for the Claude Code CLI. An agent signs in one of two ways:
# the token pasted on its Claude Code card (the claude_code_pull_token tool
# writes it to the token file), or Claude Code's own sign-in made on this agent
# computer from that card, which Claude Code keeps in its config dir.
set -eu
SELF_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -n "\${FUNFO_CLAUDE_HOME:-}" ]; then
  export CLAUDE_CONFIG_DIR="$FUNFO_CLAUDE_HOME/config"
  TOKEN_FILE="$FUNFO_CLAUDE_HOME/token"
  if [ -f "$TOKEN_FILE" ]; then
    CLAUDE_CODE_OAUTH_TOKEN="$(cat "$TOKEN_FILE")"
    export CLAUDE_CODE_OAUTH_TOKEN
  elif [ ! -f "$CLAUDE_CONFIG_DIR/.credentials.json" ]; then
    echo "claude: Claude Code is not connected for this agent. Call the claude_code_pull_token tool first; if it reports no connection, the user connects from the Claude Code card on this agent's page." >&2
    exit 1
  fi
fi
export DISABLE_AUTOUPDATER=1
export CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
# Background work of a print run gets 3 hours, not 10 minutes (shims/claude says why).
export CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS="\${CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS:-10800000}"
exec "$SELF_DIR/../opt/claude-code/node_modules/.bin/claude" "$@"
CLAUDE_WRAPPER
chmod +x "$ROOT/bin/claude"
echo CLAUDE_CODE_OK
`,
      successMarker: "CLAUDE_CODE_OK",
      stageMarkers: [{ marker: "CLAUDE_CODE_DOWNLOADED", stage: "install" }],
      failureMarkers: [
        {
          marker: "CLAUDE_CODE_DOWNLOAD_FAILED",
          message: "Failed to install the Claude Code CLI from the npm registry.",
        },
        {
          marker: "CLAUDE_CODE_BINARY_MISSING",
          message: "The Claude Code npm package did not produce a `claude` binary.",
        },
        {
          marker: "CLAUDE_CODE_VERIFY_FAILED",
          message: "The installed Claude Code CLI failed verification.",
        },
        {
          marker: "CLAUDE_CODE_CONTRACT_FAILED",
          message:
            "This Claude Code release no longer accepts the sign-in Agent OS gives agents, so nothing was changed.",
        },
      ],
      postInstall: installClaudeCodePostInstall,
      uninstallScript: `set -uo pipefail
ROOT="\${MASTRA_ROOT:-/home/mastra}"
rm -f "$ROOT/bin/claude"
rm -rf "$ROOT/opt/claude-code" "$ROOT/opt/claude-code.prev"
echo CLAUDE_CODE_UNINSTALL_OK
`,
      uninstallSuccessMarker: "CLAUDE_CODE_UNINSTALL_OK",
      postUninstall: uninstallClaudeCodePostUninstall,
    },
    // The CLI and its per-platform native binary come from the npm registry.
    extraAllowDomains: ["registry.npmjs.org"],
    // Hosts the installed `claude` CLI talks to at runtime: inference +
    // subscription auth go to api.anthropic.com; claude.ai serves account
    // endpoints for subscription tokens. Telemetry/error hosts are disabled
    // by the wrapper (CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1).
    runtimeAllowDomains: ["api.anthropic.com", "claude.ai"],
    version: {
      command: "claude --version",
      latest: { kind: "npm", package: "@anthropic-ai/claude-code" },
    },
    status: "available",
    cli: true,
  },
  {
    key: "codex",
    label: "Codex CLI",
    description:
      "Codex (`codex`) — OpenAI's coding-agent CLI for building scripts, automations and small tools, built into every agent computer; it runs on the ChatGPT subscription connected in Settings. Updating installs the latest release on the agent computer, where it takes the place of the built-in copy.",
    size: "~440 MB",
    duration: "~90s",
    install: {
      kind: "script",
      detectCommand: 'PATH="${MASTRA_ROOT:-/home/mastra}/bin:$PATH" command -v codex',
      detectLabel: "codex",
      // The auto-created specialist is optional (the install dialog lets the
      // user opt out), so it is NOT a detection requirement: "installed" means
      // the `codex` wrapper is present.
      installScript: CODEX_INSTALL_SCRIPT,
      successMarker: "CODEX_OK",
      stageMarkers: [{ marker: "CODEX_DOWNLOADED", stage: "install" }],
      failureMarkers: [
        {
          marker: "CODEX_DOWNLOAD_FAILED",
          message: "Failed to install the Codex CLI from the npm registry.",
        },
        {
          marker: "CODEX_BINARY_MISSING",
          message: "The Codex npm package did not produce a `codex` binary.",
        },
        {
          marker: "CODEX_VERIFY_FAILED",
          message: "The installed Codex CLI failed verification.",
        },
        {
          marker: "CODEX_CONTRACT_FAILED",
          message:
            "This Codex release no longer accepts the sign-in Agent OS gives agents, so nothing was changed.",
        },
      ],
      postInstall: installCodexPostInstall,
    },
    // The CLI and its per-platform native binary come from the npm registry.
    extraAllowDomains: ["registry.npmjs.org"],
    // Hosts the installed `codex` CLI talks to at runtime: inference on the
    // ChatGPT-subscription lane goes to chatgpt.com (backend-api/codex);
    // auth.openai.com is the token endpoint its (sentinel) self-refresh hits;
    // api.openai.com is the API-key lane, allow-listed defensively.
    runtimeAllowDomains: ["chatgpt.com", "auth.openai.com", "api.openai.com"],
    version: {
      command: "codex --version",
      latest: { kind: "npm", package: "@openai/codex" },
    },
    status: "available",
    cli: true,
  },
  {
    key: "gbp",
    label: "Google Business Profile (Reviews)",
    description:
      "Read and reply to your Google reviews. Creates the Reviews Specialist agent; the Google account is connected later inside the agent via a one-time scan.",
    // LEGACY: the Reviews specialist is now `instant`-provisioned (the gbp_*
    // tools ship in the runtime image; the install only ever wrote an
    // activation marker), so nothing surfaces a fresh install of this entry
    // anymore. It stays registered so tenants that installed it can still
    // uninstall (which tears down the managed agent via postUninstall).
    size: "No download",
    duration: "~15s",
    install: {
      kind: "script",
      // There is no binary to detect (the tools are baked into the image), so
      // detect on an activation marker the install writes to the volume (and
      // uninstall removes) — the same approach the Browser integration uses.
      detectCommand:
        'test -f "${MASTRA_ROOT:-/home/mastra}/.gbp/.installed"',
      detectLabel: "Google Business Profile activation",
      installScript: [
        'mkdir -p "${MASTRA_ROOT:-/home/mastra}/.gbp"',
        'touch "${MASTRA_ROOT:-/home/mastra}/.gbp/.installed"',
        "echo GBP_OK",
      ].join("\n"),
      successMarker: "GBP_OK",
      // Creates the managed Reviews Specialist agent (opt-out via createAgent).
      postInstall: installGbpPostInstall,
      uninstallScript: [
        'rm -f "${MASTRA_ROOT:-/home/mastra}/.gbp/.installed"',
        "echo GBP_UNINSTALL_OK",
      ].join("\n"),
      uninstallSuccessMarker: "GBP_UNINSTALL_OK",
      postUninstall: uninstallGbpPostUninstall,
    },
    // Hosts the gbp_* tools reach at runtime: Google's OAuth device-flow +
    // token endpoints, the device verification page, and the Business Profile
    // APIs (account management, business information, and the legacy v4 host
    // that still serves reviews).
    runtimeAllowDomains: [
      "oauth2.googleapis.com",
      "www.googleapis.com",
      "accounts.google.com",
      "www.google.com",
      "google.com",
      "mybusiness.googleapis.com",
      "mybusinessaccountmanagement.googleapis.com",
      "mybusinessbusinessinformation.googleapis.com",
    ],
    status: "available",
    cli: false,
  },
  {
    key: "browser",
    label: "Browser",
    description:
      "Let agents drive a real web browser — navigate sites, fill forms, sign in, and screenshot pages. Sign-in sessions persist between runs. While installed, this agent computer runs on a larger runtime so the browser has room.",
    // Nothing is downloaded — the browser ships in the runtime image. The cost
    // is the larger compute plan it runs on, billed only while the runtime is awake.
    size: "Larger runtime",
    duration: "~60s",
    install: {
      kind: "script",
      // Chromium ships in EVERY runtime image, so we must NOT detect on its
      // presence — that would report the integration "installed" on every
      // tenant. The real install state is an activation marker the install
      // writes to the volume (and uninstall removes); detect on that.
      detectCommand:
        'test -f "${MASTRA_ROOT:-/home/mastra}/.browser/.installed"',
      detectLabel: "browser activation",
      // Verify Chromium is actually in this image (block activation on an older,
      // pre-browser image), then write the activation marker on the volume so it
      // survives scale-to-zero / image re-pulls. The compute-plan bump happens
      // in postInstall.
      installScript: [
        'if [ ! -d "${PLAYWRIGHT_BROWSERS_PATH:-/ms-playwright}" ]; then',
        '  echo "BROWSER_MISSING: this runtime image has no browser — update the runtime to the latest image first" >&2',
        "  exit 1",
        "fi",
        'mkdir -p "${MASTRA_ROOT:-/home/mastra}/.browser"',
        'touch "${MASTRA_ROOT:-/home/mastra}/.browser/.installed"',
        "echo BROWSER_OK",
      ].join("\n"),
      successMarker: "BROWSER_OK",
      failureMarkers: [
        {
          marker: "BROWSER_MISSING",
          message:
            "This agent computer's runtime doesn't include the browser yet. Update the runtime to the latest image, then install Browser.",
        },
      ],
      // Bumps the tenant to the provider's larger browser plan.
      postInstall: installBrowserPostInstall,
      // Remove the activation marker; postUninstall reverts the compute plan.
      uninstallScript: [
        'rm -f "${MASTRA_ROOT:-/home/mastra}/.browser/.installed"',
        "echo BROWSER_UNINSTALL_OK",
      ].join("\n"),
      uninstallSuccessMarker: "BROWSER_UNINSTALL_OK",
      postUninstall: uninstallBrowserPostUninstall,
    },
    status: "available",
    cli: false,
  },
];

export function getRuntimeTool(key: string): RuntimeToolDefinition | null {
  return RUNTIME_TOOL_CATALOG.find((tool) => tool.key === key) ?? null;
}

/** Result of inspecting a runtime for the install state of a tool. */
export type RuntimeToolStatus = {
  key: RuntimeToolKey;
  installed: boolean;
  /** Required packages or runtime artifacts that are not currently installed. */
  missingPackages: string[];
  /** Installed CLI version, for tools with a `version` command; null when unknown. */
  version: string | null;
};

/**
 * Probe the runtime for the install state of every tool in the catalog. Apt
 * tools share one `dpkg-query` call; script tools share one shell probe that
 * runs their per-tool detect commands. Runtime-side artifacts (currently the
 * auto-created Lark agent) are checked through the runtime admin API when a
 * tenant id is provided.
 */
export async function getRuntimeToolStatuses(
  runtimeLabel: string,
  options: { tenantId?: string; toolKey?: RuntimeToolKey } = {},
): Promise<RuntimeToolStatus[]> {
  const tools = options.toolKey
    ? RUNTIME_TOOL_CATALOG.filter((tool) => tool.key === options.toolKey)
    : RUNTIME_TOOL_CATALOG;
  const aptTools = tools.filter((tool) => tool.install.kind === "apt");
  const scriptTools = tools.filter(
    (tool) => tool.install.kind === "script",
  );
  const allPackages = Array.from(
    new Set(aptTools.flatMap((tool) => aptPackagesForTool(tool))),
  );

  const installedPackages = new Set<string>();
  if (allPackages.length > 0) {
    // `dpkg-query -W -f='${Package} ${Status}\n'` prints one line per package
    // we ask about, or an error line on stderr for missing packages. We
    // suppress stderr (it gets very noisy when most packages are absent) and
    // parse stdout; anything not in the output is treated as missing.
    const packagesArg = allPackages.map((p) => `'${p.replace(/'/g, "'\\''")}'`).join(" ");
    const script = `set -uo pipefail
if ! command -v dpkg-query >/dev/null 2>&1; then
  echo NO_DPKG
  exit 0
fi
dpkg-query -W -f='\${Package} \${Status}\\n' ${packagesArg} 2>/dev/null || true
echo DETECT_DONE
`;
    const { stdout } = await execRuntimeCommand(runtimeLabel, script, options);

    for (const line of stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed === "DETECT_DONE" || trimmed === "NO_DPKG") continue;
      const match = trimmed.match(
        /^(\S+)\s+install ok installed$/,
      );
      if (match) installedPackages.add(match[1]);
    }
  }

  const installedScripts = new Set<RuntimeToolKey>();
  const versions = new Map<RuntimeToolKey, string>();
  if (scriptTools.length > 0) {
    // Each installed CLI's `--version` runs in the background so the slow
    // ones (sf) don't add up; the output is parsed here, not on the box.
    const script = scriptToolDetectScript(
      scriptTools.flatMap((tool) =>
        tool.install.kind === "script"
          ? [{ key: tool.key, detectCommand: tool.install.detectCommand, versionCommand: tool.version?.command }]
          : [],
      ),
    );
    const { stdout } = await execRuntimeCommand(runtimeLabel, script, options);
    for (const line of stdout.split(/\r?\n/)) {
      const match = line.trim().match(/^SCRIPT_DETECT_OK\s+(\S+)$/);
      if (match) installedScripts.add(match[1] as RuntimeToolKey);
      const versionLine = line.trim().match(/^SCRIPT_VERSION\s+(\S+)\s*(.*)$/);
      const version = versionLine ? parseCliVersion(versionLine[2]) : null;
      if (versionLine && version) versions.set(versionLine[1] as RuntimeToolKey, version);
    }
  }

  const existingAgents = await loadAgentNamesForVerification(
    options.tenantId,
    scriptTools,
  );

  return tools.map((tool) => {
    const missing = missingRuntimeToolRequirements(
      tool,
      installedPackages,
      installedScripts,
      existingAgents,
    );
    const installed = runtimeToolRequiredItems(tool).length > 0 && missing.length === 0;
    return {
      key: tool.key,
      installed,
      missingPackages: missing,
      version: installed ? versions.get(tool.key) ?? null : null,
    };
  });
}

export type InstallStage =
  | "detect"
  | "allow-network"
  | "download"
  | "install"
  | "import-skills"
  | "create-agent"
  | "verify"
  | "done";

export const INSTALL_STAGES_ORDER: readonly InstallStage[] = [
  "detect",
  "allow-network",
  "download",
  "install",
  "import-skills",
  "create-agent",
  "verify",
  "done",
] as const;

/**
 * Install the apt packages backing the given tool on the agent computer. Streams
 * stage transitions through `onStage` (the SSE route forwards these to the
 * UI). Idempotent: if every package is already installed, returns the
 * "already installed" short-circuit early without touching apt or the
 * network policy.
 *
 * Throws on apt failure. The caller is responsible for surfacing the error
 * to the UI; we don't mutate any tenant state on failure beyond what apt
 * itself touches.
 */
export async function installRuntimeTool(
  runtimeLabel: string,
  toolKey: RuntimeToolKey,
  onStage: (stage: InstallStage) => void,
  options: {
    tenantId?: string;
    createAgent?: boolean;
    /** Opt in to the Browser install's compute-plan upgrade. Default false. */
    upgradePlan?: boolean;
    locale?: Locale;
    ownerUserId?: string;
    /**
     * Refuse to install anything: proceed only when the tool is already
     * detected on the runtime (running just the per-member post-install).
     * Set for non-admin callers — installing the shared binary is an
     * owner/admin action, but adding a specialist on top of an installed
     * tool is open to every member.
     */
    requireInstalled?: boolean;
    /**
     * Reinstall a tool that is already on the runtime, which takes its latest
     * release (Settings → CLI's Update). Re-imports the tool's skills but never
     * seeds an agent. Owner/admin only, like a fresh install.
     */
    update?: boolean;
  } = {},
): Promise<{
  alreadyInstalled: boolean;
  /** Version before the call (null when it wasn't installed or is unreadable). */
  previousVersion: string | null;
  /** Version after the call, from the verify probe. */
  version: string | null;
}> {
  const tool = getRuntimeTool(toolKey);
  if (!tool) {
    throw new Error(`Unknown runtime tool key: ${toolKey}`);
  }
  if (tool.status !== "available") {
    throw new Error(`Runtime tool "${toolKey}" is not yet available for install.`);
  }
  onStage("detect");
  const statuses = await getRuntimeToolStatuses(runtimeLabel, {
    tenantId: options.tenantId,
  });
  const status = statuses.find((s) => s.key === toolKey);
  await requireExecCapableRuntime(options.tenantId);

  // The tool's BINARY is workspace-level shared infra, but the agent a
  // post-install seeds is PER-MEMBER. So when the binary is already present we
  // still run the post-install — that ensures the CALLER's own specialist agent
  // (a second member adding the same tool reuses the shared binary but gets
  // their own private agent + own CLI login).
  if (options.update) {
    if (options.requireInstalled) {
      throw new Error("Only an agent computer owner or admin can update CLI tools.");
    }
    if (tool.install.kind !== "script" || !tool.version) {
      throw new Error(`"${tool.label}" can't be updated from here.`);
    }
    if (!status?.installed) {
      throw new Error(`"${tool.label}" is not installed in this agent computer.`);
    }
  } else if (status && status.installed) {
    await runPostInstall(tool, runtimeLabel, onStage, options);
    onStage("done");
    return { alreadyInstalled: true, previousVersion: status.version, version: status.version };
  }
  if (options.requireInstalled) {
    throw new Error(
      `"${tool.label}" is not installed in this agent computer yet — ask an agent computer owner or admin to install it first.`,
    );
  }

  onStage("allow-network");

  const installBody = async () => {
    if (tool.install.kind === "apt") {
      await installAptRuntimeTool(tool, runtimeLabel, onStage, options);
      return;
    }
    await installScriptRuntimeTool(tool, runtimeLabel, onStage, options);
  };

  await installBody();

  onStage("verify");
  const verifyStatuses = await getRuntimeToolStatuses(runtimeLabel, {
    tenantId: options.tenantId,
  });
  const verified = verifyStatuses.find((s) => s.key === toolKey);
  if (!verified || !verified.installed) {
    throw new Error(
      verified
        ? `Install reported success but requirements are still missing: ${verified.missingPackages.join(", ")}`
        : `Install reported success but tool "${toolKey}" was not found after verification.`,
    );
  }

  // Binary verified — now seed the caller's own (per-member) agent. An update
  // only refreshes the skills the post-install imports.
  await runPostInstall(
    tool,
    runtimeLabel,
    onStage,
    options.update ? { ...options, createAgent: false } : options,
  );

  onStage("done");
  return {
    alreadyInstalled: false,
    previousVersion: status?.version ?? null,
    version: verified.version,
  };
}

/**
 * Run a script tool's `postInstall` hook, which seeds the caller's per-member
 * specialist agent (Lark/Reviews/Browser). Extracted so it runs on BOTH the
 * fresh-install path and the "binary already present" path — the binary is
 * shared, but each member still needs their own agent. No-op for apt tools and
 * for tools without a post-install hook.
 */
async function runPostInstall(
  tool: RuntimeToolDefinition,
  runtimeLabel: string,
  onStage: (stage: InstallStage) => void,
  options: {
    tenantId?: string;
    createAgent?: boolean;
    upgradePlan?: boolean;
    locale?: Locale;
    ownerUserId?: string;
  },
): Promise<void> {
  if (tool.install.kind !== "script" || !tool.install.postInstall) return;
  if (!options.tenantId) {
    throw new Error(`Runtime tool "${tool.key}" requires a tenant id for post-install.`);
  }
  await tool.install.postInstall({
    tenantId: options.tenantId,
    runtimeLabel,
    tool,
    onStage,
    createAgent: options.createAgent ?? true,
    // Opt-in, never inferred: see `upgradePlan` on RuntimeToolInstallContext.
    upgradePlan: options.upgradePlan === true,
    locale: options.locale ?? DEFAULT_LOCALE,
    ownerUserId: options.ownerUserId,
  });
}

/**
 * Tear down a previously-installed runtime tool. Reverses what
 * {@link installRuntimeTool} did: removes apt packages or the installed
 * binary/skills, runs any runtime-side cleanup (e.g. archiving the Lark
 * agent), and drops the persistent egress hosts the install added.
 *
 * Idempotent: if the tool isn't currently detected as installed we still run
 * the cleanup (so partial installs get tidied up) and report
 * `alreadyUninstalled: true`. Throws if the tool is still detected as
 * installed after the cleanup runs.
 */
export async function uninstallRuntimeTool(
  runtimeLabel: string,
  toolKey: RuntimeToolKey,
  options: { tenantId?: string } = {},
): Promise<{ alreadyUninstalled: boolean }> {
  const tool = getRuntimeTool(toolKey);
  if (!tool) {
    throw new Error(`Unknown runtime tool key: ${toolKey}`);
  }
  if (!runtimeToolSupportsUninstall(tool)) {
    throw new Error(`Runtime tool "${toolKey}" cannot be uninstalled.`);
  }

  const before = await getRuntimeToolStatuses(runtimeLabel, {
    tenantId: options.tenantId,
  });
  const wasInstalled = before.find((s) => s.key === toolKey)?.installed ?? false;
  await requireExecCapableRuntime(options.tenantId);

  if (tool.install.kind === "apt") {
    await uninstallAptRuntimeTool(tool, runtimeLabel, options);
  } else {
    await uninstallScriptRuntimeTool(tool, runtimeLabel, options);
  }

  const after = await getRuntimeToolStatuses(runtimeLabel, {
    tenantId: options.tenantId,
  });
  const stillInstalled = after.find((s) => s.key === toolKey);
  if (stillInstalled && stillInstalled.installed) {
    throw new Error(
      `Uninstall ran but "${toolKey}" is still detected as installed.`,
    );
  }

  return { alreadyUninstalled: !wasInstalled };
}

async function uninstallAptRuntimeTool(
  tool: RuntimeToolDefinition,
  runtimeLabel: string,
  options: { tenantId?: string },
): Promise<void> {
  if (tool.install.kind !== "apt") return;
  const packagesArg = tool.install.packages
    .map((p) => `'${p.replace(/'/g, "'\\''")}'`)
    .join(" ");
  const script = `set -uo pipefail
export DEBIAN_FRONTEND=noninteractive
if ! command -v apt-get >/dev/null 2>&1; then
  echo NO_APT
  exit 0
fi
RUN_AS=""
if command -v sudo >/dev/null 2>&1; then RUN_AS="sudo"; fi
echo APT_REMOVE_START
if ! $RUN_AS apt-get remove -y ${packagesArg} 2>&1; then
  echo APT_REMOVE_FAILED
  exit 0
fi
$RUN_AS apt-get autoremove -y 2>&1 || true
echo APT_REMOVE_OK
`;
  const { stdout } = await execRuntimeCommand(runtimeLabel, script, options);
  if (stdout.includes("NO_APT")) {
    throw new Error("apt-get is not available on this runtime image.");
  }
  if (stdout.includes("APT_REMOVE_FAILED")) {
    throw new Error(`apt-get remove failed. Tail: ${tailLines(stdout, 20)}`);
  }
  if (!stdout.includes("APT_REMOVE_OK")) {
    throw new Error(
      `Uninstall script did not finish cleanly. Tail: ${tailLines(stdout, 20)}`,
    );
  }
}

async function uninstallScriptRuntimeTool(
  tool: RuntimeToolDefinition,
  runtimeLabel: string,
  options: { tenantId?: string },
): Promise<void> {
  if (tool.install.kind !== "script" || !tool.install.uninstallScript) return;
  const { stdout } = await execRuntimeCommand(runtimeLabel, tool.install.uninstallScript, options);

  for (const failure of tool.install.uninstallFailureMarkers ?? []) {
    if (stdout.includes(failure.marker)) {
      throw new Error(`${failure.message} Tail: ${tailLines(stdout, 20)}`);
    }
  }
  if (
    tool.install.uninstallSuccessMarker &&
    !stdout.includes(tool.install.uninstallSuccessMarker)
  ) {
    throw new Error(
      `Uninstall script did not finish cleanly. Tail: ${tailLines(stdout, 20)}`,
    );
  }

  if (tool.install.postUninstall) {
    if (!options.tenantId) {
      throw new Error(
        `Runtime tool "${tool.key}" requires a tenant id for post-uninstall.`,
      );
    }
    await tool.install.postUninstall({
      tenantId: options.tenantId,
      runtimeLabel,
      tool,
      onStage: () => {},
      // All irrelevant on teardown; the post-uninstall hook ignores them. In
      // particular it does NOT read `upgradePlan`: whether to give a plan back
      // is decided from what the install recorded, not from a flag here.
      createAgent: true,
      upgradePlan: false,
      locale: DEFAULT_LOCALE,
    });
  }
}

export function runtimeToolRequiredItems(tool: RuntimeToolDefinition): string[] {
  if (tool.install.kind === "apt") return tool.install.packages;
  return [
    tool.install.detectLabel,
    ...(tool.install.verifyAgent ? [tool.install.verifyAgent.label] : []),
  ];
}

/**
 * Whether a tool exposes an uninstall path. Apt tools can always be removed
 * (`apt-get remove`); script tools only when they ship an `uninstallScript`.
 * The GET catalog surfaces this so the UI only renders an Uninstall button
 * for tools that can actually be torn down.
 */
export function runtimeToolSupportsUninstall(tool: RuntimeToolDefinition): boolean {
  if (tool.install.kind === "apt") return tool.install.packages.length > 0;
  return Boolean(tool.install.uninstallScript);
}

function aptPackagesForTool(tool: RuntimeToolDefinition): string[] {
  return tool.install.kind === "apt" ? tool.install.packages : [];
}

/**
 * Runtime-tool installs/uninstalls shell out via {@link runtimeExec}, which
 * works on every provider whose driver runs commands (the cloud host's and the
 * Mac app's own agent computer, `local`), but not on a retired provider. Gate
 * here so a stale row from a retired provider fails with a clear message
 * instead of a confusing exec error downstream.
 *
 * `local` was missing from a hand-kept list until 2026-11-24, so in the Mac app every
 * specialist that installs a tool (Codex Ada on connecting a ChatGPT plan,
 * Claude Code Cody, Lark Leo and six more) failed here, with a message that
 * named two providers. The message reaches the person, so it names neither.
 */
async function requireExecCapableRuntime(tenantId?: string): Promise<void> {
  if (!tenantId) {
    throw new Error("Runtime tools require a tenant id for runtime exec.");
  }
  const provider = (await loadTenantRuntime(tenantId)).provider;
  if (!runtimeProviderCan(provider, "exec")) {
    throw new Error(
      "This agent computer was set up in a way that is no longer supported, so tools cannot be installed on it. Create a new agent computer to add this.",
    );
  }
}


async function execRuntimeCommand(
  runtimeLabel: string,
  script: string,
  options: { tenantId?: string } = {},
): Promise<{ stdout: string }> {
  if (!options.tenantId) {
    throw new Error(`Runtime command for ${runtimeLabel} requires a tenant id.`);
  }
  const result = await runtimeExec(options.tenantId, script);
  return { stdout: result.stdout };
}

function missingRuntimeToolRequirements(
  tool: RuntimeToolDefinition,
  installedPackages: Set<string>,
  installedScripts: Set<RuntimeToolKey>,
  existingAgents: Set<string>,
): string[] {
  if (tool.install.kind === "apt") {
    return tool.install.packages.filter((pkg) => !installedPackages.has(pkg));
  }
  const missing: string[] = [];
  if (!installedScripts.has(tool.key)) {
    missing.push(tool.install.detectLabel);
  }
  if (
    tool.install.verifyAgent &&
    !existingAgents.has(tool.install.verifyAgent.slug)
  ) {
    missing.push(tool.install.verifyAgent.label);
  }
  return missing;
}

async function loadAgentNamesForVerification(
  tenantId: string | undefined,
  scriptTools: RuntimeToolDefinition[],
): Promise<Set<string>> {
  const needsAgentVerification = scriptTools.some(
    (tool) => tool.install.kind === "script" && tool.install.verifyAgent,
  );
  if (!needsAgentVerification || !tenantId) return new Set();
  const agents = await loadRuntimeAgents(tenantId, { timeoutMs: 5_000 });
  if (!agents.ok) {
    throw new Error(`Could not verify runtime agents: ${agents.error}`);
  }
  const names = new Set<string>();
  for (const agent of agents.agents) {
    if ((agent.status ?? "published") === "archived") continue;
    names.add(agent.slug);
    if (agent.name) names.add(agent.name.trim().toLowerCase());
  }
  return names;
}

async function installAptRuntimeTool(
  tool: RuntimeToolDefinition,
  runtimeLabel: string,
  onStage: (stage: InstallStage) => void,
  options: { tenantId?: string },
): Promise<void> {
  if (tool.install.kind !== "apt") return;
  onStage("download");
  // We run `apt-get update` and `apt-get install` in a single exec so the
  // index doesn't go stale between the two stages on slow links. The UI gets
  // a synthetic split — `install` is emitted after the script reaches the
  // package install marker.
  const packagesArg = tool.install.packages
    .map((p) => `'${p.replace(/'/g, "'\\''")}'`)
    .join(" ");
  // The script always exits 0 and reports outcome via markers. A non-zero exit
  // would make the provider exec wrapper throw a
  // generic error truncated to the *first* 500 chars — i.e. the apt-get update
  // output — hiding the actual install failure. Exiting 0 lets the marker
  // checks below surface the real error via tailLines() (the *last* lines).
  const script = `set -uo pipefail
export DEBIAN_FRONTEND=noninteractive
if ! command -v apt-get >/dev/null 2>&1; then
  echo NO_APT
  exit 0
fi
RUN_AS=""
if command -v sudo >/dev/null 2>&1; then RUN_AS="sudo"; fi
echo APT_UPDATE_START
if ! $RUN_AS apt-get update -y 2>&1; then
  echo APT_UPDATE_FAILED
  exit 0
fi
echo APT_INSTALL_START
if ! $RUN_AS apt-get install -y --no-install-recommends ${packagesArg} 2>&1; then
  echo APT_INSTALL_FAILED
  exit 0
fi
echo APT_INSTALL_OK
`;
  const { stdout } = await execRuntimeCommand(runtimeLabel, script, options);

  if (stdout.includes("NO_APT")) {
    throw new Error("apt-get is not available on this runtime image.");
  }
  if (stdout.includes("APT_UPDATE_FAILED")) {
    throw new Error(
      `apt-get update failed. Tail: ${tailLines(stdout, 20)}`,
    );
  }
  if (stdout.includes("APT_INSTALL_START")) {
    onStage("install");
  }
  if (stdout.includes("APT_INSTALL_FAILED")) {
    throw new Error(
      `apt-get install failed. Tail: ${tailLines(stdout, 20)}`,
    );
  }
  if (!stdout.includes("APT_INSTALL_OK")) {
    throw new Error(
      `Install script did not finish cleanly. Tail: ${tailLines(stdout, 20)}`,
    );
  }
}

async function installScriptRuntimeTool(
  tool: RuntimeToolDefinition,
  runtimeLabel: string,
  onStage: (stage: InstallStage) => void,
  options: { tenantId?: string; createAgent?: boolean; locale?: Locale; ownerUserId?: string },
): Promise<void> {
  if (tool.install.kind !== "script") return;
  onStage("download");
  const { stdout } = await execRuntimeCommand(runtimeLabel, tool.install.installScript, options);

  for (const failure of tool.install.failureMarkers ?? []) {
    if (stdout.includes(failure.marker)) {
      throw new Error(`${failure.message} Tail: ${tailLines(stdout, 20)}`);
    }
  }
  for (const marker of tool.install.stageMarkers ?? []) {
    if (stdout.includes(marker.marker)) {
      onStage(marker.stage);
    }
  }
  if (!stdout.includes(tool.install.successMarker)) {
    throw new Error(
      `Install script did not finish cleanly. Tail: ${tailLines(stdout, 20)}`,
    );
  }
  // The post-install (per-member agent seeding) is run by `installRuntimeTool`
  // after the binary verifies — and also on the "already installed" path — so it
  // is intentionally NOT invoked here.
}


function tailLines(output: string, count: number): string {
  const lines = output.split(/\r?\n/);
  return lines.slice(-count).join("\n");
}
