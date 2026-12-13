"use client";

import { MoreHorizontal, Paperclip, Trash2 } from "lucide-react";
import * as React from "react";
import toast from "react-hot-toast";
import { EmojiPicker } from "./emoji-picker";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { AgentProfileCard } from "@/components/agents/agent-profile-card";
import {
  AttachmentPreviewDialog,
  type AttachmentPreview,
} from "@/components/chat/attachment-preview-dialog";
import type { MentionDirectory } from "@/components/shell/types";
import { TaskFeedMarkdown } from "@/components/tasks/task-activity-feed";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { TypingDots } from "@/components/ui/typing-dots";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  isImageFilename,
  fileTokensToPlainText,
  parseFileTokens,
  stripFileTokens,
} from "@/lib/discussion/file-tokens";
import { parseConversationConfirmation } from "@/lib/connections/conversation-confirmation";
import { splitLongMessage } from "@/lib/discussion/long-message";
import { parseReactions } from "@/lib/discussion/reactions";
import { splitSelectionQuotes } from "@/lib/discussion/selection-quotes";
import { parseReplyCard } from "@/lib/feed/turns/card";
import { useT } from "@/lib/i18n";
import {
  mentionsToMarkdownLinks,
  mentionsToPlainText,
  splitMentionSegments,
  type ParsedMention,
} from "@/lib/projects/mentions";
import { cn } from "@/lib/utils";

import { CollapsibleMessageBody } from "./collapsible-body";
import { LiveReplyCard } from "./live-reply-card";
import { MentionChipSpan } from "./mention-chip";
import { SelectionQuoteCard } from "./selection-quote";
import { DiscussionTextBlock } from "./text-block";

/**
 * One message in a discussion channel, rendered Slack-style: avatar + name +
 * time on the first message of a run, then compact continuation rows for the
 * same author within a few minutes.
 *
 * Human messages render as plain text with mention chips, cited-context
 * cards and expandable long text blocks; agent messages render as Markdown, since an agent's answer
 * routinely carries lists, tables and code.
 *
 * Surface-agnostic: `DiscussionMessageData` is the intersection of a project
 * topic's `ProjectComment` and a ticket channel's `TaskComment`, so both render
 * through this one component.
 */

/** The message fields this renderer needs, whichever table they came from. */
export type DiscussionMessageData = {
  id: string;
  parent_id: string | null;
  author_id: string | null;
  agent_id: string | null;
  agent?: { id: string; slug: string; name: string } | null;
  body: string;
  /** `{emoji: [userId, …]}`; absent on rows written before reactions shipped. */
  reactions?: Record<string, string[]> | null;
  created_at: string;
  updated_at: string;
  /**
   * What the caller may do to this message, decided server-side
   * (`src/lib/discussion/comment-access.ts`): your own messages, plus those an
   * agent you control posted. Absent means no — a surface that doesn't send
   * the flags gets a read-only stream, never an edit that 403s on save.
   */
  can_edit?: boolean;
  can_delete?: boolean;
  /**
   * What an edit starts from, when `body` was rewritten for display. A ticket
   * channel translates the runtime's English status lines at render time, and
   * saving that translation back would persist one reader's locale into the
   * row. Defaults to `body`.
   */
  edit_body?: string;
  /**
   * An agent's live reply (turn-engine surfaces): `streaming` while it is
   * being written, and its card — steps, status, buttons. Absent elsewhere.
   */
  status?: string;
  card?: unknown;
  turn_id?: string | null;
};

/** The quick-react palette — a fixed row beats a full picker for a channel. */
export const REACTION_PALETTE = ["👍", "🎉", "✅", "❤️", "😄", "👀", "🙏", "🚀"] as const;

export type MessageAuthor = {
  key: string;
  name: string;
  avatarUrl: string | null;
  isAgent: boolean;
  agentSlug: string | null;
  /** An agent's own description, when the conversation's directory has it: its profile card shows it. */
  description?: string | null;
};

