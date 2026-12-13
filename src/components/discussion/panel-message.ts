import { formatMention, parseMentions, type ParsedMention } from "@/lib/projects/mentions";

/** The recipient control adds real mentions, without duplicating inline ones. */
export function addressDiscussionMessage(
  body: string,
  recipients: ParsedMention | readonly ParsedMention[] | null,
  { preferInlineAgent = false }: { preferInlineAgent?: boolean } = {},
): string {
  const chosen = !recipients ? [] : "kind" in recipients ? [recipients] : recipients;
  const mentions = parseMentions(body);
  // An explicit agent mention overrides a group's remembered agent. A chosen
  // person still gets notified when the same message also asks an agent to act.
  const inlineAgent = preferInlineAgent && mentions.some((mention) => mention.kind === "agent");
  const added = new Set<string>();
  const missing = chosen.filter((recipient) => {
    const key = `${recipient.kind}:${recipient.ref}`;
    if (added.has(key) || (inlineAgent && recipient.kind === "agent")) return false;
    added.add(key);
    return !mentions.some((mention) => mention.kind === recipient.kind && mention.ref === recipient.ref);
  });
  return missing.length ? `${missing.map(formatMention).join(" ")} ${body}` : body;
}
