import type { Locale } from "@/lib/i18n/locales";
import { translate } from "@/lib/i18n/translate";
import { artifactFallbackLabel, type ArtifactAnchorKind } from "@/lib/projects/artifact-anchors";
import { pageAuthoringContext } from "@/lib/projects/page-authoring-context";

/**
 * What an agent is told about where it was mentioned, per discussion surface:
 * the opening lines and the reply instruction. Shared by both engines that
 * answer mentions there — the background-run engine's kickoff prompt
 * (topic-, artifact- and ticket-agent-runs.ts) and the turn engine's
 * per-turn instructions (feed/turns/discussion-prompt.ts) — so the wording has
 * one source. Product terms only (AGENTS.md naming rule). Pure.
 */

export function topicIntroLine(locale: Locale, projectName: string): string {
  return translate(locale, "You were mentioned in the discussion of the Agent OS project \"{project}\".", {
    project: projectName,
  });
}

export function topicReplyInstruction(locale: Locale): string {
  return translate(
    locale,
    "Reply to this message. Your final response is posted into the discussion as your reply, so write it as a message to the people in the discussion — no preamble about what you are about to do, and keep it short unless detail was asked for. You can use the project's pages, tables and files as context.",
  );
}

/** The artifact's display name, or one derived from its ref; capped for titles. */
export function artifactTitle(kind: ArtifactAnchorKind, ref: string, label: string | null | undefined): string {
  const name = label?.trim() || artifactFallbackLabel(kind, ref);
  return name.slice(0, 80);
}

export function artifactIntroLine(locale: Locale, kind: ArtifactAnchorKind, name: string, project: string): string {
  switch (kind) {
    case "table":
      return translate(
        locale,
        "You were mentioned in the discussion on the table \"{name}\" in the Agent OS project \"{project}\".",
        { name, project },
      );
    case "page":
      return translate(
        locale,
        "You were mentioned in the discussion on the page \"{name}\" in the Agent OS project \"{project}\".",
        { name, project },
      );
    case "app":
      return translate(
        locale,
        "You were mentioned in the discussion on the dashboard \"{name}\" in the Agent OS project \"{project}\".",
        { name, project },
      );
  }
}

/**
 * The discussion is docked beside the artifact it is about, so a link back to
 * it is noise — the reader is already looking at it. `project_upsert` tells
 * the agent to hand over the `url` of every Page it files, which is right
 * everywhere else (a chat, a channel, another page's discussion) and made a
 * page's own dock end each reply with "open this page" (2026-09-23).
 */
export function artifactOnScreenLine(locale: Locale): string {
  return translate(
    locale,
    "This discussion is shown beside what it is about, so the people in it are already looking at it. When you change it, say what you changed and don't link to it — not even with the `url` a tool returns for it. Do link anything else you changed.",
  );
}

/**
 * The opening lines for an artifact's discussion. For a page, where its file
 * lives, so the agent reads the CURRENT text instead of being handed a copy:
 * every mentionable agent is a Project member, and membership is what mounts
 * `projects/<id>/` in its workspace.
 */
export function artifactIntroLines(input: {
  locale: Locale;
  kind: ArtifactAnchorKind;
  ref: string;
  name: string;
  projectId: string;
  projectName: string;
}): string[] {
  const lines = [artifactIntroLine(input.locale, input.kind, input.name, input.projectName)];
  if (input.kind === "page") lines.push("", pageAuthoringContext(input.locale, input.projectId, input.ref));
  lines.push("", artifactOnScreenLine(input.locale));
  return lines;
}

export function artifactReplyInstruction(locale: Locale): string {
  return translate(
    locale,
    "Reply to this message. Your final response is posted into this discussion as your reply, so write it as a message to the people in it — no preamble about what you are about to do, and keep it short unless detail was asked for. You can use the project's pages, tables and files as context.",
  );
}

export function ticketChannelTitle(title: string): string {
  const trimmed = title.trim().slice(0, 80);
  return trimmed.length > 0 ? trimmed : "Ticket";
}

export function ticketIntroLines(locale: Locale, ticket: { title: string; description: string | null }): string[] {
  const lines = [
    translate(locale, "You were mentioned in the discussion on the Agent OS task \"{title}\".", {
      title: ticket.title,
    }),
  ];
  if (ticket.description?.trim()) {
    lines.push("", translate(locale, "The task description:"), ticket.description.trim().slice(0, 2000));
  }
  return lines;
}

export function ticketReplyInstruction(locale: Locale): string {
  return translate(
    locale,
    "Reply to this message. Your final response is posted onto the task as your reply, so write it as a message to the people working on it — no preamble about what you are about to do, and keep it short unless detail was asked for.",
  );
}

/** The one-at-a-time line for a message that mentioned several agents, or null for one. */
export function mentionOrderLine(locale: Locale, agentNames: readonly string[]): string | null {
  if (agentNames.length < 2) return null;
  return translate(
    locale,
    "This message mentioned several agents. They answer one at a time, in this order: {agents}. Build on the replies before yours instead of repeating them, and leave the agents after you their part.",
    { agents: agentNames.join(", ") },
  );
}