export function resolveAuthor(
  message: DiscussionMessageData,
  directory: MentionDirectory,
  t: (key: string) => string,
): MessageAuthor {
  if (message.agent_id || message.agent) {
    const slug = message.agent?.slug ?? null;
    const known = slug ? directory.agents.find((agent) => agent.slug === slug) : undefined;
    return {
      key: `agent:${slug ?? message.agent_id ?? "unknown"}`,
      name: message.agent?.name ?? known?.name ?? t("Agent"),
      avatarUrl: null,
      isAgent: true,
      agentSlug: slug ?? known?.slug ?? null,
      description: known?.description ?? null,
    };
  }
  const person = directory.people.find((p) => p.userId === message.author_id);
  return {
    key: `user:${message.author_id ?? "unknown"}`,
    name: person?.name ?? person?.email ?? t("An agent computer member"),
    avatarUrl: person?.avatarUrl ?? null,
    isAgent: false,
    agentSlug: null,
  };
}

export function AuthorAvatar({
  author,
  className,
}: {
  author: MessageAuthor;
  className?: string;
}): React.ReactElement {
  if (author.isAgent) {
    // No tile behind the mark, as on the Talent page: it is already a solid,
    // coloured shape, and `tight` lets it fill the slot a tile's margin took.
    return (
      <span className={cn("flex size-8 shrink-0 items-center justify-center", className)}>
        <AgentAvatar slug={author.agentSlug} name={author.name} tight />
      </span>
    );
  }
  // Round, like every person avatar. `Avatar` draws its border as a
  // `rounded-full` `after:` ring that a `rounded-*` override doesn't reshape,
  // so a squared fallback showed grey corners outside the circle.
  return (
    <Avatar className={cn("size-8 shrink-0", className)}>
      {author.avatarUrl ? <AvatarImage src={author.avatarUrl} alt={author.name} /> : null}
      <AvatarFallback className="text-[11px]">{initials(author.name)}</AvatarFallback>
    </Avatar>
  );
}

