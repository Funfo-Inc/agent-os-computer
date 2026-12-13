/**
 * Composer `@agent` mentions — the client half of "hand this to another
 * agent".
 *
 * Mentioning an agent in the chat composer does NOT start a second thread:
 * the message stays a message to the agent you are chatting with, and the
 * mention is what tells it to hand the work over with the runtime's
 * `agent_run` tool (teammate dispatch — the dispatched agent runs inside the
 * turn and its answer is relayed back in the same conversation).
 *
 * Two halves, both here so the format has one definition:
 *
 *   - **In storage** a mention is readable text — `@Research Assistant`.
 *     Picked and completed mentions render as icon-and-name references in
 *     the editor; copying, restoring, and sending retain the original text.
 *   - **At send time** the mentions that resolve to a runnable agent are
 *     restated as a dispatch instruction wrapped in `<agent-mention>` tags
 *     (`buildAgentMentionDirective`), appended after the user's own words.
 *     The tag is what lets every DISPLAY surface collapse the instruction
 *     back into a compact chip — same machinery as a slash command's canned
 *     prompt (`slash-command-templates.ts`).
 *
 * Pure module (no React, no DOM) so the composer, the message bubble, and the
 * tests share one tokenizer.
 */

import {
  AGENT_MENTION_TAG,
  wrapTemplateBlock,
} from "@/components/chat/slash-command-templates";
import { dictionaries } from "@/lib/i18n/dictionary";

/**
 * How many mentioned agents one chat message may hand work to. Tighter than
 * a group or project discussion, where mentioned agents answer one at a time
 * as separate runs (`MAX_AGENTS_PER_DISCUSSION_MESSAGE`): here a dispatch runs
 * inside the turn, so a message that @-mentions the whole roster would
 * serialize the entire fleet into one reply. Mentions past the cap stay plain
 * text — the agent still reads the names, it is just not told to dispatch
 * them.
 */
export const MAX_MENTIONED_AGENTS = 3;

/** Longest `@query` the caret menu will keep matching against. */
const MAX_MENTION_QUERY_CHARS = 40;

/** The locale-aware `t` from `useT` — the directive is read by the agent. */
type Translate = (key: string, values?: Record<string, string | number>) => string;

/** A workspace agent this chat may hand work to. */
export type MentionableAgent = {
  /** Stable handle — what `agent_run` takes, and what the directive names. */
  slug: string;
  /** Display name, and what the mention reads as in the draft. */
  name: string;
  /** Short profile summary shown in the composer picker and detail popover. */
  description?: string | null;
  /**
   * Other names the menu finds this agent under (see `mentionAliasesFor`).
   * Menu-only: a typed `@alias` is not a mention, the inserted text is always
   * the name, and the directive never sees these.
   */
  aliases?: readonly string[];
};

/**
 * Slug shape of a member's seeded Agent Manager / Project Manager. A copy of
 * the pattern in `agent-slugs.ts`, which hashes user ids with `node:crypto`
 * and so can't be imported into a client bundle.
 */
const MEMBER_MANAGER_SLUG = /^(agent-manager|assistant|project-manager)-[0-9a-f]{8}$/i;

/**
 * The names an agent answers to in the menu beyond its own name and slug.
 *
 * Seeded managers are named in the operator's locale — エージェントマネージャー,
 * 智能体经理 — and members seeded before the 2026-07 rename keep the legacy
 * `assistant-<hash>` slug, so for them neither the name nor the slug contains
 * "agent" and `@agent` found nothing while a colleague's `agent-manager-<hash>`
 * row answered at once. The role's name in every locale (the dictionary holds
 * the same strings the seed uses) plus the slug-shaped role close that gap, and
 * a manager the member has renamed still answers to its role.
 */
export function mentionAliasesFor(slug: string): string[] {
  const match = MEMBER_MANAGER_SLUG.exec(slug);
  if (!match) return [];
  const role = match[1]!.toLowerCase() === "project-manager" ? "Project Manager" : "Agent Manager";
  const aliases = new Set<string>([role, role.toLowerCase().replace(" ", "-")]);
  for (const dictionary of Object.values(dictionaries)) {
    const translated = dictionary[role];
    if (typeof translated === "string" && translated) aliases.add(translated);
  }
  return [...aliases];
}

/**
 * The agents a conversation with `selfSlug` may hand work to: runnable by this
 * member, mountable by the runtime right now, and never the agent itself —
 * `agent_run` refuses to dispatch an agent to itself, so offering it would
 * only produce a failed turn.
 */
export function mentionableRuntimeAgents<T extends { slug: string; can_run?: boolean }>(
  agents: readonly T[],
  readySlugs: readonly string[],
  selfSlug: string | null,
): T[] {
  const ready = new Set(readySlugs);
  return agents.filter(
    (agent) => agent.slug !== selfSlug && agent.can_run !== false && ready.has(agent.slug),
  );
}

