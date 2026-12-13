/**
 * Slash-command template blocks.
 *
 * A slash command's canned prompt travels inside XML tags named after the
 * command (`<create-skill>…</create-skill>`): the tag name is what tells the
 * agent which command the block is, and the user's own words ride outside
 * it. Nothing strips the tags at send time — every surface that DISPLAYS a
 * message instead uses the helpers here to find those blocks and collapse
 * them into a compact chip, so a canned prompt never reads as a wall of
 * markup (composer chip, user bubble chip, sidebar preview).
 */

import { CODING_REPOSITORY_TAG, MAC_FOLDER_TAG } from "@/lib/chat/coding-repository";
import { CLAUDE_CODE_COMMAND_TAG } from "@/lib/chat/claude-code-commands";

export const SCHEDULE_TASK_COMMAND = "schedule-task";
/** Opens the agent's composer with the scheduling guide, without sending. */
export const SCHEDULE_TASK_PARAM = "setup-task";

export const SELF_INTRODUCTION_COMMAND = "self-introduction";

/**
 * Every slash command id. Single source for the localized menu entries and
 * prompt bodies (`slashCommands` / `slashCommandPrompts` in
 * `useAgentOsComposer`) and for the block rendering above.
 */
export const SLASH_COMMAND_IDS = [
  SELF_INTRODUCTION_COMMAND,
  SCHEDULE_TASK_COMMAND,
  "create-skill",
  "create-agent",
  "goal",
  "compact",
] as const;

export type SlashCommandId = (typeof SLASH_COMMAND_IDS)[number];

/**
 * Tag of the dispatch instruction the composer appends when a message
 * @-mentions an agent. Not a slash command — it is composed from the
 * mentions themselves (`agent-mention.ts`) — but it travels as the same kind
 * of block, so display surfaces collapse it with the same machinery.
 */
export const AGENT_MENTION_TAG = "agent-mention";

/**
 * Tag of the instruction the composer appends when a message names one of the
 * agent's skills with `$` (`skill-mention.ts`). Like the mention block it is
 * composed from tokens the person typed, and display surfaces collapse it the
 * same way.
 */
export const USE_SKILL_TAG = "use-skill";

/**
 * Tag of the note the composer appends when a message starts with one of
 * Claude Code's own commands (`@/lib/chat/claude-code-commands`), asking an
 * agent that drives the `claude` CLI to run it. Composed from the `/command`
 * the person typed, like the skill block, so it collapses the same way.
 */
export { CLAUDE_CODE_COMMAND_TAG };

/**
 * True for a block composed from a token the person typed: an `@agent`
 * mention's dispatch instruction or a `$skill`'s loading instruction. The
 * token is already in their own words, so a one-line surface drops the block
 * instead of standing something in for it, and Copy and search leave it out.
 */
export function isTokenDirectiveTag(id: string): boolean {
  return id === AGENT_MENTION_TAG || id === USE_SKILL_TAG || id === CLAUDE_CODE_COMMAND_TAG || id === CODING_REPOSITORY_TAG ||
    id === MAC_FOLDER_TAG;
}

/**
 * Tag of the reply instruction the Projects home dock adds to every turn. That
 * dock shows only the turn's final text block — as a project discussion posts
 * only a run's final text — so the agent is told to make that block its whole
 * reply. Unlike the other blocks it is never shown anywhere: no chip, no
 * stand-in, not searchable. It is the same boilerplate on every message.
 */
export const DOCK_REPLY_TAG = "dock-reply";

/**
 * Tag of the opening message of a run a phone call handed off (`hand_off`,
 * src/lib/reception/hand-off.ts). It sits in the owner's conversation but the
 * owner never wrote it, so it collapses to a "Call follow-up" chip that opens
 * on the caller's request — and stays out of search, which would otherwise
 * index a stranger's words as the owner's.
 */
export const CALL_HAND_OFF_TAG = "call-hand-off";

/**
 * Tag of the opening message of a turn the agent computer started because a
 * background command the agent asked to be woken for has finished
 * (src/lib/chat/process-follow-up.ts). The chat shows it as a status line
 * that opens on the exit code and the end of the output —
 * and stays out of search and copy, like the call hand-off.
 */
export const PROCESS_FOLLOW_UP_TAG = "run-finished";

/**
 * Legacy automatic intro turns remain hidden in existing conversations.
 * New introductions use the visible `self-introduction` command, which the
 * person reviews and sends themselves.
 */
export const AGENT_INTRO_TAG = "agent-intro";

/**
 * Tag of the note that travels with a picture the person drew on in chat
 * (`@/lib/chat/image-markup`): which file is the clean original and which
 * holds only the marks, so an image edit can follow them. Plumbing, like the
 * dock's reply instruction: the marked-up picture above the bubble already
 * says everything a reader needs.
 */
export const IMAGE_MARKUP_TAG = "image-markup";

/**
 * Tag of the note the server adds to a turn when files the person attached
 * couldn't be opened (deleted, in the trash, no longer shared with them): the
 * agent is told how many, so it asks for them again instead of answering as
 * if it had them. Plumbing for the agent; the person already sees which files
 * their message named.
 */