function initials(label: string): string {
  return (
    label
      .replace(/@.*/, "")
      .split(/[\s._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "?"
  );
}

/**
 * The name a mention renders with: the live directory first, then the label
 * the author's client embedded, then the raw ref.
 */
function mentionLabel(mention: ParsedMention, directory: MentionDirectory): string {
  if (mention.kind === "user") {
    const person = directory.people.find((p) => p.userId === mention.ref);
    return person?.name ?? person?.email ?? mention.label ?? mention.ref.slice(0, 8);
  }
  return directory.agents.find((a) => a.slug === mention.ref)?.name ?? mention.label ?? mention.ref;
}

/** `@everyone` addresses the reader too — highlight it like a personal mention. */
function mentionIsMe(mention: ParsedMention, callerUserId: string | null): boolean {
  return (
    (mention.kind === "user" && mention.ref === callerUserId) || mention.kind === "everyone"
  );
}

/** A mention chip; highlighted when it addresses the reader. */
function MentionChip({
  mention,
  directory,
  isMe,
}: {
  mention: ParsedMention;
  directory: MentionDirectory;
  isMe: boolean;
}): React.ReactElement {
  return <MentionChipSpan isMe={isMe}>@{mentionLabel(mention, directory)}</MentionChipSpan>;
}

/** Plain-text body with mention tokens rendered as chips. */
export function MentionText({
  body,
  directory,
  callerUserId,
}: {
  body: string;
  directory: MentionDirectory;
  callerUserId: string | null;
}): React.ReactElement {
  const segments = React.useMemo(() => splitMentionSegments(body), [body]);
  return (
    <p data-discussion-message-text className="whitespace-pre-wrap break-words text-sm leading-6">
      {segments.map((segment, index) =>
        segment.type === "text" ? (
          <React.Fragment key={index}>{segment.value}</React.Fragment>
        ) : (
          <MentionChip
            key={index}
            mention={segment.mention}
            directory={directory}
            isMe={mentionIsMe(segment.mention, callerUserId)}
          />
        ),
      )}
    </p>
  );
}

export function MessageBody({
  message,
  directory,
  callerUserId,
  markdown = false,
}: {
  markdown?: boolean;
  message: DiscussionMessageData;
  directory: MentionDirectory;
  callerUserId: string | null;
}): React.ReactElement {
  // Attachments live inside the body as `<file:…>` tokens; the text renders
  // without them and they come back as their own block underneath. Agent
  // messages carry them too — an agent publishes workspace artifacts by
  // uploading via `drive_upload` and placing the token in its reply (the feed
  // kickoff prompt teaches this).
  const t = useT();
  const text = stripFileTokens(message.body);
  // A completed connect card's word to the agent (reply-connect-requests.tsx):
  // plain text for the agent, a chip for everyone reading the conversation.
  const confirmation = message.agent_id ? null : parseConversationConfirmation(text);
  if (confirmation) {
    return (
      <p data-discussion-message-text data-connect-confirmation className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm leading-6">
        {confirmation.mentions.map((mention, index) => (
          <MentionChip key={index} mention={mention} directory={directory} isMe={mentionIsMe(mention, callerUserId)} />
        ))}
        <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border bg-muted/40 px-2 py-0.5 text-xs">
          <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-emerald-500" />
          <span className="shrink-0 font-medium">{t("Connected")}</span>
          <span className="shrink-0 text-muted-foreground">{t(confirmation.brand)}</span>
          {confirmation.detail && <span className="min-w-0 truncate text-muted-foreground/80">{confirmation.detail}</span>}
        </span>
      </p>
    );
  }
  if (message.agent_id || markdown) {
    // An agent's `@`s are tokens too (its reply is normalized at the write
    // boundary when it hands off to a colleague). The Markdown pipeline would
    // print a token raw, so each becomes a fragment link that the renderer's
    // anchor turns back into the same chip a plain-text message gets.
    const source = mentionsToMarkdownLinks(text, (mention) => ({
      label: mentionLabel(mention, directory),
      isMe: mentionIsMe(mention, callerUserId),
    }));
    // A person's Shift+Enter is a new line, as it was in plain text; an agent
    // writes Markdown and keeps its soft breaks, matching how the same reply
    // renders in its own chat.
    const rendered = <TaskFeedMarkdown text={source} breaks={!message.agent_id} />;
    const textBlock = source.length > 0 && (
      <div data-discussion-message-text className="text-sm leading-6">
        {/* The group feed folds long messages from anyone, person or
            agent; other discussions keep agent replies whole. A reply
            still being written stays unfolded so it can be read as it
            streams in. */}
        {markdown && message.status !== "streaming" ? <CollapsibleMessageBody>{rendered}</CollapsibleMessageBody> : rendered}
      </div>
    );
    // A turn-engine reply carries its live card: steps, status, buttons.
    const card = message.agent_id ? parseReplyCard(message.card) : null;
    if (card) {
      return (
        <LiveReplyCard
          card={card}
          status={message.status}
          turnId={message.turn_id}
          agentId={message.agent_id}
          agent={message.agent ?? null}
          parentId={message.parent_id ?? null}
          directory={directory}
          callerUserId={callerUserId}
        >
          {textBlock || null}
          <MessageAttachments body={message.body} />
        </LiveReplyCard>
      );
    }
    return (
      <>
        {textBlock}
        <MessageAttachments body={message.body} />
      </>
    );
  }
  const segments = splitSelectionQuotes(text);
  return (
    <>
      {text.length > 0 && <div className="space-y-2">
        {segments.map((segment, index) => segment.kind === "quote"
          ? <SelectionQuoteCard key={index} quote={segment.quote} />
          : segment.text.trim() && <UserMessageText key={index} body={segments.length === 1 ? segment.text : segment.text.trim()} directory={directory} callerUserId={callerUserId} />)}
      </div>}
      <MessageAttachments body={message.body} />
    </>
  );
}

function UserMessageText({ body, directory, callerUserId }: {
  body: string;
  directory: MentionDirectory;
  callerUserId: string | null;
}) {
  const { intro, block } = splitLongMessage(body);
  if (block === null) return <MentionText body={body} directory={directory} callerUserId={callerUserId} />;
  return <div className="space-y-2">
    {intro.trim() && <MentionText body={intro.trimEnd()} directory={directory} callerUserId={callerUserId} />}
    <DiscussionTextBlock text={block}>
      <MentionText body={block} directory={directory} callerUserId={callerUserId} />
    </DiscussionTextBlock>
  </div>;
}

/**
 * Inline preview endpoint, session-authed. It opens a file its owner posted
 * for everyone who can see that post (lib/chat/attachment-preview-rules.ts).
 */
function attachmentPreviewUrl(objectId: string): string {
  return `/api/chat/attachments/${encodeURIComponent(objectId)}/preview`;
}

/** Best-effort image content type from the extension, for the dialog's caption. */
function imageMimeType(name: string): string {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "jpg") return "image/jpeg";
  if (ext === "svg") return "image/svg+xml";
  return `image/${ext}`;
}

/**
 * The attachment block under a message: images as small square thumbnails
 * that open the full picture in the attachment preview dialog (a screenshot
 * should be seen without taking over the conversation — at full width one
 * image filled a docked panel), everything else as a filename chip that opens
 * the file in a new tab.
 */
function MessageAttachments({ body }: { body: string }): React.ReactElement | null {
  const t = useT();
  const files = React.useMemo(() => parseFileTokens(body), [body]);
  const [preview, setPreview] = React.useState<AttachmentPreview | null>(null);
  if (files.length === 0) return null;
  const images = files.filter((file) => isImageFilename(file.name));
  const others = files.filter((file) => !isImageFilename(file.name));
  return (
    <div className="mt-1.5 space-y-1.5">
      {images.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {images.map((file) => (
            <button
              key={file.id}
              type="button"
              title={file.name}
              aria-label={t("Open {name}", { name: file.name })}
              onClick={() =>
                setPreview({
                  driveObjectId: file.id,
                  filename: file.name,
                  mimeType: imageMimeType(file.name),
                  // The inline endpoint is the only url a token resolves to;
                  // the dialog hides Download without one and keeps "Open in
                  // new tab".
                  downloadUrl: "",
                  previewUrl: attachmentPreviewUrl(file.id),
                })
              }
              className="block size-20 shrink-0 overflow-hidden rounded-lg border bg-muted/40 transition hover:ring-2 hover:ring-ring/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {/* next/image can't optimize a session-authed streaming endpoint */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={attachmentPreviewUrl(file.id)}
                alt={file.name}
                loading="lazy"
                className="size-full object-cover"
              />
            </button>
          ))}
        </div>
      )}
      {others.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {others.map((file) => (
            <a
              key={file.id}
              href={attachmentPreviewUrl(file.id)}
              target="_blank"
              rel="noreferrer"
              title={file.name}
              data-discussion-attachment
              className="flex max-w-64 items-center gap-1.5 rounded-md border bg-muted/40 px-2 py-1 text-xs hover:bg-muted"
            >
              <Paperclip className="size-3 shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate">{file.name}</span>
            </a>
          ))}
        </div>
      )}
      <AttachmentPreviewDialog
        preview={preview}
        onOpenChange={(open) => {
          if (!open) setPreview(null);
        }}
      />
    </div>
  );
}

