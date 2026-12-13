import { DRIVE_FILES_LABEL } from "@/components/drive/local-drive";
import type * as React from "react";
import {
  AtSign,
  Cloud,
  Database,
  Gauge,
  ListTree,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import {
  AccountIcon,
  AgentComputerIcon,
  AgentIcon,
  AuditIcon,
  CliIcon,
  ComputerStatusIcon,
  DataRetentionIcon,
  DriveIcon,
  EgressIcon,
  EmbedIcon,
  GroupChatIcon,
  HqIcon,
  InboxIcon,
  KeychainIcon,
  McpIcon,
  MembersIcon,
  ModelIcon,
  NotificationsIcon,
  ProjectsIcon,
  SharedIcon,
  SkillsIcon,
  SpecialistsIcon,
  TasksIcon,
  ToolsIcon,
} from "@/components/icons/emblems";
import { isLocalEdition } from "@/lib/local-edition";

type PinnedConversation = {
  id: string;
  title: string;
  kind?: "dm" | "group";
  runtimeAgentSlug?: string;
  threadAgentSlug?: string;
};

export type ModuleId =
  | "chat"
  | "inbox"
  | "agents"
  | "drive"
  | "projects"
  | "audit"
  | "settings";

/**
 * Where the bare workspace URL lands. Deliberately NOT `navModules[0]` — the
 * rail is ordered for scanning (Inbox first), but opening a workspace should
 * still land on HQ.
 */
export const DEFAULT_MODULE_ID: ModuleId = "chat";

export type NavItem = {
  label: string;
  slug?: string;
  icon: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  href: string;
  badge?: string;
  active?: boolean;
  /**
   * Renders the item dimmed with `aria-disabled` and ignores clicks.
   * Used as a "coming soon" hint for nav items where the destination
   * page hasn't shipped yet but we still want users to know it'll be
   * there. Pair with `badge: "Soon"` for the visual cue.
   */
  disabled?: boolean;
  /**
   * Keeps the item in the nav data (routing keys, URL slugs, and the
   * default-item fallback all keep resolving) but omits it from the
   * sidebar panel and the command palette. Used for routes that are
   * still reachable by URL but no longer surfaced in navigation.
   */
  hidden?: boolean;
};

export type NavSection = {
  title?: string;
  items: NavItem[];
  /** Render the section title as a chevron toggle that collapses its items. */
  collapsible?: boolean;
  /**
   * Render specialist *categories* (from the catalog) as the section's items
   * instead of the static nav items — each opens the catalog filtered to it.
   */
  specialistList?: boolean;
  /**
   * Render the agents whose files the person can open (Drive's agent files),
   * after an "All agents" row that stands for the section's static item.
   */
  agentFilesList?: boolean;
};

export type NavModule = {
  id: ModuleId;
  label: string;
  /**
   * What the phone's bottom tab bar writes under the icon, when `label` is too
   * long for a ~70px tab ("エージェント本部" ran into "プロジェクト"). The
   * full `label` stays the tab's accessible name.
   */
  tabLabel?: string;
  icon: NavItem["icon"];
  sections: NavSection[];
};

export function getItemKey(moduleId: ModuleId, item: NavItem) {
  return `${moduleId}:${item.slug ?? item.label}`;
}

export function getDefaultItemKey(module: NavModule) {
  const items = module.sections.flatMap((section) => section.items);
  const activeItem = items.find((item) => item.active) ?? items[0];
  return activeItem ? getItemKey(module.id, activeItem) : `${module.id}:`;
}

export function getActiveItemLabel(module: NavModule, activeItemKey: string) {
  const items = module.sections.flatMap((section) => section.items);
  const match = items.find(
    (item) => getItemKey(module.id, item) === activeItemKey,
  );
  if (match) return match.label;
  // The activeItemKey may reference a virtual route like
  // `chat:Direct messages` that has no sidebar item — pull the label out of
  // the key directly so downstream consumers (chat subview, breadcrumbs)
  // see a consistent value rather than a misleading first-item fallback.
  const colon = activeItemKey.indexOf(":");
  if (colon !== -1 && colon < activeItemKey.length - 1) {
    return activeItemKey.slice(colon + 1);
  }
  return module.sections[0]?.items[0]?.label ?? module.label;
}

// Rail order is deliberate: Inbox (triage first), HQ, Projects, Drive, then
// the management modules. The workspace-root redirect stays pinned to HQ
// (`DEFAULT_MODULE_ID`) — reordering the rail must not change the landing page.
export const navModules: NavModule[] = [
  {
    id: "inbox",
    label: "Inbox",
    icon: InboxIcon,
    sections: [
      {
        items: [
          {
            // Hidden like the Attention items below: the inbox is just
            // Notifications now, but the `inbox:Overview` routing key stays
            // resolvable for old deep links.
            label: "Overview",
            icon: Gauge,
            href: "#",
            hidden: true,
          },
          {
            // The inbox rail's landing: the notification feed is the inbox.
            label: "Notifications",
            icon: NotificationsIcon,
            href: "#",
            active: true,
          },
          {
            // Hidden in both editions (2026-11-16): the Inbox's column is the
            // list of notifications, and what people share with you arrives
            // there as a notification. The page stays reachable by its old
            // address (`inbox:Shared with you`, `/inbox/shared-with-you`).
            label: "Shared with you",
            icon: SharedIcon,
            href: "#",
            hidden: true,
          },
        ],
      },
      {
        // Both items are `hidden`: the Overview's triage chips are how these
        // surfaces are reached (approvals also ping via "Needs your
        // attention"), so the sidebar group only added noise. They stay in
        // the nav data because the routing keys (`inbox:Waiting on you`,
        // `inbox:Mentions`) and their URL slugs resolve through these items —
        // an all-hidden section renders nothing, title included.
        title: "Attention",
        items: [
          {
            label: "Waiting on you",
            icon: ShieldCheck,
            href: "#",
            hidden: true,
          },
          {
            label: "Mentions",
            icon: AtSign,
            href: "#",
            hidden: true,
          },
        ],
      },
    ],
  },
  {
    id: "chat",
    // The module label doubles as the rail tooltip — it reads "Agent
    // Headquarters" (the module id stays `chat` so routing keys and
    // legacy URLs don't churn).
    label: "Agent Headquarters",
    tabLabel: "HQ",
    icon: HqIcon,
    sections: [
      {
        // HQ has two sidebar sections: Groups and Agents. Organization is an
        // action beside the Agents heading; Feed destinations live under
        // Groups. These hidden items preserve the routes and breadcrumb labels.
        //
        // `Skills` is hidden: the view renders it as a TAB beside Members, so
        // it needs a routing key (`/hq/skills`) but not a sidebar row. It
        // moved here from `/agents/skills` — skills are the team's shared
        // capabilities, so they belong with the team, not in the catalog.
        items: [
          { label: "Organization", slug: "team", icon: ListTree, href: "#", hidden: true },
          { label: "Groups", slug: "feed", icon: GroupChatIcon, href: "#", hidden: true },
          { label: "Project chats", slug: "project-chats", icon: ProjectsIcon, href: "#", hidden: true },
          { label: "Skills", slug: "skills", icon: SkillsIcon, href: "#", hidden: true },
        ],
      },
      {
        // Both Start items are `hidden`: HQ home is what the rail icon
        // lands on anyway, and tasks are moving into Projects. They stay
        // in the nav data because the routing keys (`chat:start-chat`,
        // `chat:agent-tasks`), the `/hq/home` & `/hq/tasks` URL slugs,
        // and the default-item fallback all resolve through these items.
        title: "Start",
        items: [
          {
            // Display label is "Agent Headquarters"; the slug stays the
            // historical `start-chat` so the `chat:start-chat` routing key is
            // stable. The ADDRESS BAR shows `/hq/home` — see the URL
            // serialization maps (moduleUrlSegment / CHAT_URL_SLUGS) below.
            label: "Agent Headquarters",
            slug: "start-chat",
            icon: HqIcon,
            href: "#",
            active: true,
            hidden: true,
          },
          {
            // Every task the person created or is assigned to. The
            // `agent-tasks` slug pins the `chat:agent-tasks` routing key.
            label: "Tasks",
            slug: "agent-tasks",
            icon: TasksIcon,
            href: "#",
            hidden: true,
          },
        ],
      },
      {
        title: "Agent Members",
        items: [],
      },
      // Pinned threads are nested under Agents in ModulePanel; their content
      // is derived from `chat_sessions.pinned_at`
      // and lives in the conversations array, not the static nav data.
    ],
  },
  {
    id: "projects",
    label: "Projects",
    icon: ProjectsIcon,
    sections: [
      {
        title: "Projects",
        items: [{ label: "All projects", slug: "all", icon: ProjectsIcon, href: "#", active: true }],
      },
    ],
  },
  {
    // Talent sits under Projects (moved there 2026-11-14). This array's order
    // is the order of the rail, the phone's bottom bar and the palette's
    // "Go to" rows.
    id: "agents",
    // The module is the HIRING surface — the Talent pool of ready-made
    // specialists — and is named for what you go there to get, in the team
    // metaphor the rest of the product speaks (HQ, your team, specialists
    // with first names). It was "Catalog" while MCP tools and Agent Plugins
    // lived here too; those moved (MCP tools → Settings, Agent Plugins → HQ's
    // Organization view) so the name could be honest. Managing the agents you
    // already have lives in HQ (`/hq/team`). The module id stays `agents` so
    // routing keys and `/agents/*` links don't churn. Locale labels are 人材
    // (ja) / 人才 (zh-CN) — a bare タレント reads as "TV personality".
    label: "Talent",
    icon: AgentIcon,
    sections: [
      {
        // Predefined specialist agents the user can add to their team — each
        // bundles a tuned prompt, preset tools, and the connection it manages
        // (e.g. the freee Specialist). Lives inside the Agents module since
        // adding one creates a managed agent. The slug is `specialists` so the
        // URL reads `/talent/specialists`; the legacy `/agents/catalog` (and the
        // old `/integrations` route) still resolve here via parseShellPath.
        // Renamed "External specialists" → "Talent pool": specialists are
        // ready-made hires. Label-only rename — the `specialists` slug
        // stays, so URLs, item keys, and the legacy redirects keep resolving.
        // `active: true` makes it the module's landing surface: hiring is the
        // module's front door — today its only door. Not `collapsible`: the
        // categories are the module's only navigation, so they always show.
        title: "Talent pool",
        specialistList: true,
        items: [
          { label: "Talent pool", slug: "specialists", icon: SpecialistsIcon, href: "#", active: true },
        ],
      },
    ],
  },
  {
    id: "drive",
    label: "Drive",
    icon: DriveIcon,
    sections: [
      {
        items: [
          { label: DRIVE_FILES_LABEL, slug: "files", icon: isLocalEdition() ? DriveIcon : Cloud, href: "#" },
          { label: "Trash", icon: Trash2, href: "#" },
          // These views live inside the file store. Keep their existing links.
          { label: "Shared with me", icon: Users, href: "#", hidden: true },
          { label: "Storage usage", slug: "Storage", icon: Database, href: "#", hidden: true },
        ],
      },
      {
        // The agents are the nav (`/drive/agent-files/<agent slug>`), so the
        // page spends its whole width on the files. "All agents" is this
        // item: every agent's newest files, and a search across them. The
        // Recent page (newest saved files) was dropped 2026-12-04; Saved
        // files sorts by date, and `/drive/recent` lands here.
        title: "Agent files",
        agentFilesList: true,
        items: [{ label: "Agent files", icon: AgentIcon, href: "#", active: true }],
      },
    ],
  },
  {
    id: "audit",
    label: "Audit",
    icon: AuditIcon,
    sections: [
      {
        items: [
          { label: "Overview", icon: Gauge, href: "#", active: true },
          { label: "Traces", icon: AuditIcon, href: "#" },
          // The full runtime-volume file tree (every agent, every member's
          // folders) — the operator ledger of what agents wrote to disk.
          // The slug pins the pre-rename routing key ("audit:Workspace") and
          // the /audit/workspace URL; the label changed when "workspace"
          // became the tenant's name for the agent computer, so the file
          // tree says what it is instead.
          { label: "Files", slug: "Workspace", icon: DriveIcon, href: "#" },
          { label: "Tools", icon: ToolsIcon, href: "#" },
          { label: "MCP connections", icon: McpIcon, href: "#" },
        ],
      },
    ],
  },
  {
    id: "settings",
    label: "Settings",
    icon: AgentComputerIcon,
    sections: [
      {
        // Manage the agent computer itself: identity, members, status,
        // shared credentials, installed tools and data lifecycle.
        title: "Agent computer",
        items: [
          {
            // Identity and machine state share one overview. Keep the
            // Runtime key/URL so links from agents and older clients work.
            label: "Overview",
            slug: "Runtime",
            icon: ComputerStatusIcon,
            href: "#",
            active: true,
          },
          // Where the agents' models come from: the ChatGPT plan and the
          // model API keys (OpenAI, Anthropic, OpenRouter), and in a local
          // edition Codex and Claude Code as they are set up on the same
          // computer. Every other key stays in Keychain.
          { label: "Providers", icon: ModelIcon, href: "#" },
          // A local edition has one person and nobody to invite: the page
          // does not exist there, and its address opens the overview
          // (VIRTUAL_ITEM_LABELS).
          ...(isLocalEdition() ? [] : [{ label: "Members", icon: MembersIcon, href: "#" }]),
          // Shared credentials: website sign-ins, tool and integration keys,
          // the Google Cloud projects and the default Slack token. Retired
          // secret/settings pages still alias here through VIRTUAL_ITEM_LABELS.
          { label: "Keychain", icon: KeychainIcon, href: "#" },
          // Install tools on the agent computer. Keep the pre-rename routing
          // key and URL for tool-gated cards.
          { label: "CLI", slug: "CLI tools", icon: CliIcon, href: "#" },
          // Retention windows for both of the agent computer's growing stores:
          // the trace hot store (bounded so DuckDB queries stay inside their
          // memory budget) and the per-run event logs (otherwise the biggest
          // thing on the volume), plus what each has archived.
          { label: "Data retention", icon: DataRetentionIcon, href: "#" },
          // Hidden for now: no agent computer can restrict egress yet, so the
          // page only ever says "not available". `/settings/egress-allowlist`
          // still resolves.
          { label: "Egress allowlist", icon: EgressIcon, href: "#", hidden: true },
        ],
      },
      {
        // External tool connections and embedding.
        title: "Connections",
        items: [
          // Shared MCP servers; legacy `/agents/mcp` links canonicalize here.
          { label: "MCP tools", slug: "mcp", icon: McpIcon, href: "#" },
          // Embedding an agent in another site needs a public address, which
          // a local edition does not have: no page there, and its address
          // opens the overview (VIRTUAL_ITEM_LABELS).
          ...(isLocalEdition() ? [] : [{ label: "Embed", icon: EmbedIcon, href: "#" }]),
        ],
      },
      {
        title: "Account",
        items: [
          {
            label: "Account",
            icon: AccountIcon,
            href: "#",
          },
        ],
      },
    ],
  },
];

export function slugify(value: string) {
  return value.toLowerCase().replace(/\s+/g, "-");
}

/**
 * Nav modules visible for a workspace role. Audit exposes every member's
 * agent activity (traces, approvals), so it is owner/admin-only — same rule
 * as the sidebar's Leader group. While the role is still resolving (`null`)
 * Audit stays hidden so members never see it flash in. Deep links to a
 * hidden module still parse; the shell gates the rendered surface.
 */
export function visibleNavModules(
  role: "owner" | "admin" | "member" | null | undefined,
): NavModule[] {
  if (role === "owner" || role === "admin") return navModules;
  return navModules.filter((module) => module.id !== "audit");
}

// --- URL serialization -------------------------------------------------
// The address bar and the internal routing keys are decoupled: module ids and
// item slugs (e.g. `chat`, `start-chat`) are stable keys used all over the
// shell (`chat:start-chat` comparisons, getItemKey, pinned-state), while the
// URL renders through these maps — the chat module surfaces as `/hq`, with
// `/hq/home` (Agent Headquarters), `/hq/tasks`, `/hq/direct-messages`.
// parseShellPath accepts BOTH serializations, so legacy `/chat/start-chat`
// links keep resolving; buildModuleUrl always emits the new one.

// The agents module (id kept for routing keys and old links) reads `/talent` in the
// address bar since the Catalog → Talent rename; `/agents/…` still parses and
// canonicalizeShellPath tidies it.
const MODULE_URL_SEGMENTS: Partial<Record<ModuleId, string>> = { chat: "hq", agents: "talent" };

/** URL slug overrides per chat item slug (routing slug → address-bar slug). */
const CHAT_URL_SLUGS: Record<string, string> = {
  "start-chat": "home",
  "agent-tasks": "tasks",
  // The feed's lanes are groups everywhere people read them (AGENTS.md), and
  // the address bar is read too; the `chat:feed` routing key stays.
  feed: "groups",
};
/** Reverse of CHAT_URL_SLUGS for parsing (address-bar slug → routing slug). */
const CHAT_URL_SLUG_ALIASES: Record<string, string> = {
  home: "start-chat",
  tasks: "agent-tasks",
  groups: "feed",
};

/** The path segment a module renders as in the address bar. */
export function moduleUrlSegment(moduleId: ModuleId): string {
  return MODULE_URL_SEGMENTS[moduleId] ?? moduleId;
}

/**
 * Resolve a leading path segment to a module id. Accepts both the current
 * address-bar segment (`hq`) and the legacy module id (`chat`) so old links
 * keep working. Returns null for segments that aren't a module (e.g. an
 * actual workspace slug).
 */
export function moduleIdFromSegment(segment: string): ModuleId | null {
  for (const [id, urlSegment] of Object.entries(MODULE_URL_SEGMENTS)) {
    if (urlSegment === segment) return id as ModuleId;
  }
  return navModules.some((m) => m.id === segment) ? (segment as ModuleId) : null;
}

export function findItemBySlug(moduleId: ModuleId, slug: string) {
  const m = navModules.find((mod) => mod.id === moduleId);
  if (!m) return null;
  const all = m.sections.flatMap((s) => s.items);
  return all.find((i) => slugify(i.slug ?? i.label) === slug) ?? null;
}

export type ParsedPath = {
  moduleId: ModuleId;
  itemLabel: string | null;
  agentDetailId: string | null;
  taskTicketId: string | null;
  /** `/hq/groups/<channelId>` — the open feed group, when one is in the URL. */
  feedChannelId?: string | null;
  /** `/drive/agent-files/<agent slug>` — the agent whose files are open. */
  fileAgentSlug?: string | null;
  // Projects deep-link fields (optional so existing returns need no change):
  // /projects/<id>/<tab>/<...okfPath>. `projectPath` is the OKF page path, or
  // the collection name when `projectTab` is "tables".
  projectId?: string | null;
  projectTab?:
    | "chats"
    | "overview"
    | "tasks"
    | "pages"
    | "tables"
    | "dashboards"
    | "settings"
    // Legacy tabs kept parseable; the project shell normalizes them
    // (`graph` → Pages' `?view=graph`, `members` → Settings, `widgets`,
    // `apps` and `assets` → Dashboards, `discussion` → Overview with the project channel's
    // dock open).
    | "graph"
    | "members"
    | "widgets"
    | "apps"
    | "assets"
    | "discussion"
    | null;
  projectPath?: string | null;
};

// Some chat routes don't correspond to a visible sidebar item but still need
// a deterministic itemLabel so the chat subview switch lands on the right
// page (e.g. `/chat/direct-messages` should render the conversation pane,
// not bounce back to the default "Start chat" item). Add new entries here
// when introducing more chat-only URL surfaces.
export const VIRTUAL_ITEM_LABELS: Partial<Record<ModuleId, Record<string, string>>> = {
  chat: {
    "direct-messages": "Direct messages",
    // (`/hq/tasks` needs no entry here — CHAT_URL_SLUG_ALIASES maps it back to
    // the real `agent-tasks` item before this table is consulted.)
  },
  drive: { "my-drive": "files", recent: "Agent files" },
  agents: {
    // Compatibility alias: the Specialists surface used to live at
    // `/agents/catalog`. Keep old links resolving to the renamed `specialists`
    // item so its active state + render switch still match.
    catalog: "specialists",
  },
  audit: {
    // Compatibility alias: the skill library used to live at `/audit/skills`
    // before moving to `/agents/skills`. The `audit:Skills` key still renders
    // the library page in the shell's audit branch.
    skills: "Skills",
  },
  settings: {
    // General and Status now share the computer overview. Runtime remains
    // the pinned routing key; accept the visible label as a URL too.
    general: "Runtime",
    overview: "Runtime",
    status: "Runtime",
    // Compatibility aliases: Secrets folded into Keychain, and the ChatGPT
    // subscription and workspace Slack token were standalone pages before
    // folding into Secrets. Old links resolve to the item that holds them now
    // so its active state + render switch still match.
    secrets: "Keychain",
    // The ChatGPT plan is on the Providers page.
    "chatgpt-subscription": "Providers",
    // A local edition has no Members page and no Embed page.
    ...(isLocalEdition() ? { members: "Runtime", embed: "Runtime" } : {}),
    slack: "Keychain",
  },
};

export const TASKS_ITEM_KEY = "chat:agent-tasks";
export const TASKS_CANONICAL_PATH = "/hq/tasks";
export function tasksCanonicalPath(workspaceSlug?: string | null) {
  return workspaceSlug ? `/${workspaceSlug}${TASKS_CANONICAL_PATH}` : TASKS_CANONICAL_PATH;
}

/** Older notifications and bookmarks addressed files at /drive?folder=… or ?object=…. */
export function legacyDriveListingPath(pathname: string, workspaceSlug: string, params: URLSearchParams) {
  const drive = workspaceSlug ? buildModuleUrl(workspaceSlug, "drive") : buildModuleUrl("drive");
  if (pathname.replace(/\/$/, "") === drive && ["folder", "object", "q"].some((key) => params.has(key))) {
    return `${drive}/files`;
  }
  return null;
}

/**
 * Introduction links from before the clone card moved to the agent's chat page
 * read `/agents?introduce=<slug>`. `/agents` is the Talent module now, so they
 * open the chat with that agent instead, where the clone card is.
 */
export function legacyIntroduceUrl(pathname: string, workspaceSlug: string, params: URLSearchParams) {
  const agentSlug = params.get("introduce")?.trim();
  if (!agentSlug) return null;
  const segments = pathname.split("/").filter(Boolean);
  if (workspaceSlug && segments[0] === workspaceSlug) segments.shift();
  if (segments.length !== 1 || moduleIdFromSegment(segments[0]) !== "agents") return null;
  return `${buildModuleUrl(workspaceSlug, "chat", "Direct messages")}?agent=${encodeURIComponent(agentSlug)}`;
}

export function parseShellPath(
  pathname: string,
  workspaceSlug?: string | null,
): ParsedPath {
  let segments = pathname.split("/").filter(Boolean);
  if (workspaceSlug && segments[0] === workspaceSlug) {
    segments = segments.slice(1);
  }
  const defaultResult: ParsedPath = {
    moduleId: navModules[0].id,
    itemLabel: null,
    agentDetailId: null,
    taskTicketId: null,
  };
  if (segments.length === 0) return defaultResult;
  const [head, ...rest] = segments;
  // Back-compat: the standalone Integrations module was folded into the Agents
  // module as the Specialists item, which later moved from `/agents/catalog` to
  // `/agents/specialists`. Land old `/integration(s)/*` and `/agents/catalog`
  // links on the Specialists surface.
  if (head === "integration" || head === "integrations") {
    return {
      moduleId: "agents",
      itemLabel: "specialists",
      agentDetailId: null,
      taskTicketId: null,
    };
  }
  const headModuleId = moduleIdFromSegment(head);
  const match = headModuleId ? navModules.find((m) => m.id === headModuleId) : undefined;
  if (!match) return defaultResult;
  // `/hq/a/<slug>` is the canonical agent-detail path; `/agents/a/<slug>` is
  // the pre-move form, still parsed so old links resolve (canonicalized on
  // landing). Either way the detail renders under HQ — the module id here is
  // what picks the rail.
  if ((match.id === "chat" || match.id === "agents") && rest[0] === "a" && rest[1]) {
    return {
      moduleId: "chat",
      itemLabel: "team",
      agentDetailId: rest[1],
      taskTicketId: null,
    };
  }
  // Agent Plugins is paused. Old HQ and catalog links land on Organization
  // without mounting the plugin UI or fetching the plugin list.
  if ((match.id === "chat" || match.id === "agents") && rest[0] === "plugins") {
    return { moduleId: "chat", itemLabel: "team", agentDetailId: null, taskTicketId: null };
  }
  // MCP tools moved from the catalog to Settings.
  if (match.id === "agents" && rest[0] === "mcp") {
    return { moduleId: "settings", itemLabel: "mcp", agentDetailId: null, taskTicketId: null };
  }
  // Approval policy is informational, not configurable. Keep old links useful
  // by taking people to the inbox where they can act on approval requests.
  if (match.id === "settings" && rest[0] === "approval-policy") {
    return { moduleId: "inbox", itemLabel: "Waiting on you", agentDetailId: null, taskTicketId: null };
  }
  // Normalize the address-bar slug back to the routing slug (`home` →
  // `start-chat`, `tasks` → `agent-tasks`) before item lookup; the raw slug
  // still matches directly, so legacy URLs resolve too.
  const itemSlug =
    rest[0] && match.id === "chat" ? (CHAT_URL_SLUG_ALIASES[rest[0]] ?? rest[0]) : rest[0];
  if (match.id === "chat" && itemSlug === "agent-tasks" && rest[1]) {
    return {
      moduleId: "chat",
      itemLabel: "agent-tasks",
      agentDetailId: null,
      taskTicketId: rest[1],
    };
  }
  if (match.id === "chat" && itemSlug === "feed" && rest[1]) {
    return {
      moduleId: "chat",
      itemLabel: "feed",
      agentDetailId: null,
      taskTicketId: null,
      feedChannelId: rest[1],
    };
  }
  if (match.id === "drive" && itemSlug === "agent-files" && rest[1]) {
    return {
      moduleId: "drive",
      itemLabel: "Agent files",
      agentDetailId: null,
      taskTicketId: null,
      fileAgentSlug: decodeURIComponent(rest[1]),
    };
  }
  if (match.id === "projects" && rest[0] && rest[0] !== "all") {
    const [projectId, tab, ...okf] = rest;
    const tabs = [
      "chats",
      "overview",
      "tasks",
      "pages",
      "tables",
      "dashboards",
      "settings",
      // Legacy: normalized by the project shell, kept here so old links parse.
      "graph",
      "members",
      "widgets",
      "apps",
      "assets",
      "discussion",
    ] as const;
    // No/unknown tab lands on Overview — the project's landing surface.
    const projectTab = (tabs as readonly string[]).includes(tab ?? "")
      ? (tab as (typeof tabs)[number])
      : "overview";
    return {
      moduleId: "projects",
      itemLabel: null,
      agentDetailId: null,
      taskTicketId: null,
      projectId,
      projectTab,
      projectPath: okf.length ? okf.map((s) => decodeURIComponent(s)).join("/") : null,
    };
  }
  if (rest.length > 0) {
    const item = findItemBySlug(match.id, itemSlug);
    const virtualLabel = VIRTUAL_ITEM_LABELS[match.id]?.[itemSlug] ?? null;
    return {
      moduleId: match.id,
      // Use the stable key (slug ?? label) so `activeItemKey` lines up
      // with `getItemKey()` regardless of any user-visible rename.
      itemLabel: item ? item.slug ?? item.label : virtualLabel,
      agentDetailId: null,
      taskTicketId: null,
    };
  }
  return {
    moduleId: match.id,
    itemLabel: null,
    agentDetailId: null,
    taskTicketId: null,
  };
}

/**
 * Agents-module paths that moved to HQ when fleet management left the
 * catalog. The values are `/hq/…` tails; `mine` keeps its meaning as the
 * Team table's ownership filter rather than a page of its own.
 */
const LEGACY_AGENTS_PATHS: Record<string, string> = {
  workspace: "team",
  mine: "team?filter=mine",
  skills: "skills",
  plugins: "team",
};

/**
 * Rewrites a legacy serialization to its canonical form. Two families:
 * `/[ws]/chat[/...]` → `/[ws]/hq[/...]` (remapping renamed item slugs
 * `start-chat` → `home`, `agent-tasks` → `tasks`), and the agents-module
 * surfaces that moved to HQ (`/agents/workspace` → `/hq/team`,
 * `/agents/a/<slug>` → `/hq/a/<slug>`). Returns null when the path is already
 * canonical. parseShellPath accepts both forms; this only tidies the address
 * bar after landing on an old link.
 */
export function canonicalizeShellPath(
  pathname: string,
  workspaceSlug?: string | null,
): string | null {
  const segments = pathname.split("/").filter(Boolean);
  const prefix =
    workspaceSlug && segments[0] === workspaceSlug ? segments.shift() : null;
  const base = ["", ...(prefix ? [prefix] : []), moduleUrlSegment("chat")];

  if ((segments[0] === "hq" || segments[0] === "chat" || segments[0] === "talent") && segments[1] === "plugins") {
    return [...base, "team"].join("/");
  }

  if (segments[0] === "settings" && segments[1] === "approval-policy") {
    return ["", ...(prefix ? [prefix] : []), "inbox", "waiting-on-you"].join("/");
  }

  if (segments[0] === "settings" && ["general", "overview", "status"].includes(segments[1])) {
    return ["", ...(prefix ? [prefix] : []), "settings", "runtime", ...segments.slice(2)].join("/");
  }

  if (segments[0] === "agents") {
    const [, itemSlug, ...rest] = segments;
    // `/agents/a/<slug>` — detail now hangs off HQ.
    if (itemSlug === "a" && rest[0]) return [...base, "a", ...rest].join("/");
    // `/agents/mcp` — MCP tools moved to Settings when the catalog became Talent.
    if (itemSlug === "mcp") {
      return ["", ...(prefix ? [prefix] : []), moduleUrlSegment("settings"), "mcp"].join("/");
    }
    const moved = itemSlug ? LEGACY_AGENTS_PATHS[itemSlug] : undefined;
    if (moved) return [...base, moved].join("/");
    // Everything else is the Talent module itself: the address bar says
    // `/talent`, and the legacy `catalog` alias lands on the Talent pool.
    const talentBase = ["", ...(prefix ? [prefix] : []), moduleUrlSegment("agents")];
    const tail = itemSlug ? [itemSlug === "catalog" ? "specialists" : itemSlug, ...rest] : [];
    return [...talentBase, ...tail].join("/");
  }

  // A routing slug under `/hq` (`/hq/feed/<id>`, `/hq/agent-tasks`) → its
  // address-bar slug (`/hq/groups/<id>`, `/hq/tasks`).
  if (segments[0] === moduleUrlSegment("chat") && segments[1] && CHAT_URL_SLUGS[segments[1]]) {
    return [...base, CHAT_URL_SLUGS[segments[1]], ...segments.slice(2)].join("/");
  }

  if (segments[0] !== "chat") return null;
  const [, itemSlug, ...rest] = segments;
  const mapped = itemSlug ? [CHAT_URL_SLUGS[itemSlug] ?? itemSlug] : [];
  const canonical = [...base, ...mapped, ...rest].join("/");
  return canonical === pathname ? null : canonical;
}

// Exhaustive by construction — extending the ModuleId union without adding
// the id here is a type error. Used to tell a module id apart from a
// workspace slug in buildModuleUrl's overloaded first argument (checking
// navModules isn't enough: ids can outlive their module entry as legacy
// routes).
const MODULE_ID_SET: Record<ModuleId, true> = {
  chat: true,
  inbox: true,
  agents: true,
  drive: true,
  projects: true,
  audit: true,
  settings: true,
};
function isModuleId(value: string): value is ModuleId {
  return value in MODULE_ID_SET;
}

export function buildModuleUrl(
  moduleIdOrWorkspaceSlug: ModuleId | string,
  itemLabelOrModuleId?: string | ModuleId | null,
  maybeItemLabel?: string | null,
) {
  // Two call shapes: (workspaceSlug, moduleId, itemLabel?) and
  // (moduleId, itemLabel?). Discriminate on whether the FIRST arg is a
  // module id — discriminating on argument count (the old check) mis-parsed
  // two-arg calls like buildModuleUrl(workspaceSlug, "chat"): the slug
  // became the module segment and "chat" the item slug, emitting the
  // legacy `/{ws}/chat` instead of `/{ws}/hq`.
  const moduleFirst = isModuleId(moduleIdOrWorkspaceSlug);
  const workspaceSlug = moduleFirst ? null : moduleIdOrWorkspaceSlug;
  const moduleId = moduleFirst
    ? (moduleIdOrWorkspaceSlug as ModuleId)
    : (itemLabelOrModuleId as ModuleId);
  const itemLabel = moduleFirst
    ? (itemLabelOrModuleId as string | null | undefined)
    : maybeItemLabel;
  const prefix = workspaceSlug ? `/${workspaceSlug}` : "";
  const segment = moduleUrlSegment(moduleId);
  if (!itemLabel) return `${prefix}/${segment}`;
  const m = navModules.find((mod) => mod.id === moduleId);
  const item = m?.sections.flatMap((section) => section.items).find((entry) => entry.label === itemLabel || entry.slug === itemLabel);
  const routingSlug = slugify(item?.slug ?? itemLabel);
  const urlSlug = moduleId === "chat" ? (CHAT_URL_SLUGS[routingSlug] ?? routingSlug) : routingSlug;
  return `${prefix}/${segment}/${urlSlug}`;
}

/**
 * `/hq/home?member=<user id>`: HQ's org chart, opened on that person's team.
 * The chart takes the parameter once and drops it from the address bar, so a
 * reload or the back arrow lands on the team overview as usual.
 */
export const HQ_MEMBER_PARAM = "member";

export function hqMemberUrl(workspaceSlug: string | null | undefined, userId: string): string {
  const params = new URLSearchParams({ [HQ_MEMBER_PARAM]: userId });
  return `${buildModuleUrl(workspaceSlug ?? "", "chat", "start-chat")}?${params.toString()}`;
}

/**
 * The Talent pool, optionally filtered to one specialist category (carried as a
 * `?category=` param the catalog reads). The shell navigates with it and the
 * sidebar's category rows use it as their `href`, so a cmd-click opens the
 * same URL a plain click does.
 */
export function buildSpecialistCategoryUrl(workspaceSlug: string, category: string | null) {
  const base = buildModuleUrl(workspaceSlug, "agents", "specialists");
  return category ? `${base}?category=${encodeURIComponent(category)}` : base;
}

/** Drive's agent files: one agent's files, or every agent's (null). */
export function buildAgentFilesUrl(workspaceSlug: string | null, agentSlug: string | null) {
  const base = workspaceSlug
    ? buildModuleUrl(workspaceSlug, "drive", "Agent files")
    : buildModuleUrl("drive", "Agent files");
  return agentSlug ? `${base}/${encodeURIComponent(agentSlug)}` : base;
}

/** The Talent pool with one specialist's sheet open (`?specialist=<slug>`). */
export function buildSpecialistUrl(workspaceSlug: string, specialistSlug: string) {
  return `${buildModuleUrl(workspaceSlug, "agents", "specialists")}?specialist=${encodeURIComponent(specialistSlug)}`;
}

/**
 * An agent's detail page lives under HQ (`/hq/a/<slug>`), not under the
 * catalog: opening a teammate's configuration must not swing the rail over to
 * the acquisition surface. `/agents/a/<slug>` still parses (every old link
 * keeps working) and canonicalizeShellPath tidies it to this form.
 */
export function buildAgentDetailUrl(
  workspaceSlugOrAgentId: string,
  maybeAgentId?: string,
) {
  const workspaceSlug = maybeAgentId ? workspaceSlugOrAgentId : null;
  const agentId = maybeAgentId ?? workspaceSlugOrAgentId;
  return `${workspaceSlug ? `/${workspaceSlug}` : ""}/${moduleUrlSegment("chat")}/a/${agentId}`;
}

/**
 * A feed group's address: `/hq/groups[/<channelId>]`. The routing slug stays
 * `feed` (`chat:feed`); `/hq/feed/<id>` still parses (old links, notification
 * hrefs already served) and canonicalizeShellPath tidies it to this form.
 */
export function buildFeedGroupUrl(workspaceSlug: string, channelId?: string | null) {
  const base = buildModuleUrl(workspaceSlug, "chat", "feed");
  return channelId ? `${base}/${encodeURIComponent(channelId)}` : base;
}

export function getSyntheticAgentSlug(threadId: string | null) {
  return threadId?.startsWith("cv_agent_") ? threadId.slice("cv_agent_".length) : null;
}

export function getPinnedChatConversation(
  conversations: PinnedConversation[],
  label: string | null,
) {
  if (!label) return null;
  // "Runtime" kept for legacy URLs/bookmarks that predate the
  // runtime → agent-computer copy rename.
  if (label === "Agent computer" || label === "Runtime") {
    // The "Agent computer" sidebar entry is a generic catch-all that lands the
    // user in their first runtime-bound chat. With multiple agents per
    // tenant, we pick the first runtime agent.
    return (
      conversations.find(
        (conversation) =>
          conversation.runtimeAgentSlug &&
          conversation.id === `cv_agent_${conversation.runtimeAgentSlug}`,
      ) ??
      conversations.find((conversation) => conversation.runtimeAgentSlug) ??
      null
    );
  }
  return conversations.find((conversation) => conversation.title === label) ?? null;
}

export function chatItemCanCarryThread(itemKey: string): boolean {
  return (
    itemKey !== "chat:start-chat" &&
    itemKey !== TASKS_ITEM_KEY
  );
}

/**
 * The chat selection the shell should render for its current route.
 *
 * The shell keeps the selected thread / agent in React state and copies the
 * URL into that state from an effect. A raw `updateShellUrl` (an org-chart
 * card, the agent page's Chat button, a clone landing) therefore reaches the
 * chat page one render before the state catches up: in that render the page
 * still saw the previous selection — or, with none, fell back to the top of the
 * conversation list, which is the LAST thread started in this tab because new
 * threads are prepended — and its URL-sync pushed that back into the address
 * bar, overwriting the click. Resolving from the URL synchronously closes the
 * gap: whenever the route carries `?agent=` or `?thread=` the URL is the truth;
 * only a param-less chat route falls back to state (pinned landings select
 * without touching the URL). Routes that cannot carry a thread select nothing.
 */
export function resolveChatSelection(input: {
  activeKey: string;
  activeItemKey: string;
  agentParam: string | null;
  threadParam: string | null;
  selectedConversationId: string | null;
  selectedChatAgentSlug: string | null;
}): { conversationId: string | null; agentSlug: string | null } {
  const fromState = {
    conversationId: input.selectedConversationId,
    agentSlug: input.selectedChatAgentSlug,
  };
  if (input.activeKey !== "chat") return fromState;
  if (!chatItemCanCarryThread(input.activeItemKey)) {
    return { conversationId: null, agentSlug: null };
  }
  if (input.agentParam === null && input.threadParam === null) return fromState;
  // Legacy `?thread=cv_agent_<slug>` links select the agent, not a thread.
  const syntheticSlug = getSyntheticAgentSlug(input.threadParam);
  return {
    conversationId: syntheticSlug ? null : input.threadParam,
    agentSlug: input.agentParam ?? syntheticSlug,
  };
}

export function urlWithParams(pathname: string, params: URLSearchParams) {
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

export function updateShellUrl(
  href: string,
  mode: "push" | "replace" = "push",
) {
  if (typeof window === "undefined") return;
  const current = `${window.location.pathname}${window.location.search}`;
  if (href === current) return;
  const method = mode === "replace" ? "replaceState" : "pushState";
  window.history[method](null, "", href);
  // Dispatch a synthetic popstate so shell-level subscribers re-read
  // window.location. pushState/replaceState don't fire popstate on their
  // own, and Next.js's usePathname/useSearchParams also ignore history
  // mutations that didn't go through its router. Without this, callers
  // that bypass `navigateShell` (e.g. ChatNewPage starting a new thread)
  // update the URL but leave the shell stuck on
  // the previous route — clicking "Start chat" appeared to do nothing.
  window.dispatchEvent(new PopStateEvent("popstate"));
}

// ----------------------------------------------------------------------
// Chat conversations live in shell-level state so the composer can append
// new messages onto whichever conversation the user is in. The seed
// `chatConversations` array is the initial value; everything beyond
// runtime-backed messages stays static.
// ----------------------------------------------------------------------
