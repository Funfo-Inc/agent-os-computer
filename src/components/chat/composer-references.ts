import type { JSONContent } from "@tiptap/core";
import type { EditorState } from "@tiptap/pm/state";
import { composerInlineContent } from "@/lib/chat/composer-document";
import { matchMentionTokens, type MentionableAgent } from "./agent-mention";
import { matchSkillTokens, type ComposerSkill } from "./skill-mention";

export type ComposerReference = {
  kind: "agent" | "skill";
  id: string;
  label: string;
  /** The original text, used by drafts, copy, queue, and send. */
  token: string;
  description?: string;
};

export function composerReferenceMatches(
  text: string,
  agents: readonly MentionableAgent[],
  skills: readonly ComposerSkill[],
) {
  const matches: { start: number; end: number; reference: ComposerReference }[] = [
    ...matchMentionTokens(text, agents).map(({ start, end, agent }) => ({
      start, end,
      reference: {
        kind: "agent" as const,
        id: agent.slug,
        label: agent.name,
        token: text.slice(start, end),
        description: agent.description ?? undefined,
      },
    })),
    ...matchSkillTokens(text, skills).map(({ start, end, skill }) => ({
      start, end,
      reference: {
        kind: "skill" as const,
        id: skill.id,
        label: skill.id,
        token: text.slice(start, end),
        description: skill.description,
      },
    })),
  ];
  // An agent's name can itself contain a '$'; the enclosing mention wins.
  let end = 0;
  return matches.sort((a, b) => a.start - b.start || b.end - a.end).filter((match) => {
    if (match.start < end) return false;
    end = match.end;
    return true;
  });
}

/** Restore references from readable draft text, leaving files and discussions alone. */
export function composerReferenceContent(
  value: string,
  discussion: boolean | undefined,
  agents: readonly MentionableAgent[],
  skills: readonly ComposerSkill[],
): JSONContent[] {
  const content = composerInlineContent(value, discussion);
  if (discussion) return content;
  return content.flatMap((node) => {
    if (node.type !== "text" || !node.text) return [node];
    const result: JSONContent[] = [];
    let end = 0;
    for (const match of composerReferenceMatches(node.text, agents, skills)) {
      if (match.start > end)
        result.push({ type: "text", text: node.text.slice(end, match.start) });
      result.push({ type: "composerReference", attrs: match.reference });
      end = match.end;
    }
    if (end < node.text.length) result.push({ type: "text", text: node.text.slice(end) });
    return result;
  });
}

/** Turn a finished typed reference into a label without disturbing the active word. */
export function completedReferenceTransaction(
  state: EditorState,
  agents: readonly MentionableAgent[],
  skills: readonly ComposerSkill[],
) {
  const changes: { from: number; to: number; reference: ComposerReference }[] = [];
  state.doc.descendants((node, position) => {
    if (!node.isTextblock) return;
    const text = node.textBetween(0, node.content.size, "\n", "\uFFFC");
    for (const match of composerReferenceMatches(text, agents, skills)) {
      const from = position + 1 + match.start;
      const to = position + 1 + match.end;
      if (state.selection.from <= to && state.selection.to >= from) continue;
      if (match.reference.kind === "agent" && state.selection.empty &&
        state.selection.$from.parent === node) {
        const query = text.slice(match.start + 1, state.selection.$from.parentOffset).toLowerCase();
        // `@Sales ` may still become `@Sales Ops`; keep that query editable.
        if (agents.some((agent) => [agent.name, agent.slug].some((name) => name.toLowerCase().startsWith(query)))) continue;
      }
      changes.push({ from, to, reference: match.reference });
    }
    return false;
  });
  if (!changes.length) return null;
  const transaction = state.tr;
  for (const { from, to, reference } of changes.reverse()) {
    transaction.replaceWith(from, to, state.schema.nodes.composerReference.create(reference));
  }
  return transaction;
}
