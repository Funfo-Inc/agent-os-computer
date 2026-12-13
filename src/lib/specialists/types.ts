// Type-only import — erased at compile time, so no runtime cycle with
// lanes.ts (which imports templates.ts for the fallback derivation).
import type { ConnectionLaneId } from "@/lib/connections/lanes";
import type { Locale } from "@/lib/i18n/locales";

// Specialist templates turn a connectable service/CLI into a predefined
// workspace agent ("the Lark Specialist, generalized"). A template binds an
// agent identity (localized name/description/system prompt) + a preset tool set
// + the connection(s) the agent manages, so "Add to team" instantiates a
// ready-to-use member that the user just has to authorize.

export type SpecialistCopy = {
  name: string;
  description: string;
  instructions: string;
  /**
   * Optional template-shipped agent profile (docs/plans/agent-profile-html.md):
   * a self-contained HTML presentation rendered (sandboxed, no network) on the
   * agent's chat page. Stamped onto the instance at install/update by
   * `ensureSpecialistAgent`. Inline CSS/JS only, ≤64 KB. Locale-parity rule:
   * either every locale of a template ships one, or none do.
   */
  profileHtml?: string;
};

/**
 * A connection the specialist manages from its detail page.
 * - `mcp`: a remote MCP server (DCR one-click), stored in `agent_mcp_servers`
 *   (lane='runtime') and referenced by the agent's `mcp_client_ids`.
 * - `rest`: a first-party REST connection, stored in `tenant_llm_oauth_creds`
 *   and used by an attached first-party tool. `freee` is OAuth (receipts);
 *   `funfo-pos` is credential-paste (the org's POS clientId/secret, verified
 *   synchronously — powers `funfo_pos_daily_sales`).
 */
export type SpecialistConnection =
  | { kind: "mcp"; catalogId: string; summary?: string }
  | { kind: "rest"; provider: "freee" | "funfo-pos"; summary?: string };

/**
 * How "Add to team" provisions the specialist:
 * - `instant`: create the agent inline (plus any pending MCP connection rows),
 *   no runtime install. Auth happens later from the detail page.
 * - `cli`: run the runtime-tool install stream (`toolKey`); the tool's
 *   post-install creates the agent. Used for CLI-backed specialists.
 */
export type SpecialistProvision =
  | { kind: "instant" }
  | { kind: "cli"; toolKey: string };

/**
 * Skills a specialist ships with. The concrete skill ids are imported at
 * install time (e.g. the `lark-*` bundle), so this is a static descriptor for
 * the preview: a short summary (i18n key) plus the surfaces it covers.
 */
export type SpecialistSkills = {
  summary: string;
  areas?: string[];
};

/** One published version of a specialist, newest first, for the update changelog. */
export type SpecialistChangelogEntry = {
  /** Semver this entry describes (e.g. "1.2.0"). */
  version: string;
  /** One-line, user-facing "what changed" (i18n-keyed via t()). */
  summary: string;
};

export type SetupChecklistStep = {
  id: string;
  title: Record<Locale, string>;
  hint: Record<Locale, string>;
};

/** Optional display copy uses dictionary keys, like the template changelog. */
export type DashboardSetupOptions = {
  /** Persisted in Page paths. Keep stable across template renames. Defaults to "setup". */
  namespacePrefix?: string;
  steps?: readonly SetupChecklistStep[];
  heading?: string;
  dashboardTitle?: string;
  dashboardHint?: string;
  note?: string;
};

export type SpecialistSetup = {
  kickoff: Record<Locale, string>;
  projectDashboard?: boolean | DashboardSetupOptions;
};

