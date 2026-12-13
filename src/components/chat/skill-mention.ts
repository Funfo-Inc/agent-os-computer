/**
 * Composer `$skill` tokens: the client half of "use this skill for this
 * message".
 *
 * An agent loads a skill when it judges the skill relevant. Naming one with
 * `$` takes that judgement out: the person picks the skill, and the message
 * tells the agent to load it before it starts.
 *
 * Built like `@agent` mentions (`agent-mention.ts`), in two halves:
 *
 *   - **In storage** a skill stays readable text, `$xlsx`. The editor renders
 *     picked and completed tokens as icon-and-name references with details;
 *     copying, restoring, queuing, and sending preserve the original token.
 *     The caret menu lists the skills attached to the agent in this chat.
 *   - **At send time** the tokens that resolve to one of those skills are
 *     restated as an instruction wrapped in `<use-skill>` tags
 *     (`buildUseSkillDirective`), appended after the person's own words. The
 *     tag lets every display surface collapse the instruction into a chip
 *     (`slash-command-templates.ts`).
 *
 * A `$word` that is not one of the agent's skills is left alone and sends as
 * typed: a price, a shell variable, a skill this agent does not have.
 *
 * Pure module (no React, no DOM) so the composer and the tests share one
 * tokenizer.
 */

import { skillIdFromRef } from "@/components/agents/utils";
import { DEFAULT_SKILL_IDS, RETIRED_SKILL_IDS, inferredSkillSource, type WorkspaceSkillMeta } from "@/lib/api/workspace-skills-index";
import { skillBandOf, type SkillBandKind } from "@/components/skills/skill-groups";
import { opensMention } from "@/components/chat/agent-mention";
import {
  USE_SKILL_TAG,
  wrapTemplateBlock,
} from "@/components/chat/slash-command-templates";

/**
 * How many skills one message may ask for. Loading a skill puts its whole
 * instruction file into the turn, so a message that names a dozen would spend
 * the context on reading. Tokens past the cap stay plain text.
 */
export const MAX_MENTIONED_SKILLS = 5;

/**
 * A skill id, as the agent computer accepts it (`SKILL_ID_PATTERN` in
 * apps/mastra-runtime/src/skill-editor.ts). Ids are always lowercase.
 */
const SKILL_ID_RE = /^[a-z][a-z0-9_-]{0,63}$/;

/** The characters a skill id is made of, in either case (the menu query). */
const SKILL_ID_CHAR_RE = /[A-Za-z0-9_-]/;

/** The locale-aware `t` from `useT`. The directive is read by the agent. */
type Translate = (key: string, values?: Record<string, string | number>) => string;

/** A skill the agent this composer talks to carries. */
export type ComposerSkill = {
  /** What `$` inserts, and what the agent loads the skill by. */
  id: string;
  /**
   * When to use the skill, from the skill library. Absent until that read
   * lands, and for a skill the library has not indexed yet.
   */
  description?: string;
  origin?: SkillBandKind;
};

export type ComposerSkillMeta = Partial<Pick<WorkspaceSkillMeta, "description" | "source" | "isDefault">>;
export type ComposerSkillFilter = { search: string; origin: "all" | SkillBandKind };
export const COMPOSER_SKILL_ORIGIN_LABELS = {
  member: "User-created",
  tool: "Imported",
  unknown: "Other",
  default: "Built-in",
} as const satisfies Record<SkillBandKind, string>;

const COMPOSER_SKILL_ORIGIN_ORDER: Record<SkillBandKind, number> = {
  member: 0,
  tool: 1,
  unknown: 2,
  default: 3,
};

/**
 * The skills `$` offers: the agent's attached skills, by id, each with its
 * description when the library has one. Sorted by id. A `skill_names` entry
 * is an id or a legacy ref such as `shared/skills/<id>/SKILL.md`; one that is
 * not a well-formed id is dropped, since it could not be typed as a token.
 * So is a retired default skill, which an agent's row still lists after the
 * skill itself is gone (`RETIRED_SKILL_IDS`).
 */
