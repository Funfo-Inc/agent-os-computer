/**
 * Mention tokens for project discussion messages.
 *
 * A message body stores mentions as opaque tokens rather than display names,
 * so a rename never breaks a mention and the server can resolve exactly who
 * was addressed:
 *
 *   `<@u:8f1c…-uuid|Wei>`      a workspace person
 *   `<@a:daily-digest|Digest>` an agent, keyed by slug (its stable handle)
 *
 * The trailing `|label` is a rendering hint (Slack's `<@U123|name>` shape):
 * clients prefer the live directory and fall back to the embedded label when
 * the principal has since left the project. Bodies stay readable as plain text
 * for anything that never learned about tokens — including the prompt an agent
 * receives, which goes through `mentionsToPlainText`.
 *
 * Pure module: no Supabase, no React, so both the API route and the message
 * renderer share one definition of the format.
 */

export type MentionKind = "user" | "agent" | "everyone";

export type ParsedMention = {
  kind: MentionKind;
  /**
   * User id for `user` mentions, agent slug for `agent` mentions, the literal
   * `everyone` for broadcast mentions.
   */
  ref: string;
  /** The label captured in the token, if the author's client embedded one. */
  label: string | null;
};

/**
 * `<@e:everyone>` — the broadcast mention for surfaces whose audience is the
 * whole workspace (the HQ feed). Parsed like any other token so it renders as
 * a chip and survives renames trivially (there is nothing to rename). Whether
 * it *does* anything is the surface's call: the feed honors it only when the
 * author is a workspace owner/admin; everywhere else it is inert.
 */
export const EVERYONE_MENTION_REF = "everyone";

/** Matches one mention token; `g` is applied by the callers that need it. */
const MENTION_TOKEN = /<@(u|a|e):([^|>\s]{1,128})(?:\|([^>]{0,80}))?>/;

const MENTION_TOKEN_GLOBAL = new RegExp(MENTION_TOKEN.source, "g");

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const AGENT_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/i;

/** Build the token a composer inserts when a mention is picked. */
export function formatMention(input: {
  kind: MentionKind;
  ref: string;
  label?: string | null;
}): string {
  const prefix = input.kind === "user" ? "u" : input.kind === "agent" ? "a" : "e";
  // `|` and `>` would terminate the token early — strip rather than escape so
  // the format stays trivially parseable.
  const label = (input.label ?? "").replace(/[|>\n]/g, " ").trim();
  return label ? `<@${prefix}:${input.ref}|${label}>` : `<@${prefix}:${input.ref}>`;
}

/**
 * Every mention in `body`, in document order, de-duplicated by (kind, ref).
 * Malformed refs (a user ref that isn't a UUID, an agent ref that isn't a
 * slug) are dropped — an author can type anything into a body.
 */