export type SpecialistTemplate = {
  /** Opens this specialist’s guided setup conversation from its composer. */
  setup?: SpecialistSetup;
  /** Authoritative agent slug; also the hub/template id. */
  slug: string;
  /** First appearance in the Talent pool (YYYY-MM-DD). Preserved across updates and renames. */
  introducedOn: string;
  /** Optional one-line introduction for compact Talent pool listings. */
  catalogIntro?: Record<Locale, string>;
  /**
   * Slugs this template used to ship under, kept resolvable after a rename.
   *
   * Installed instances are stamped with the slug they were provisioned from
   * (`agents.template_id`, and their own agent slug `<slug>-<userHash>`), and
   * nothing rewrites either. Without this list a rename strands them: update
   * detection skips a `template_id` that resolves to no template, the hub reads
   * the renamed card as "not added" and would mint a SECOND agent, and every
   * `/api/agents/specialists/<old-slug>/*` route 404s.
   *
   * With it, `getSpecialistTemplate` still resolves the old id, the hub matches
   * the old instance, and the ordinary update flow migrates the row — the
   * provenance re-stamp writes the NEW slug into `template_id`. The agent's own
   * slug is deliberately left alone, so chat history and memory survive.
   *
   * The one rule when renaming: set `version` ABOVE the retired template's last
   * version, or installs read as already-newer and are never offered the
   * update. (The `blob.ts` identity registries need no alias — they are keyed
   * by template slug and only ever read with one.)
   */
  legacySlugs?: string[];
  /**
   * Semver of this template's shipped config. Bump on any change to the agent's
   * tools/skills/model/prompt so installed instances can detect "update
   * available". An installed agent records the version it was provisioned at
   * (`agents.template_version`); when this moves ahead, the hub offers an update.
   */
  version: string;
  /** Newest-first version history shown in the update affordance. Optional. */
  changelog?: SpecialistChangelogEntry[];
  /** lucide-react icon name for the hub card + detail header. */
  icon: string;
  /**
   * The service's brand mark, a file under `public/logo/`, shown as a small
   * badge on the specialist's avatar in the hub card and preview sheet — "who
   * this teammate works with" at a glance, now that names are personas rather
   * than job titles. Omit for job-named specialists with no product behind
   * them (Browser, Demo Video, Zengin, Screenshot, Deep Research).
   */
  logo?: string;
  /** Short, locale-independent category label (e.g. "Accounting"). */
  category: string;
  model: string;
  /** First-party tool ids attached at creation (MCP tools arrive at runtime). */
  toolNames: string[];
  /**
   * Skill ids attached at creation. Used by specialists whose capability is a
   * built-in default skill already published to every tenant (e.g. `xlsx`),
   * so the `instant` provision can wire it up without a runtime install.
   */
  skillNames?: string[];
  /** Localized identity (name/description/system prompt) per operator locale. */
  copy: Record<Locale, SpecialistCopy>;
  /** Connections surfaced + managed on the agent's detail page. */
  connections: SpecialistConnection[];
  /** Skills the specialist ships with (imported at install), for the preview. */
  skills?: SpecialistSkills;
  /**
   * Runtime secrets the specialist needs to function (e.g. `OPENAI_API_KEY` for
   * the Zengin specialist's `zengin_ocr`). Surfaced as a "Required API key" card
   * in the preview sheet, with set/unset status from `useRuntimeSecretKeys`.
   * `summary` is an i18n key passed through `t()`. `optional: true` marks a
   * backup/enhancement key (e.g. `EXA_API_KEY` for the web-search fallback) —
   * shown as "Optional" rather than an amber "Not set" warning when absent.
   */
  requiredSecrets?: { key: string; summary: string; optional?: boolean }[];
  provision: SpecialistProvision;
  /**
   * Minimum runtime-image version (the `x.y.z` prefix of the image tag,
   * e.g. "0.6.12") this template version needs — set it when a bump ships
   * tool ids or behavior that only exist in newer images. The specialist
   * AUTO-update sweep (src/lib/specialists/auto-update.ts) skips tenants
   * whose deployed image is older, so an auto-applied update never
   * references a tool the tenant's runtime can't resolve. The MANUAL update
   * flow is not gated (an admin choosing to update sees the runtime's own
   * unknown-id rejection). Omit when the bump is copy/config-only.
   */
  minRuntimeVersion?: string;
  /**
   * Connection lanes this specialist's tools use, with optional per-lane
   * scope narrowing (docs/plans/connection-lanes.md). Two jobs:
   *
   * - FALLBACK requirement signal: lane derivation is primarily from the
   *   agent's tool names (`src/lib/connections/lanes.ts`), so custom and
   *   admin-agent-created agents are covered without declaring anything;
   *   this list covers template-seeded rows whose `tool_names` haven't
   *   hydrated yet (the old `requiresOAuth` role).
   * - SCOPE narrowing: `scope` is lane-defined — for `gws` a scope-set name
   *   (`"sheets"` asks only for spreadsheet access instead of the full
   *   Gmail/Calendar/Drive consent; see `GWS_SCOPE_SETS`), for `lark` the
   *   capability-area list (lark-cli `--domain` names, e.g. `["sheets"]`)
   *   granted in the same scan that signs the user in. Resolved
   *   `template_id → slug inference → lane default` everywhere.
   */
  lanes?: SpecialistLaneRef[];
  /** When true the hub shows the card but disables adding (no connection yet). */
  comingSoon?: boolean;
};

export type SpecialistLaneRef = {
  lane: ConnectionLaneId;
  scope?: string | string[];
};