export function composerSkills(
  skillNames: readonly string[] | null | undefined,
  meta: Readonly<Record<string, ComposerSkillMeta | undefined>> = {},
): ComposerSkill[] {
  const seen = new Set<string>();
  const out: ComposerSkill[] = [];
  for (const name of skillNames ?? []) {
    const id = skillIdFromRef(name);
    if (!SKILL_ID_RE.test(id) || RETIRED_SKILL_IDS.has(id) || seen.has(id)) continue;
    seen.add(id);
    const entry = meta[id];
    const description = entry?.description?.trim();
    const origin = skillBandOf({
      source: entry?.source && entry.source !== "unknown" ? entry.source : inferredSkillSource(id),
      isDefault: Boolean(entry?.isDefault || DEFAULT_SKILL_IDS.has(id)),
    });
    out.push({ id, origin, ...(description ? { description } : {}) });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** The `$…` token the caret sits in, as offsets into the draft. */
export type SkillToken = { start: number; end: number; query: string };

/** One resolved `$skill` in a body: the skill, and the slice it occupies. */
export type SkillMatch = { start: number; end: number; skill: ComposerSkill };

/**
 * Locate the `$<query>` token under the caret, for the composer's menu.
 * Returns null when the caret is not inside one.
 *
 * The `$` must start a word, by the same rule as `@` (`opensMention`):
 * `US$20` is a price. The query is id characters only, so a space ends it.
 * A bare `$` opens the whole list; `$20` matches no skill, and the menu hides
 * itself when nothing matches.
 */
export function findSkillTokenAtCaret(
  value: string,
  caret: number,
): SkillToken | null {
  const upToCaret = value.slice(0, Math.max(0, Math.min(caret, value.length)));
  let start = upToCaret.length;
  while (start > 0 && SKILL_ID_CHAR_RE.test(upToCaret[start - 1]!)) start -= 1;
  if (start === 0 || upToCaret[start - 1] !== "$") return null;
  const dollar = start - 1;
  if (!opensMention(dollar > 0 ? upToCaret[dollar - 1]! : null)) return null;
  const query = upToCaret.slice(start);
  if (query.length > 64) return null;
  return { start: dollar, end: upToCaret.length, query };
}

/**
 * User-created suggestions lead, followed by imports and other skills, with
 * built-ins last. Within each group, ids that start with the query rank before
 * ids containing it, then description matches. The whole list is returned.
 */
export function filterComposerSkills(
  skills: readonly ComposerSkill[],
  query: string,
  origin: ComposerSkillFilter["origin"] = "all",
): ComposerSkill[] {
  const needle = query.trim().toLowerCase();
  const matchingOrigin = skills.filter((skill) => origin === "all" || (skill.origin ?? "unknown") === origin);
  const byOrigin = (a: ComposerSkill, b: ComposerSkill) =>
    COMPOSER_SKILL_ORIGIN_ORDER[a.origin ?? "unknown"] - COMPOSER_SKILL_ORIGIN_ORDER[b.origin ?? "unknown"];
  if (!needle) return matchingOrigin.sort(byOrigin);
  const startsWith: ComposerSkill[] = [];
  const contains: ComposerSkill[] = [];
  const described: ComposerSkill[] = [];
  for (const skill of matchingOrigin) {
    if (skill.id.startsWith(needle)) startsWith.push(skill);
    else if (skill.id.includes(needle)) contains.push(skill);
    else if (skill.description?.toLowerCase().includes(needle)) described.push(skill);
  }
  return [...startsWith, ...contains, ...described].sort(byOrigin);
}

/** The text a picked suggestion writes into the draft (trailing space). */
export function formatSkillInsertion(skill: ComposerSkill): string {
  return `$${skill.id} `;
}

/**
 * Every `$id` in `value` that names one of `skills`, in document order.
 *
 * The whole run of id characters after the `$` has to be the id: `$xlsx` in
 * `$xlsx-old` is not the `xlsx` skill, as `@Sales` in `@Sales-Ops` is not
 * Sales. Matching is case-sensitive because ids are lowercase, which keeps
 * `$HOME` in a pasted script from resolving to a skill named `home`.
 */
export function matchSkillTokens(
  value: string,
  skills: readonly ComposerSkill[],
): SkillMatch[] {
  if (skills.length === 0 || !value.includes("$")) return [];
  const byId = new Map(skills.map((skill) => [skill.id, skill]));
  const out: SkillMatch[] = [];
  let i = 0;
  while (i < value.length) {
    const dollar = value.indexOf("$", i);
    if (dollar === -1) break;
    let end = dollar + 1;
    while (end < value.length && SKILL_ID_CHAR_RE.test(value[end]!)) end += 1;
    const skill = byId.get(value.slice(dollar + 1, end));
    if (skill && opensMention(dollar > 0 ? value[dollar - 1]! : null)) {
      out.push({ start: dollar, end, skill });
    }
    i = Math.max(end, dollar + 1);
  }
  return out;
}

/**
 * The skills a body asks for: resolved tokens, de-duplicated in first-use
 * order, capped at `MAX_MENTIONED_SKILLS`.
 */
export function mentionedSkills(
  value: string,
  skills: readonly ComposerSkill[],
): ComposerSkill[] {
  const seen = new Set<string>();
  const out: ComposerSkill[] = [];
  for (const match of matchSkillTokens(value, skills)) {
    if (seen.has(match.skill.id)) continue;
    seen.add(match.skill.id);
    out.push(match.skill);
    if (out.length >= MAX_MENTIONED_SKILLS) break;
  }
  return out;
}

/**
 * The instruction appended (inside `<use-skill>` tags) when a message names
 * skills. Localized, because the agent reads it and answers in the person's
 * language; every locale keeps the `skill` tool id and the skill ids verbatim.
 */
export function buildUseSkillDirective(
  skills: readonly ComposerSkill[],
  t: Translate,
): string {
  const list = skills.map((skill) => `\`${skill.id}\``).join(", ");
  return t(
    "The user asked for these skills by name in this message: {skills}. Load each one with the `skill` tool before you start, and follow it for this request. If one is not available to you, say so plainly instead of working without it.",
    { skills: list },
  );
}

/**
 * The message a composer send puts on the wire: `message` (the person's
 * words, with any slash-command and `<agent-mention>` block already folded
 * in) followed by the `<use-skill>` instruction, when `typed` names a skill.
 *
 * Skills are read off what the person typed, never off a block the composer
 * wrote, and the `$id` text stays in place: it is how the message reads to the
 * agent and in the bubble.
 */
export function appendSkillDirective(
  message: string,
  typed: string,
  skills: readonly ComposerSkill[],
  t: Translate,
): string {
  const asked = mentionedSkills(typed, skills);
  if (asked.length === 0) return message;
  const block = wrapTemplateBlock(USE_SKILL_TAG, buildUseSkillDirective(asked, t));
  return message.length > 0 ? `${message}\n\n${block}` : block;
}
