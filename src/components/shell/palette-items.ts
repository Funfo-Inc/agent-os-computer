/**
 * What the ⌘K palette lists and how a query narrows it. No React and no
 * fetching here, so both can be tested with plain data: the shell passes in
 * what it has already loaded and the places a row can go.
 */
import { Settings2 } from "lucide-react";

import { agentAccessMemberLabel, type AgentAccessMember } from "@/components/agents/use-agent-access-members";
import { AccountIcon, AgentIcon, PinIcon, ProjectsIcon } from "@/components/icons/emblems";
import { projectUrl } from "@/components/projects/project-paths";
import { matchesHqSearch } from "@/components/shell/hq-search";
import { buildModuleUrl, hqMemberUrl, type ModuleId, type NavItem, type NavModule } from "@/components/shell/navigation";
import type { Agent, ChatConversation } from "@/components/shell/types";
import { displayAgentHandle } from "@/lib/agents/handle-display";
import { searchVariantsFor } from "@/lib/i18n/dictionary";

/**
 * Palette sections. Agents are split by the viewer's relationship to them
 * (own / granted / open to the workspace) rather than listed as one
 * undifferentiated "Agents" block — the same axis HQ's Team table splits on
 * with its "My agents" filter. Only agents the viewer can run are listed: one
 * they can't open a chat with is nothing to jump to. Pinned threads lead, as
 * in the sidebar; the other people follow the agents.
 */
export type PaletteGroup =
  | "Pinned"
  | "My agents"
  | "Agents shared with me"
  | "Public agents"
  | "Members"
  | "Projects"
  | "Pages"
  | "Agent settings"
  | "Modules";

export const PALETTE_GROUP_ORDER: PaletteGroup[] = [
  "Pinned",
  "My agents",
  "Agents shared with me",
  "Public agents",
  "Members",
  "Projects",
  "Pages",
  "Agent settings",
  "Modules",
];

export type PaletteItem = {
  id: string;
  label: string;
  hint: string;
  icon: NavItem["icon"];
  group: PaletteGroup;
  /**
   * Matched by the filter but never rendered — carries an agent's `@handle`
   * when the visible hint is the owner's name instead, plus every locale's
   * rendering of translatable labels (via `searchVariantsFor`), so typing a
   * slug, "settings", or 「設定」 finds the row whatever locale the UI is in.
   */
  keywords?: string;
  onRun: () => void;
};

/**
 * A thread in HQ's Pinned list (and the palette's): a session-backed
 * conversation the person pinned. The synthetic `cv_agent_<slug>` rows stand
 * for agents, not threads, and are never persisted, so they never count.
 */