export const ATTACHMENT_NOTICE_TAG = "attachment-notice";

/**
 * Every tag a display surface collapses into a chip: slash commands plus the
 * mention and skill blocks. All are text the UI composed on the user's behalf,
 * and none should read as a wall of markup in a bubble.
 */
export const TEMPLATE_BLOCK_TAGS = [
  ...SLASH_COMMAND_IDS,
  AGENT_MENTION_TAG,
  USE_SKILL_TAG,
  CLAUDE_CODE_COMMAND_TAG,
  CODING_REPOSITORY_TAG,
  MAC_FOLDER_TAG,
  DOCK_REPLY_TAG,
  CALL_HAND_OFF_TAG,
  PROCESS_FOLLOW_UP_TAG,
  AGENT_INTRO_TAG,
  IMAGE_MARKUP_TAG,
  ATTACHMENT_NOTICE_TAG,
] as const;

/**
 * Blocks that are plumbing, never shown anywhere: no chip, no stand-in, not
 * searchable.
 */
const HIDDEN_TEMPLATE_TAGS: ReadonlySet<string> = new Set([
  DOCK_REPLY_TAG,
  AGENT_INTRO_TAG,
  IMAGE_MARKUP_TAG,
  ATTACHMENT_NOTICE_TAG,
]);

export function isHiddenTemplateTag(id: string): boolean {
  return HIDDEN_TEMPLATE_TAGS.has(id);
}

/** Human-readable label shared by composer and sent-message prompt blocks. */
export function templateBlockLabel(
  id: string,
  t: (key: string) => string,
): string {
  return id === SELF_INTRODUCTION_COMMAND
    ? t("Self introduction")
    : id === SCHEDULE_TASK_COMMAND
      ? t("Schedule a task")
      : id;
}

/**
 * True when `content` is nothing but hidden blocks — a turn the UI composed
 * entirely on its own (the intro kickoff). Display surfaces drop such a
 * message instead of drawing an empty bubble.
 */
export function isHiddenOnlyContent(content: string): boolean {
  const parts = splitTemplateBlocks(content, TEMPLATE_BLOCK_TAGS);
  return (
    parts.some((part) => part.kind === "template") &&
    parts.every((part) =>
      part.kind === "text"
        ? part.text.trim().length === 0
        : isHiddenTemplateTag(part.id),
    )
  );
}

/** Wrap a slash command's prompt in its command-named XML tags. */
export function wrapTemplateBlock(tag: string, body: string): string {
  return `<${tag}>\n${body}\n</${tag}>`;
}

export type TemplatePart =
  | { kind: "text"; text: string }
  | { kind: "template"; id: string; body: string; raw: string };

/**
 * Split `content` around closed `<id>…</id>` blocks for the given command
 * ids, earliest block first. An UNCLOSED tag stays plain text — a truncated
 * or hand-typed block should read as exactly that rather than swallowing
 * the rest of the message.
 */
export function splitTemplateBlocks(
  content: string,
  tags: readonly string[],
): TemplatePart[] {
  const out: TemplatePart[] = [];
  let i = 0;
  while (i < content.length) {
    let block: {
      id: string;
      open: number;
      bodyStart: number;
      bodyEnd: number;
      end: number;
    } | null = null;
    for (const tag of tags) {
      const openTag = `<${tag}>`;
      const open = content.indexOf(openTag, i);
      if (open === -1 || (block && open >= block.open)) continue;
      const closeTag = `</${tag}>`;
      const bodyStart = open + openTag.length;
      const close = content.indexOf(closeTag, bodyStart);
      if (close === -1) continue;
      block = {
        id: tag,
        open,
        bodyStart,
        bodyEnd: close,
        end: close + closeTag.length,
      };
    }
    if (!block) break;
    if (block.open > i) {
      out.push({ kind: "text", text: content.slice(i, block.open) });
    }
    out.push({
      kind: "template",
      id: block.id,
      body: content.slice(block.bodyStart, block.bodyEnd).trim(),
      raw: content.slice(block.open, block.end),
    });
    i = block.end;
  }
  if (i < content.length) out.push({ kind: "text", text: content.slice(i) });
  return out;
}

/**
 * Replace every template block with a short stand-in and flatten whitespace —
 * for one-line surfaces (thread title, sidebar preview) where the full canned
 * prompt would bury whatever the user actually typed. A slash command
 * collapses to `/<id>`; the `<agent-mention>` and `<use-skill>` blocks
 * collapse to nothing at all, because the `@Name` or `$skill` each was
 * composed from is already in the user's own words right there in the preview.
 */
export function collapseTemplateBlocks(
  content: string,
  tags: readonly string[],
): string {
  return splitTemplateBlocks(content, tags)
    .map((part) =>
      part.kind === "text"
        ? part.text
        : isTokenDirectiveTag(part.id) || isHiddenTemplateTag(part.id)
          ? ""
          : `/${part.id}`,
    )
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}