export function parseMentions(body: string): ParsedMention[] {
  const seen = new Set<string>();
  const out: ParsedMention[] = [];
  for (const match of body.matchAll(MENTION_TOKEN_GLOBAL)) {
    const kind = tokenKind(match[1]);
    const ref = match[2];
    if (!validRef(kind, ref)) continue;
    const key = `${kind}:${ref.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind, ref, label: match[3]?.trim() || null });
  }
  return out;
}

function tokenKind(prefix: string): MentionKind {
  return prefix === "u" ? "user" : prefix === "a" ? "agent" : "everyone";
}

function validRef(kind: MentionKind, ref: string): boolean {
  if (kind === "user") return UUID_RE.test(ref);
  if (kind === "agent") return AGENT_SLUG_RE.test(ref);
  return ref === EVERYONE_MENTION_REF;
}

/** Whether the body carries the broadcast `<@e:everyone>` token. */
export function mentionsEveryone(body: string): boolean {
  return parseMentions(body).some((mention) => mention.kind === "everyone");
}

/**
 * Matches either a whole mention token, or a plain-text `@everyone` that
 * starts a word. The alternation order is what keeps the two apart: a token
 * is consumed before its innards can be looked at, so an existing
 * `<@e:everyone>` is never rewritten and normalizing twice changes nothing.
 */
const PLAIN_EVERYONE = new RegExp(
  `${MENTION_TOKEN.source}|(^|[\\s(\\[{])@everyone\\b`,
  "gi",
);

/**
 * Rewrite a plain-text `@everyone` into the broadcast token.
 *
 * The token is what the server reads to decide who a message reaches, and only
 * the composer's autocomplete produces one — so an author who simply *types*
 * `@everyone`, and every agent, which writes the body directly, lands an
 * announcement that reads to the whole channel as delivered and in fact
 * notified no one. Normalizing at the write boundary makes the text mean what
 * it says; whether the broadcast is then *honored* stays the surface's call
 * (`canBroadcastInChannel`), so this grants nobody anything.
 *
 * An `@everyone` mid-word is left alone — `ops@everyone.example` is an
 * address, and `@everyones` is a plural, not a mention.
 */
export function normalizeEveryoneMentions(body: string): string {
  return body.replace(PLAIN_EVERYONE, (match, ...rest) => {
    // A mention token matched: groups 0-2 are its parts, and it is returned
    // untouched. Only the plain-text branch (the last group) rewrites.
    const lead = rest[3];
    return typeof lead === "string" ? `${lead}${formatMention({ kind: "everyone", ref: EVERYONE_MENTION_REF })}` : match;
  });
}

export function mentionedUserIds(body: string): string[] {
  return parseMentions(body)
    .filter((mention) => mention.kind === "user")
    .map((mention) => mention.ref);
}

export function mentionedAgentSlugs(body: string): string[] {
  return parseMentions(body)
    .filter((mention) => mention.kind === "agent")
    .map((mention) => mention.ref);
}

/** An agent a plain-text `@` may resolve to: its slug (the handle) and name. */
export type AgentMentionHandle = { slug: string; name: string };

/**
 * Rewrite a plain-text `@slug` or `@Name` naming one of `agents` into the
 * agent token.
 *
 * The token is what the server reads to decide who a message wakes, and only
 * the composer's autocomplete produces one — an agent writes its reply body
 * directly, so its `@screenshot-bob` arrives as six ordinary characters and
 * wakes nobody. Normalizing at the write boundary makes the text mean what it
 * says. The caller chooses `agents`: pass only the agents a mention would
 * actually reach, so an inert `@` stays plain text rather than gaining a chip
 * that promises a run it cannot start (the same rule `normalizeEveryoneMentions`
 * follows).
 *
 * Matching: existing tokens are left untouched (the alternation consumes them
 * first); the `@` must start a word — after whitespace, an opening bracket or
 * a Markdown emphasis marker, so `ops@bob.example` is an address; the longest
 * handle wins, so an agent named "Bob" never steals the first word of
 * "スクリーンショット Bob"; and the handle must not run straight into another
 * ASCII word character, so `@bobby` is not `@bob` — while `@Bobさん` still is,
 * since a Japanese honorific is how the name is written in a sentence. Names
 * compare case-insensitively.
 */
export function normalizeAgentMentions(
  body: string,
  agents: ReadonlyArray<AgentMentionHandle>,
): string {
  const handles: { key: string; agent: AgentMentionHandle }[] = [];
  for (const agent of agents) {
    const slug = agent.slug.trim();
    const name = agent.name.trim();
    if (slug) handles.push({ key: slug, agent });
    if (name && name.toLowerCase() !== slug.toLowerCase()) handles.push({ key: name, agent });
  }
  if (handles.length === 0) return body;
  handles.sort((a, b) => b.key.length - a.key.length);
  const alternation = handles.map((handle) => escapeRegExp(handle.key)).join("|");
  const pattern = new RegExp(
    `${MENTION_TOKEN.source}|(^|[\\s(\\[{*_~])@(${alternation})(?![\\w-])`,
    "gi",
  );
  return body.replace(pattern, (match, ...rest) => {
    // A mention token matched: groups 0-2 are its parts, returned untouched.
    // Only the plain-text branch (lead + handle) rewrites.
    const lead = rest[3];
    const typed = rest[4];
    if (typeof lead !== "string" || typeof typed !== "string") return match;
    const hit = handles.find((handle) => handle.key.toLowerCase() === typed.toLowerCase());
    if (!hit) return match;
    return `${lead}${formatMention({ kind: "agent", ref: hit.agent.slug, label: hit.agent.name })}`;
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Rewrite tokens as Markdown links for bodies that render through a Markdown
 * pipeline (agent-authored messages): `[@Name](#mention:agent:slug)`, or
 * `#mention:me` when the mention addresses the reader. The renderer's link
 * component turns that fragment href into the same chip a plain-text message
 * gets; the fragment form is what survives the pipeline's URL sanitizer, which
 * empties any href with an unknown protocol.
 *
 * `resolve` supplies the live label (the caller has the directory) and whether
 * the mention is the reader's own.
 */
export function mentionsToMarkdownLinks(
  body: string,
  resolve: (mention: ParsedMention) => { label: string; isMe: boolean },
): string {
  return body.replace(MENTION_TOKEN_GLOBAL, (token, prefix: string, ref: string, label?: string) => {
    const kind = tokenKind(prefix);
    if (!validRef(kind, ref)) return token;
    const resolved = resolve({ kind, ref, label: label?.trim() || null });
    // `[`, `]` and `\` would end or escape the link text early.
    const text = `@${resolved.label}`.replace(/[\\[\]]/g, "\\$&");
    return `[${text}](${resolved.isMe ? MENTION_ME_HREF : `${MENTION_HREF_PREFIX}${kind}:${ref}`})`;
  });
}

export const MENTION_HREF_PREFIX = "#mention:";
const MENTION_ME_HREF = `${MENTION_HREF_PREFIX}me`;

/** Whether a Markdown link href is a mention produced by `mentionsToMarkdownLinks`. */
export function parseMentionHref(href: string | undefined): { isMe: boolean } | null {
  if (!href?.startsWith(MENTION_HREF_PREFIX)) return null;
  return { isMe: href === MENTION_ME_HREF };
}

/**
 * Replace tokens with `@Name` for surfaces that render plain text: notification
 * previews, search snippets, and the prompt handed to a mentioned agent.
 * `names` maps `user:<id>` / `agent:<slug>` to a display name; unknown refs
 * fall back to the token's embedded label, then to the raw ref.
 */
export function mentionsToPlainText(
  body: string,
  names?: ReadonlyMap<string, string>,
): string {
  return body.replace(MENTION_TOKEN_GLOBAL, (_token, prefix: string, ref: string, label?: string) => {
    const kind = tokenKind(prefix);
    const resolved = names?.get(`${kind}:${ref}`);
    return `@${resolved ?? label?.trim() ?? ref}`;
  });
}

/**
 * Split a body into text runs and mention tokens for rich rendering. Keeps the
 * renderer free of regex bookkeeping and gives it the raw token back so it can
 * re-derive a chip label from the live directory.
 */
export type MentionSegment =
  | { type: "text"; value: string }
  | { type: "mention"; mention: ParsedMention };

export function splitMentionSegments(body: string): MentionSegment[] {
  const segments: MentionSegment[] = [];
  let cursor = 0;
  for (const match of body.matchAll(MENTION_TOKEN_GLOBAL)) {
    const start = match.index ?? 0;
    const kind = tokenKind(match[1]);
    const ref = match[2];
    if (!validRef(kind, ref)) continue;
    if (start > cursor) segments.push({ type: "text", value: body.slice(cursor, start) });
    segments.push({
      type: "mention",
      mention: { kind, ref, label: match[3]?.trim() || null },
    });
    cursor = start + match[0].length;
  }
  if (cursor < body.length) segments.push({ type: "text", value: body.slice(cursor) });
  return segments;
}

/**
 * Locate the `@query` the caret sits inside, for the composer's autocomplete.
 * Returns null unless the caret trails an `@` that starts a word and the query
 * is still a single short run of text (no newline, no second `@`).
 */
export function activeMentionQuery(
  value: string,
  caret: number,
): { start: number; query: string } | null {
  const upToCaret = value.slice(0, caret);
  const at = upToCaret.lastIndexOf("@");
  if (at < 0) return null;
  // `@` must start a word — `foo@bar.com` is an email, not a mention.
  const before = at > 0 ? upToCaret[at - 1] : "";
  if (before && !/[\s(\[{]/.test(before)) return null;
  const query = upToCaret.slice(at + 1);
  if (query.length > 48 || /[\s@<>]/.test(query)) return null;
  return { start: at, query };
}