export function formatMessageTime(value: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(
      new Date(value),
    );
  } catch {
    return value;
  }
}

export function formatDayDivider(value: string, t: (key: string) => string): string {
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date(today.getTime() - 24 * 60 * 60_000);
  const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (sameDay(date, today)) return t("Today");
  if (sameDay(date, yesterday)) return t("Yesterday");
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
    }).format(date);
  } catch {
    return value;
  }
}

/**
 * A message row. `grouped` drops the avatar/name header for a continuation of
 * the same author's run, leaving the time to appear on hover in the gutter.
 */
export function DiscussionMessage({
  message,
  author,
  directory,
  callerUserId,
  grouped,
  canEdit,
  onEdit,
  onDelete,
  onReply,
  onReact,
  footer,
  body,
  replyCount = 0,
  variant = "default",
  enhanced = false,
  messageLink,
}: {
  enhanced?: boolean;
  messageLink?: string;
  variant?: "default" | "panel";
  message: DiscussionMessageData;
  author: MessageAuthor;
  directory: MentionDirectory;
  callerUserId: string | null;
  grouped: boolean;
  canEdit: boolean;
  onEdit?: (commentId: string, body: string) => Promise<unknown>;
  onDelete?: (commentId: string) => void;
  /** Open this message's thread — absent inside the thread panel itself. */
  onReply?: () => void;
  /** Toggle the caller's emoji reaction on this message. */
  onReact?: (emoji: string) => void;
  /** Thread affordance rendered under the message (reply count strip). */
  footer?: React.ReactNode;
  /** Rich content from another conversation adapter; the message row stays shared. */
  body?: React.ReactNode;
  /**
   * How many replies hang off this message, so the delete confirmation can
   * name what goes with it — the FK cascades, so deleting a thread's opening
   * message takes the whole thread. Absent inside the thread panel, where
   * replies have no children of their own.
   */
  replyCount?: number;
}): React.ReactElement {
  const t = useT();
  // What's stored, which is what an edit starts from and compares against —
  // `body` may have been rewritten for display (see `edit_body`).
  const storedBody = message.edit_body ?? message.body;
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(storedBody);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [emojiAnchor, setEmojiAnchor] = React.useState<HTMLButtonElement | null>(null);
  // Deleting is irreversible and, for a thread's opening message, takes every
  // reply with it — so it asks first, like every other destructive act in the
  // app. The dialog is the only path to `onDelete`.
  const [confirmingDelete, setConfirmingDelete] = React.useState(false);
  // A touch screen has no hover, so a tap on the message stands in for it:
  // the tap shows the toolbar, and a touch anywhere outside the row (another
  // message, the composer, a scroll) or using an action puts it away again.
  const [tapped, setTapped] = React.useState(false);
  const rowRef = React.useRef<HTMLDivElement>(null);
  const pointerType = React.useRef("");
  React.useEffect(() => {
    if (!tapped) return;
    const dismiss = (event: PointerEvent) => {
      if (!rowRef.current?.contains(event.target as Node)) setTapped(false);
    };
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, [tapped]);
  React.useEffect(() => {
    if (!editing) setDraft(storedBody);
  }, [storedBody, editing]);

  const save = React.useCallback(async () => {
    const body = draft.trim();
    if (!body) return;
    try {
      if (body !== storedBody) await onEdit?.(message.id, body);
      setEditing(false);
    } catch { toast.error(t("Could not update message. Please try again.")); }
  }, [draft, storedBody, message.id, onEdit, t]);

  // A live card rewrites its message as the agent works; that isn't an edit.
  const edited = message.updated_at && message.updated_at !== message.created_at && !message.turn_id;

  return (
    <div
      // Addressable so a surface can scroll to one message — the feed uses it
      // to land a notification on the exact reply it was about.
      data-message-id={message.id}
      ref={rowRef}
      tabIndex={enhanced && !message.id.startsWith("pending:") ? 0 : undefined}
      onKeyDown={event => { if (event.key === "Escape") { setMenuOpen(false); setPickerOpen(false); } }}
      onPointerDown={event => { pointerType.current = event.pointerType; }}
      onClick={event => {
        if (pointerType.current !== "touch" || editing) return;
        // Links, mentions, attachments and Show more do their own thing on a
        // tap; so does the toolbar. React also bubbles clicks out of portals
        // (the ⋯ menu, the delete dialog), which aren't taps on this row.
        const target = event.target as Element;
        if (!rowRef.current?.contains(target)) return;
        if (target.closest("a, button, input, textarea, summary, label, [role='button'], [data-message-toolbar]")) return;
        setTapped(open => !open);
      }}
      className={cn(
        "group relative flex gap-2.5 px-4 hover:bg-muted/40",
        grouped ? "py-0.5" : "mt-2 py-1 first:mt-0",
        variant === "panel" && "px-5 hover:bg-muted/20",
        variant === "panel" && !grouped && "mt-5",
        tapped && (variant === "panel" ? "bg-muted/20" : "bg-muted/40"),
      )}
    >
      <div className={cn("w-8 shrink-0", variant === "panel" && "w-7")}>
        {grouped ? (
          <span data-discussion-meta className={cn("mt-1 hidden text-[10px] tabular-nums text-muted-foreground group-hover:block", tapped && "block")}>
            {formatMessageTime(message.created_at)}
          </span>
        ) : author.isAgent && author.agentSlug ? (
          // Hovering (or tapping) an agent's picture opens its profile card:
          // who it is and which accounts it is connected to.
          <AgentProfileCard agentSlug={author.agentSlug} name={author.name} description={author.description}>
            <AuthorAvatar author={author} className={variant === "panel" ? "size-7 rounded-lg" : undefined} />
          </AgentProfileCard>
        ) : (
          <AuthorAvatar author={author} className={variant === "panel" ? "size-7" : undefined} />
        )}
      </div>

      <div data-discussion-message-content className="min-w-0 flex-1 pb-0.5">
        {!grouped && (
          <div className={cn("flex items-center gap-2", variant === "panel" && "min-h-[22px] flex-wrap gap-x-1.5 gap-y-1")}>
            <span data-discussion-author className={cn("text-sm font-semibold", variant === "panel" && "min-w-0 break-words text-xs font-medium")}>{author.name}</span>
            <span data-discussion-meta className={cn("shrink-0 text-[11px] tabular-nums text-muted-foreground", variant === "panel" && "ml-auto")}>
              {formatMessageTime(message.created_at)}
            </span>
          </div>
        )}

        {editing ? (
          <div className="mt-1 space-y-2">
            <textarea
              data-discussion-message-editor
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void save();
                }
                if (event.key === "Escape") {
                  event.preventDefault();
                  setDraft(message.body);
                  setEditing(false);
                }
              }}
              className="min-h-[64px] w-full resize-y rounded-md border bg-background px-3 py-2 text-sm leading-6 shadow-sm outline-none focus:ring-2 focus:ring-ring/40"
              autoFocus
            />
            <div className="flex items-center justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
                {t("Cancel")}
              </Button>
              <Button size="sm" disabled={!draft.trim()} onClick={() => void save()}>
                {t("Save")}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div data-discussion-message-body className={variant === "panel" ? "mt-1" : undefined}>
              {body ?? <MessageBody message={message} directory={directory} callerUserId={callerUserId} markdown={enhanced} />}
            </div>
            {message.id.startsWith("pending:") && <span data-discussion-meta className="text-[10px] text-muted-foreground">{t("Sending…")}</span>}
            {edited && (
              <span data-discussion-meta className="text-[10px] text-muted-foreground">{t("(edited)")}</span>
            )}
            <ReactionChips
              message={message}
              directory={directory}
              callerUserId={callerUserId}
              onReact={onReact}
            />
          </>
        )}
        {footer}
      </div>

      {(onReact || onReply || canEdit || onDelete || enhanced) && !editing && !message.id.startsWith("pending:") && (
        <div
          className={cn(
            "absolute right-3 top-0",
            // Stay visible while one of the toolbar popovers is open — the
            // pointer is over the popover, not the row. Focus only reveals it
            // where there is hover: a tap focuses the row on a touch screen,
            // and `tapped` already owns that case.
            pickerOpen || menuOpen || tapped ? "block" : "hidden group-hover:block [@media(hover:hover)]:group-focus-within:block",
          )}
          data-message-toolbar
        >
          <div className="flex items-center gap-0.5 rounded-md border bg-background p-0.5 shadow-sm">
            {onReact && (
              <div className="relative">
                <button
                  type="button"
                  title={t("Add reaction")}
                  ref={setEmojiAnchor}
                  className="flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                  onClick={() => {
                    setPickerOpen((open) => !open);
                    setMenuOpen(false);
                  }}
                >
                  <span aria-hidden className="text-[13px] leading-none">😊</span>
                  {t("React")}
                </button>
                {pickerOpen && enhanced && <EmojiPicker anchor={emojiAnchor} onSelect={emoji => { setPickerOpen(false); setTapped(false); onReact(emoji); emojiAnchor?.focus(); }} onClose={() => setPickerOpen(false)} />}
                {pickerOpen && !enhanced && (
                  <div className="absolute right-0 top-full z-20 mt-1 flex gap-0.5 rounded-md border bg-popover p-1 shadow-md">
                    {REACTION_PALETTE.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        className="rounded p-1 text-sm leading-none hover:bg-muted"
                        onClick={() => {
                          setPickerOpen(false);
                          setTapped(false);
                          onReact(emoji);
                        }}
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {onReply && (
              <button
                type="button"
                title={t("Reply in thread")}
                className="flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => {
                  setTapped(false);
                  onReply();
                }}
              >
                <span aria-hidden className="text-[13px] leading-none">💬</span>
                {t("Reply")}
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                className="flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => {
                  setTapped(false);
                  setEditing(true);
                }}
              >
                <span aria-hidden className="text-[13px] leading-none">✏️</span>
                {t("Edit")}
              </button>
            )}
            {(onDelete || enhanced) && (
              <Popover open={menuOpen} onOpenChange={open => { setMenuOpen(open); if (open) setPickerOpen(false); }}>
                <PopoverTrigger
                  type="button"
                  aria-label={t("More")}
                  className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <MoreHorizontal className="size-3.5" />
                </PopoverTrigger>
                  <PopoverContent side="bottom" align="end" className="w-40 p-1">
                    {enhanced && <>
                      <button type="button" className="w-full rounded px-2 py-2 text-left text-xs hover:bg-muted" onClick={() => { setMenuOpen(false); void navigator.clipboard.writeText(fileTokensToPlainText(mentionsToPlainText(message.body))).then(() => toast.success(t("Copied"))).catch(() => toast.error(t("Could not copy. Please try again."))); }}>{t("Copy message")}</button>
                      {messageLink && <button type="button" className="w-full rounded px-2 py-2 text-left text-xs hover:bg-muted" onClick={() => { setMenuOpen(false); void navigator.clipboard.writeText(messageLink).then(() => toast.success(t("Link copied"))).catch(() => toast.error(t("Could not copy. Please try again."))); }}>{t("Copy link")}</button>}
                    </>}
                    {onDelete && <button
                      type="button"
                      className="w-full rounded px-2 py-1 text-left text-xs text-destructive hover:bg-muted"
                      onClick={() => {
                        setMenuOpen(false);
                        setConfirmingDelete(true);
                      }}
                    >
                      {t("Delete")}
                    </button>}
                  </PopoverContent>
              </Popover>
            )}
          </div>
        </div>
      )}

      {onDelete && (
        <Dialog open={confirmingDelete} onOpenChange={setConfirmingDelete}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{t("Delete this message?")}</DialogTitle>
              <DialogDescription>
                {replyCount > 0
                  ? replyCount === 1
                    ? t(
                        "This permanently deletes the message and the 1 reply in its thread. This can't be undone.",
                      )
                    : t(
                        "This permanently deletes the message and all {count} replies in its thread. This can't be undone.",
                        { count: replyCount },
                      )
                  : t("This permanently deletes the message. This can't be undone.")}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setConfirmingDelete(false)}>
                {t("Cancel")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={() => {
                  setConfirmingDelete(false);
                  onDelete(message.id);
                }}
              >
                <Trash2 className="size-3.5" />
                {t("Delete")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

/**
 * An agent mid-reply, rendered where its message will land.
 *
 * Deliberately shaped like the message it is about to become — same avatar
 * column, same name header, same left edge — with a typing bubble in place of
 * the body. That is the messaging-app idiom: the row doesn't announce a
 * background job, it holds the seat the answer will take, and swapping it for
 * the real message costs the reader no re-orientation.
 *
 * `status` is the run's, so the row can say the things that aren't typing: a
 * run parked on an approval is waiting on the *reader*, and dots that imply
 * otherwise would leave the two waiting on each other; an agent queued behind
 * another one mentioned in the same message (`waiting`) hasn't started, so it
 * shows its seat without a bubble.
 */
export function PendingAgentRow({
  author,
  status,
  progress,
  variant = "default",
}: {
  author: MessageAuthor;
  variant?: "default" | "panel";
  /** The run's status — `waiting_approval` and `waiting` read differently from working. */
  status?: string | null;
  progress?: string | null;
}): React.ReactElement {
  const t = useT();
  const blocked = status === "waiting_approval";
  const queued = status === "waiting";
  const notice = blocked || queued ? null : progress?.trim();
  // A tool-authored notice replaces the typing bubble. Approval always takes
  // precedence over the last work update.
  const note = blocked
    ? t("needs your approval")
    : queued ? t("waiting to reply") : notice ? t("Working…") : t("typing…");
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={
        blocked
          ? t("{agent} needs your approval", { agent: author.name })
          : queued
            ? t("{agent} is waiting to reply", { agent: author.name })
            : notice ? `${author.name}: ${notice}` : t("{agent} is typing", { agent: author.name })
      }
      className={cn("mt-2 flex gap-2.5 px-4 py-1", variant === "panel" && "mt-5 px-5")}
    >
      <div className={cn("w-8 shrink-0", variant === "panel" && "w-7")}>
        {author.isAgent && author.agentSlug ? (
          // The same picture as on its messages: profile card and account badge.
          <AgentProfileCard agentSlug={author.agentSlug} name={author.name} description={author.description}>
            <AuthorAvatar author={author} className={variant === "panel" ? "size-7 rounded-lg" : undefined} />
          </AgentProfileCard>
        ) : (
          <AuthorAvatar author={author} className={variant === "panel" ? "size-7 rounded-lg" : undefined} />
        )}
      </div>
      <div data-discussion-message-content className="min-w-0 flex-1 pb-0.5">
        <div className="flex items-center gap-2">
          <span data-discussion-author className={cn("text-sm font-semibold", variant === "panel" && "text-xs font-medium")}>{author.name}</span>
          <span data-discussion-meta className="truncate text-[11px] text-muted-foreground">{note}</span>
        </div>
        {/* Same bubble the chat transcript's dispatch reply wears — square
            top-left corner pointing at the avatar — so "someone is composing"
            looks the same wherever the product says it. */}
        {!queued && (
          <div className="mt-1 inline-flex max-w-full items-center rounded-2xl rounded-tl-md border border-border/60 bg-background px-3 py-2.5 shadow-sm">
            {notice ? (
              <p data-discussion-message-text className="whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">{notice}</p>
            ) : <TypingDots />}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The reactions under a message: one chip per emoji, count beside it, the
 * caller's own reactions highlighted. Clicking a chip toggles — same call as
 * picking from the palette.
 */
function ReactionChips({
  message,
  directory,
  callerUserId,
  onReact,
}: {
  message: DiscussionMessageData;
  directory: MentionDirectory;
  callerUserId: string | null;
  onReact?: (emoji: string) => void;
}): React.ReactElement | null {
  const reactions = React.useMemo(() => parseReactions(message.reactions), [message.reactions]);
  const entries = Object.entries(reactions).sort((a, b) => b[1].length - a[1].length);
  if (entries.length === 0) return null;
  const nameOf = (userId: string) =>
    directory.people.find((person) => person.userId === userId)?.name ?? null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1">
      {entries.map(([emoji, users]) => {
        const mine = callerUserId !== null && users.includes(callerUserId);
        const names = users.map(nameOf).filter(Boolean).join(", ");
        return (
          <button
            key={emoji}
            type="button"
            disabled={!onReact}
            onClick={() => onReact?.(emoji)}
            title={names || undefined}
            className={cn(
              "flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] leading-none transition-colors",
              mine
                ? "border-primary/40 bg-primary/10 text-foreground"
                : "bg-background text-muted-foreground hover:bg-muted",
            )}
          >
            <span className="text-[13px] leading-none">{emoji}</span>
            <span className="tabular-nums">{users.length}</span>
          </button>
        );
      })}
    </div>
  );
}
