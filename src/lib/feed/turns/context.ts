import { fitContextWindow } from "@/lib/discussion/context-window";
import { fileTokensToAgentText } from "@/lib/discussion/file-tokens";
import type { Locale } from "@/lib/i18n/locales";
import { translate } from "@/lib/i18n/translate";
import { mentionsToPlainText } from "@/lib/projects/mentions";

/**
 * The "conversation since you last spoke" block a turn's agent reads above
 * its messages, for the project and ticket surfaces (prompt.ts renders the
 * groups' the same way). Pure, so the cut and the fit are testable without a
 * database.
 */

export type ContextRow = {
  id: string;
  body: string;
  author_id: string | null;
  agent_id: string | null;
  status: string;
  created_at: string;
};

/**
 * From rows newest first, what the agent hasn't read: everything after its
 * own latest message (what came before that it read on an earlier turn, and
 * its memory keeps), minus unfinished cards and the turn's own messages,
 * which arrive as the messages themselves. Returned oldest first.
 */
export function rowsSinceAgentSpoke(
  newestFirst: readonly ContextRow[],
  agentId: string,
  inputIds: ReadonlySet<string>,
): ContextRow[] {
  const ownLatest = newestFirst.findIndex((row) => row.agent_id === agentId);
  return (ownLatest === -1 ? newestFirst : newestFirst.slice(0, ownLatest))
    .filter((row) => row.status === "complete" && !inputIds.has(row.id))
    .reverse();
}

/**
 * Rows (oldest first) as `- Name: text` lines under one header, fitted to
 * `budget` characters with the newest kept whole. Null when nothing is left.
 */
export function renderConversationContext(input: {
  rows: readonly ContextRow[];
  locale: Locale;
  /** `user:<id>` / `agent:<slug>` → display name (directoryNameMap). */
  names: ReadonlyMap<string, string>;
  /** agent id → display name, for agent-authored rows. */
  agentNames: ReadonlyMap<string, string>;
  budget: number;
}): string | null {
  const { rows, locale, names, agentNames } = input;
  if (rows.length === 0) return null;
  const entries = rows.map((row) => ({
    speaker: row.agent_id
      ? agentNames.get(row.agent_id) ?? translate(locale, "Agent")
      : names.get(`user:${row.author_id ?? ""}`) ?? translate(locale, "An agent computer member"),
    // Line breaks survive, indented under the speaker's line; attachments
    // keep their drive_object_id so a file shared earlier can be fetched.
    text: fileTokensToAgentText(mentionsToPlainText(row.body, names))
      .trim()
      .replace(/\r\n?/g, "\n")
      .replace(/\n/g, "\n  "),
  }));
  const fitted = fitContextWindow(
    entries.map((entry) => entry.text),
    input.budget,
  );
  if (fitted.length === 0) return null;
  const shown = entries.slice(entries.length - fitted.length);
  return [
    translate(locale, "Recent messages in this thread (oldest first):"),
    ...fitted.map((text, index) => `- ${shown[index].speaker}: ${text}`),
  ].join("\n");
}
