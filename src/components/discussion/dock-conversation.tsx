"use client";

import * as React from "react";

import { DiscussionIcon } from "@/components/icons/emblems";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { PendingAgentRow, type DiscussionMessageData } from "./message";
import { LoadOlderRow, MessageStream, type MessageStreamProps } from "./message-stream";
import { DiscussionMessagesSkeleton } from "./messages-skeleton";
import type { PendingReplyAuthor } from "./pending-replies";
import styles from "./dock-conversation.module.css";

/** The conversation UI for every project dock. Adapters supply messages,
 * permitted actions and an editor; history, rows, pending state and spacing
 * are owned here, regardless of how the conversation is stored or sent. */
export function DockConversation<T extends DiscussionMessageData>({
  header,
  composer,
  loading = false,
  hasOlder = false,
  loadingOlder = false,
  onLoadOlder,
  pendingAgents = [],
  scrollerClassName,
  contentClassName,
  className,
  inline = false,
  ...stream
}: Omit<MessageStreamProps<T>, "variant" | "order"> & {
  header?: React.ReactNode;
  composer: React.ReactNode;
  loading?: boolean;
  hasOlder?: boolean;
  loadingOlder?: boolean;
  onLoadOlder?: () => void;
  pendingAgents?: PendingReplyAuthor[];
  scrollerClassName?: string;
  /** Optional reading width shared by the message list and composer. */
  contentClassName?: string;
  className?: string;
  /** The same composer at its centered entry, with history folded away. */
  inline?: boolean;
}) {
  const t = useT();
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);
  const pinned = React.useRef(true);
  const olderPosition = React.useRef<{ height: number; top: number } | null>(null);
  const newest = stream.threads.at(-1)?.message;

  const loadOlder = () => {
    const element = scrollRef.current;
    if (!element || !onLoadOlder) return;
    olderPosition.current = { height: element.scrollHeight, top: element.scrollTop };
    onLoadOlder();
  };

  React.useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const previous = olderPosition.current;
    if (previous && !loadingOlder) {
      element.scrollTop = previous.top + element.scrollHeight - previous.height;
      olderPosition.current = null;
    } else if (!previous && pinned.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [stream.threads.length, newest?.id, newest?.body, pendingAgents.length, loadingOlder]);

  // Files/cards can finish measuring after the reply arrives. Follow them
  // only while the reader is at the bottom; reading history never jumps away.
  React.useEffect(() => {
    const element = scrollRef.current;
    const content = contentRef.current;
    if (!element || !content) return;
    const observer = new ResizeObserver(() => {
      if (pinned.current && !olderPosition.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(content);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      data-conversation-dock
      // The composer's file drop target: a drop anywhere on the dock attaches.
      data-attachment-drop-zone=""
      className={cn(styles.panel, "flex min-h-0 min-w-0 flex-1 flex-col", className)}
    >
      {!inline && header}
      <div
        ref={scrollRef}
        onScroll={(event) => {
          const element = event.currentTarget;
          pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48;
        }}
        className={cn("min-h-0 flex-1 overflow-y-auto pt-4 pb-6 [overflow-anchor:none]", scrollerClassName, inline && "hidden")}
        aria-busy={loading}
      >
        <div ref={contentRef} className={contentClassName}>
          {hasOlder && onLoadOlder && <LoadOlderRow loading={loadingOlder} onLoad={loadOlder} />}
          {stream.threads.length === 0 && loading ? <DiscussionMessagesSkeleton /> : stream.threads.length === 0 && pendingAgents.length === 0 ? (
            <div className="flex flex-col items-center px-8 py-10 text-center">
              <DiscussionIcon className="mb-3 size-7 text-muted-foreground/50" />
              <p className="text-[13px] font-medium">{t("Start a conversation")}</p>
              <p className="mt-2 max-w-64 text-xs leading-6 text-muted-foreground">{t("Ask a question or choose an agent to help. Replies stay here with your work.")}</p>
            </div>
          ) : <MessageStream {...stream} variant="panel" />}
          {pendingAgents.map((agent) => (
            <PendingAgentRow variant="panel" key={agent.runId} author={agent} status={agent.status} progress={agent.progress} />
          ))}
        </div>
      </div>
      <div className={cn("shrink-0 bg-background", !inline && "px-3.5 pb-3.5 pt-2", contentClassName)}>
        {composer}
      </div>
    </div>
  );
}