export function isPinnedThread(
  conversation: Pick<ChatConversation, "saved" | "persisted" | "runtimeAgentSlug">,
): boolean {
  return conversation.saved && Boolean(conversation.persisted) && Boolean(conversation.runtimeAgentSlug);
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

export type PaletteSources = {
  workspaceSlug: string;
  /** Already limited to what the viewer's role may open (`visibleNavModules`). */
  modules: readonly NavModule[];
  agents: readonly Pick<Agent, "id" | "name" | "handle" | "ownerUserId" | "isOwner" | "canRun" | "runVisibility">[];
  conversations: readonly Pick<ChatConversation, "id" | "title" | "agents" | "saved" | "persisted" | "runtimeAgentSlug">[];
  /** The roster by user id. Empty until it loads: rows read fine without it. */
  members: ReadonlyMap<string, AgentAccessMember>;
  /** Who is looking. Null until the roster loads. */
  callerUserId: string | null;
  projects: readonly { id: string; name: string; archived_at?: string | null }[];
  t: Translate;
};

export type PaletteActions = {
  openModule: (id: ModuleId) => void;
  /** A conversation id: a thread's, or `cv_agent_<slug>` for a new chat with an agent. */
  openChat: (conversationId: string) => void;
  /** The agent's own page. */
  openAgent: (agentId: string) => void;
  /** A sidebar page. */
  openPage: (href: string) => void;
  /** Any other address in the shell. */
  openHref: (href: string) => void;
};

export function buildPaletteItems(
  { workspaceSlug, modules, agents, conversations, members, callerUserId, projects, t }: PaletteSources,
  actions: PaletteActions,
): PaletteItem[] {
  // The sidebar's Pinned threads, by title, with the agent's name on the
  // right (its handle stays searchable).
  const pinnedItems: PaletteItem[] = conversations.filter(isPinnedThread).map((c) => {
    const agent = agents.find((a) => a.id === c.runtimeAgentSlug);
    return {
      id: `pinned:${c.id}`,
      label: c.title,
      hint: agent?.name || c.agents[0] || displayAgentHandle(c.runtimeAgentSlug ?? ""),
      keywords: agent?.handle ?? c.runtimeAgentSlug,
      icon: PinIcon,
      group: "Pinned",
      onRun: () => actions.openChat(c.id),
    };
  });

  // Agents are grouped by the viewer's relationship to them, and each row
  // outside "My agents" carries its owning member's name — without that
  // split it's one flat wall of names. Only agents the viewer can run are
  // listed: one they can't chat with is nothing to jump to (it still shows
  // on the org chart, under its owner). Each contributes two rows: its main
  // row opens a chat (the quick-switcher action), and an "Agent settings"
  // row opens its page.
  const agentItems: PaletteItem[] = agents.flatMap((a): PaletteItem[] => {
    if (a.canRun === false) return [];
    const owner = a.ownerUserId ? members.get(a.ownerUserId) ?? null : null;
    const group: PaletteGroup = a.isOwner
      ? "My agents"
      : a.runVisibility === "private"
        ? "Agents shared with me"
        : "Public agents";
    // Own agents keep their `@handle` on the right; someone else's show who
    // owns them (the handle stays searchable via `keywords`).
    const ownerLabel = owner && !a.isOwner ? agentAccessMemberLabel(owner) : null;
    const hint = ownerLabel ?? displayAgentHandle(a.handle);
    return [
      {
        id: `agent:${a.id}`,
        label: a.name,
        hint,
        keywords: `${a.handle} ${searchVariantsFor("Chat")}`,
        icon: AgentIcon,
        group,
        onRun: () => actions.openChat(`cv_agent_${a.id}`),
      },
      {
        id: `agent-settings:${a.id}`,
        label: t("{name} settings", { name: a.name }),
        hint,
        keywords: `${a.handle} ${searchVariantsFor("Settings")}`,
        icon: Settings2,
        group: "Agent settings",
        onRun: () => actions.openAgent(a.id),
      },
    ];
  });

  // Everyone else on this agent computer. A person opens on their own team
  // in HQ's org chart: who they are and which agents work for them. Their
  // email is searchable but not shown. Nobody is listed until the roster
  // tells us who the viewer is, so they never find themselves.
  const memberItems: PaletteItem[] = callerUserId
    ? [...members.values()]
        .filter((m) => m.userId !== callerUserId)
        .map((m) => ({
          id: `member:${m.userId}`,
          label: agentAccessMemberLabel(m),
          hint: t("Member"),
          keywords: m.email ?? undefined,
          icon: AccountIcon,
          group: "Members",
          onRun: () => actions.openHref(hqMemberUrl(workspaceSlug, m.userId)),
        }))
    : [];

  // One row per live project, straight to its Overview. Archived projects
  // stay out — the palette is a jump-to-work surface, not an archive browser.
  const projectItems: PaletteItem[] = projects
    .filter((p) => !p.archived_at)
    .map((p) => ({
      id: `proj:${p.id}`,
      label: p.name,
      hint: t("Project"),
      icon: ProjectsIcon,
      group: "Projects",
      onRun: () => actions.openHref(projectUrl(workspaceSlug, p.id, "overview")),
    }));

  const pageItems: PaletteItem[] = modules.flatMap((m) =>
    m.sections.flatMap((section) =>
      section.items
        .filter((item) => !item.disabled && !item.hidden)
        .map((item): PaletteItem => {
          const href = buildModuleUrl(workspaceSlug, m.id, item.slug ?? item.label);
          return {
            id: `page:${m.id}:${item.slug ?? item.label}`,
            label: t(item.label),
            hint: t(m.label),
            icon: item.icon,
            group: "Pages",
            // Cross-locale variants of the page and its module, so e.g.
            // "settings" finds 設定 pages whichever locale is active.
            keywords: `${searchVariantsFor(item.label)} ${searchVariantsFor(m.label)}`,
            onRun: () => actions.openPage(href),
          };
        }),
    ),
  );

  const moduleItems: PaletteItem[] = modules.map((m) => ({
    id: `mod:${m.id}`,
    label: t("Go to {module}", { module: t(m.label) }),
    hint: t("Module"),
    icon: m.icon,
    group: "Modules",
    keywords: searchVariantsFor(m.label),
    onRun: () => actions.openModule(m.id),
  }));

  return [...pinnedItems, ...agentItems, ...memberItems, ...projectItems, ...pageItems, ...moduleItems];
}

// A row also matches its section name in every locale — typing "agents" /
// 「エージェント」 surfaces the agent rows, "projects" / 「プロジェクト」 the
// project rows — without each item carrying those variants itself.
const GROUP_SEARCH_VARIANTS = Object.fromEntries(
  PALETTE_GROUP_ORDER.map((group) => [group, searchVariantsFor(group)]),
) as Record<PaletteGroup, string>;

/**
 * The rows a query leaves, by section, in the fixed section order (pinned
 * first, modules last) rather than the order rows happen to arrive in, so the
 * list doesn't reshuffle as you type.
 *
 * Every word of the query has to be somewhere in the row: its label, the hint
 * on the right, its hidden keywords or its section's name. So "ben settings"
 * finds Browser Ben's settings, and a person's name with "agents" finds the
 * agents they share. Matching is the sidebar's (`matchesHqSearch`): it ignores
 * case, a leading `@`, and the width of the characters, so full-width letters
 * from a Japanese input method (ｓｅｔｔｉｎｇｓ) still hit.
 */
export function groupPaletteItems(
  items: readonly PaletteItem[],
  query: string,
): (readonly [PaletteGroup, PaletteItem[]])[] {
  const byGroup = new Map<PaletteGroup, PaletteItem[]>();
  for (const item of items) {
    if (!matchesHqSearch(query, item.label, item.hint, item.keywords, GROUP_SEARCH_VARIANTS[item.group])) continue;
    const list = byGroup.get(item.group) ?? [];
    list.push(item);
    byGroup.set(item.group, list);
  }
  return PALETTE_GROUP_ORDER.flatMap((group) => {
    const groupItems = byGroup.get(group);
    return groupItems?.length ? [[group, groupItems] as const] : [];
  });
}