/** The `@…` token the caret sits in, as offsets into the draft. */
export type MentionToken = { start: number; end: number; query: string };

/** One resolved mention in a body: the agent, and the slice it occupies. */
export type MentionMatch = { start: number; end: number; agent: MentionableAgent };

/**
 * What may sit right before an `@` for it to open a mention: a word start —
 * `wei@example.com` is an email, not a mention of `example`.
 *
 * CJK prose puts no space between words, so a Chinese, Japanese or Korean
 * character (or CJK / fullwidth punctuation) is a word boundary too: 「情报@Lark
 * スペシャリスト」 is how a Chinese speaker mentions Lark, and none of these
 * characters can occur in an email's local part. Before this, that `@` fell
 * through as plain text, the agent never saw the slug, and it guessed one
 * from the display name. Ranges are BMP code units (the target is ES2017, so
 * no `\p{Script=…}`): CJK symbols/punctuation + kana + Bopomofo + Hangul
 * compatibility jamo, CJK unified ideographs (ext A + base), Hangul syllables,
 * CJK compatibility ideographs, and the fullwidth punctuation / halfwidth
 * kana block.
 */
const MENTION_OPENER_RE =
  /[\s([{（【「、　-ㇿ㐀-䶿一-鿿가-힯豈-﫿！-／：-＠［-｀｛-ﾟ]/;

/** Shared with `$skill` tokens (`skill-mention.ts`), which open on the same rule. */
export function opensMention(before: string | null): boolean {
  return before === null || MENTION_OPENER_RE.test(before);
}

/**
 * Locate the `@<query>` token under the caret, for the composer's menu.
 * Returns null when the caret isn't inside one.
 *
 * The query may hold a single space so a two-word name stays reachable
 * ("@Project M" → Project Manager); a second space means the user has typed
 * on past the mention into an ordinary sentence, and the menu must let go —
 * otherwise a stray `@` early in a paragraph keeps re-opening it.
 */
export function findMentionTokenAtCaret(
  value: string,
  caret: number,
): MentionToken | null {
  const upToCaret = value.slice(0, Math.max(0, Math.min(caret, value.length)));
  const at = upToCaret.lastIndexOf("@");
  if (at < 0) return null;
  if (!opensMention(at > 0 ? upToCaret[at - 1]! : null)) return null;
  const query = upToCaret.slice(at + 1);
  if (query.length > MAX_MENTION_QUERY_CHARS) return null;
  // A newline or a second `@` ends the token; so does a leading space, which
  // is a bare "@" the user typed as punctuation.
  if (/[\n@]/.test(query) || query.startsWith(" ")) return null;
  if (query.split(" ").length > 2) return null;
  return { start: at, end: upToCaret.length, query };
}

/**
 * Suggestion rows for `query`: prefix matches first, then substring ones,
 * matched against the name, the slug, AND any aliases. The whole roster is
 * listed — the menu scrolls rather than hiding agents past a row count,
 * because a member who can't see an agent in the list has no way to know it
 * exists (a cap of 8 used to hide two thirds of a mid-sized workspace).
 * `limit` is for callers that want a short preview.
 */
export function filterMentionableAgents(
  agents: readonly MentionableAgent[],
  query: string,
  limit?: number,
): MentionableAgent[] {
  const needle = query.trim().toLowerCase();
  const startsWith: MentionableAgent[] = [];
  const contains: MentionableAgent[] = [];
  for (const agent of agents) {
    const haystacks = [agent.name, agent.slug, ...(agent.aliases ?? [])].map((text) =>
      text.toLowerCase(),
    );
    if (!needle || haystacks.some((text) => text.startsWith(needle))) {
      startsWith.push(agent);
    } else if (haystacks.some((text) => text.includes(needle))) {
      contains.push(agent);
    }
  }
  const ranked = [...startsWith, ...contains];
  return limit === undefined ? ranked : ranked.slice(0, limit);
}

/**
 * The text a picked suggestion writes into the draft (trailing space). Names
 * read better than slugs, so a mention is `@Research Assistant` — unless two
 * agents on the roster answer to the same name, in which case the mention
 * falls back to the slug, which is unique by construction. Without that, a
 * duplicate name would resolve to whichever agent the scan happened to reach
 * first, and the wrong one would get the work.
 */
export function formatMentionInsertion(
  agent: MentionableAgent,
  roster: readonly MentionableAgent[] = [],
): string {
  const name = agent.name.trim();
  const ambiguous = roster.some(
    (other) =>
      other.slug !== agent.slug &&
      other.name.trim().toLowerCase() === name.toLowerCase(),
  );
  return `@${!name || ambiguous ? agent.slug : name} `;
}

/**
 * Every `@name` / `@slug` in `value` that resolves to one of `agents`, in
 * document order. Longest match wins, so a roster holding both "Sales" and
 * "Sales Ops" resolves "@Sales Ops" to the latter, and a match must end on a
 * word boundary so "@Sales" never fires inside "@Sales-Ops".
 */
export function matchMentionTokens(
  value: string,
  agents: readonly MentionableAgent[],
): MentionMatch[] {
  if (agents.length === 0 || !value.includes("@")) return [];
  const candidates: { agent: MentionableAgent; text: string }[] = [];
  for (const agent of agents) {
    const name = agent.name.trim().toLowerCase();
    const slug = agent.slug.trim().toLowerCase();
    if (name) candidates.push({ agent, text: name });
    if (slug && slug !== name) candidates.push({ agent, text: slug });
  }
  // Compare slice-by-slice against `value` itself rather than against one
  // lowercased copy: `toLowerCase()` is not length-preserving (Turkish "İ"
  // becomes two code units), so offsets taken in the copy can land mid-word in
  // the original — tinting the wrong range in the mirror, whose entire job is
  // staying aligned with the textarea, and resolving mentions nobody typed.
  const matchesAt = (text: string, index: number) =>
    value.slice(index, index + text.length).toLowerCase() === text;
  const out: MentionMatch[] = [];
  let i = 0;
  while (i < value.length) {
    const at = value.indexOf("@", i);
    if (at === -1) break;
    if (!opensMention(at > 0 ? value[at - 1]! : null)) {
      i = at + 1;
      continue;
    }
    let best: { agent: MentionableAgent; text: string } | null = null;
    for (const candidate of candidates) {
      if (!matchesAt(candidate.text, at + 1)) continue;
      if (!best || candidate.text.length > best.text.length) best = candidate;
    }
    if (!best) {
      i = at + 1;
      continue;
    }
    const end = at + 1 + best.text.length;
    // `@Sales` inside `@Sales-Ops` (an agent this roster doesn't have) is not
    // a mention of Sales — it is a handle nobody here answers to.
    if (/[A-Za-z0-9_-]/.test(value[end] ?? "")) {
      i = at + 1;
      continue;
    }
    out.push({ start: at, end, agent: best.agent });
    i = end;
  }
  return out;
}

/**
 * The agents a body hands work to: resolved mentions, de-duplicated by slug in
 * first-mention order, capped at `MAX_MENTIONED_AGENTS`.
 */
export function mentionedAgents(
  value: string,
  agents: readonly MentionableAgent[],
): MentionableAgent[] {
  const seen = new Set<string>();
  const out: MentionableAgent[] = [];
  for (const match of matchMentionTokens(value, agents)) {
    if (seen.has(match.agent.slug)) continue;
    seen.add(match.agent.slug);
    out.push(match.agent);
    if (out.length >= MAX_MENTIONED_AGENTS) break;
  }
  return out;
}

/**
 * The dispatch instruction appended (inside `<agent-mention>` tags) when a
 * message carries mentions. Localized: it is read by the agent, which answers
 * in the operator's language, and every locale keeps `agent_run` verbatim
 * because it is a tool id.
 */
export function buildAgentMentionDirective(
  agents: readonly MentionableAgent[],
  t: Translate,
): string {
  const list = agents.map((agent) => `${agent.name} (\`${agent.slug}\`)`).join(", ");
  return t(
    "The user @-mentioned {agents} in this message. Work with them using the `agent_run` tool, addressed by the slug in parentheses. For substantial work, ask for a useful first checkpoint, review the reply, and give concrete feedback or the next step; keep collaborating until the user's goal is met. A new conversation starts without this chat, so include the goal, needed facts, constraints and file ids (share files with `drive_upload` / `drive_download`). When `agent_run` returns a `thread_id`, reuse it with the same slug for follow-ups so the other agent retains the earlier exchanges and its files. Answer clarification questions from the context you have; ask the user only for missing information or a decision you cannot resolve. Simple questions may need just one exchange. Relay the finished findings in your own words, naming the agent; never show thread ids, statuses or tool names. If you have no `agent_run` tool, say so plainly instead of doing their work in their place.",
    { agents: list },
  );
}

/**
 * The message a composer send actually puts on the wire: `message` (the
 * user's words, with any slash-command block already folded in) followed by
 * the `<agent-mention>` dispatch instruction, when `typed` mentions anyone.
 *
 * Mentions are read off what the USER typed — a slash command's canned prompt
 * is ours and never carries one — and the `@Name` text itself is left in
 * place: it is how the message reads to the agent and in the bubble.
 */
export function appendMentionDirective(
  message: string,
  typed: string,
  agents: readonly MentionableAgent[],
  t: Translate,
): string {
  const mentions = mentionedAgents(typed, agents);
  if (mentions.length === 0) return message;
  const block = wrapTemplateBlock(
    AGENT_MENTION_TAG,
    buildAgentMentionDirective(mentions, t),
  );
  return message.length > 0 ? `${message}\n\n${block}` : block;
}
