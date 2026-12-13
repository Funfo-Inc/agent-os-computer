"use client";

import * as React from "react";
import Link from "next/link";
import { Globe, Lock, MessageSquare, type LucideIcon } from "lucide-react";

import { ChatBrowserTab } from "@/components/chat/browser/chat-browser-tab";
import { WorkspaceFetchProvider } from "@/lib/api/workspace-fetch-context";
import { useT } from "@/lib/i18n";

/**
 * The agent's browser on a page of its own, opened from a button under a
 * chat-app reply (`browser_link`; src/app/app/browser/[threadId]/page.tsx).
 *
 * It is the Browser tab of that conversation, filling the window, so it reads
 * on a phone too: the page the agent has open there, live, with the person's
 * own hands in it. The page has no workspace in its address, so the
 * workspace the conversation is on is handed to the reused parts here.
 */
export function BrowserLinkView({
  workspaceSlug,
  agentSlug,
  agentName,
  threadId,
  title,
}: {
  workspaceSlug: string;
  agentSlug: string;
  agentName: string;
  threadId: string;
  title: string | null;
}) {
  const t = useT();
  const fetchContext = React.useMemo(() => ({ workspaceSlug }), [workspaceSlug]);
  const chat = `/${workspaceSlug}/hq/direct-messages?agent=${encodeURIComponent(agentSlug)}&thread=${encodeURIComponent(threadId)}`;
  return (
    <WorkspaceFetchProvider value={fetchContext}>
      <main className="flex h-dvh flex-col bg-background">
        <header className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
          <Globe aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-semibold">{t("{agent}'s browser", { agent: agentName })}</h1>
            {title ? <p className="truncate text-xs text-muted-foreground">{title}</p> : null}
          </div>
          <Link
            href={chat}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-muted"
          >
            <MessageSquare aria-hidden className="size-3.5" />
            {t("Open the chat")}
          </Link>
        </header>
        <ChatBrowserTab active agentSlug={agentSlug} threadId={threadId} />
      </main>
    </WorkspaceFetchProvider>
  );
}

/** Someone who may not see it: names nothing, as a file link doesn't. */
export function BrowserLinkNoAccess() {
  const t = useT();
  return (
    <BrowserLinkNotice
      icon={Lock}
      title={t("You don't have access to this page")}
      body={t("Only members who may use this agent can watch its browser. Ask its owner, or sign in with the account you use there.")}
    />
  );
}

/** A conversation Agent OS doesn't know, or not yet: a chat app's first message lands a moment after the reply. */
export function BrowserLinkNotFound() {
  const t = useT();
  return (
    <BrowserLinkNotice
      icon={Globe}
      title={t("This browser isn't ready yet")}
      body={t("If the agent just sent this link, try again in a moment.")}
    />
  );
}

function BrowserLinkNotice({ icon: Icon, title, body }: { icon: LucideIcon; title: string; body: string }) {
  return (
    <main className="flex h-dvh items-center justify-center bg-background p-6">
      <div className="max-w-sm text-center">
        <Icon aria-hidden className="mx-auto size-8 text-muted-foreground" />
        <h1 className="mt-4 text-base font-semibold">{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{body}</p>
      </div>
    </main>
  );
}
