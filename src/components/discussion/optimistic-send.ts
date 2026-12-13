"use client";

import type { InfiniteData } from "@tanstack/react-query";

/**
 * Render a just-sent message before the server confirms it.
 *
 * POSTing to a discussion channel is not a quick write. The route resolves the
 * channel's directory and audience, fans out inbox notifications, and — when
 * the message `@`s an agent — waits for the runtime to accept the run before
 * it answers, which on a scaled-to-zero container means a cold start. None of
 * that is work the sender should watch: their own text should land the instant
 * they press send, the way it does in any messaging app.
 *
 * Every discussion surface (feed channel, project topic, ticket channel)
 * stores its stream as the same `InfiniteData` of pages, newest page first,
 * messages oldest-first inside each page — so a new message belongs at the end
 * of page 0, and the three differ only in what that array is called
 * (`messages` vs `comments`) and what a row looks like. Those are the caller's
 * two jobs; the page surgery is here.
 */
export function appendToNewestPage<TPage>(
  data: InfiniteData<TPage> | undefined,
  append: (newest: TPage) => TPage,
): InfiniteData<TPage> | undefined {
  if (!data || data.pages.length === 0) return data;
  const [newest, ...rest] = data.pages;
  return { ...data, pages: [append(newest), ...rest] };
}

/**
 * The id a provisional row carries until the server confirms it. Deriving it
 * from the POST's client id lets live events replace it before the POST returns.
 *
 * Prefixed rather than a bare UUID so it can never collide with a real row's
 * id, and so anything that leaks one is obvious in a log rather than looking
 * like a legitimate message that has gone missing.
 */
export function optimisticMessageId(clientId: string): string {
  return `pending:${clientId}`;
}

/**
 * The fields every provisional row shares, whichever table it is destined for.
 *
 * `can_edit` / `can_delete` are deliberately false: both act on an id the
 * server has never seen, so the affordances stay off until the real row
 * arrives — a second or two later — carrying the flags the server decided.
 */
export function optimisticMessageBase(input: {
  clientId: string;
  body: string;
  parentId?: string | null;
  callerUserId: string;
}): {
  id: string;
  parent_id: string | null;
  author_id: string;
  agent_id: null;
  agent: null;
  body: string;
  reactions: null;
  created_at: string;
  updated_at: string;
  can_edit: false;
  can_delete: false;
} {
  const now = new Date().toISOString();
  return {
    id: optimisticMessageId(input.clientId),
    parent_id: input.parentId ?? null,
    author_id: input.callerUserId,
    agent_id: null,
    agent: null,
    body: input.body,
    reactions: null,
    created_at: now,
    updated_at: now,
    can_edit: false,
    can_delete: false,
  };
}
