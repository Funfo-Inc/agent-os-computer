"use client";

import * as React from "react";
import {
  AtSign,
  Check,
  ChevronDown,
  Copy,
  Lock,
  MessageCircleQuestion,
  Paperclip,
  Phone,
  ShieldCheck,
  ShieldX,
  TerminalSquare,
  ShoppingBag,
  SquareSlash,
  Undo2,
} from "lucide-react";
import { twMerge } from "tailwind-merge";

import {
  CopilotChatAttachmentRenderer,
  CopilotChatUserMessage,
  type CopilotChatUserMessageProps,
} from "@copilotkit/react-core/v2";
import type {
  AudioInputPart,
  DocumentInputPart,
  ImageInputPart,
  UserMessage,
  VideoInputPart,
} from "@ag-ui/core";

import { CODING_REPOSITORY_TAG, MAC_FOLDER_TAG } from "@/lib/chat/coding-repository";
import { BackgroundRunEvent } from "./background-run-event";
import { claudeCompletionFromBody } from "@/lib/chat/claude-activity-completion";
import type { AttachmentPreview } from "@/components/chat/attachment-preview-dialog";
import {
  normalizeFilename,
  scopeFileReferenceLookup,
  tokenizeFileReferences,
  unreferencedDocuments,
  userMessageFiles,
  type FileReferenceSegment,
  type InlineFileReferenceLookup,
} from "./user-message-files";
import { userMessageCopyText } from "./user-message-copy";
import { UserMessageMarkdown } from "./user-message-markdown";
import { AgentOsMarkdown } from "./agent-os-copilot-assistant-message";
import { MessageTime } from "./message-time";
import { messageCreatedAt } from "./message-transforms";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  AGENT_MENTION_TAG,
  CALL_HAND_OFF_TAG,
  CLAUDE_CODE_COMMAND_TAG,
  PROCESS_FOLLOW_UP_TAG,
  TEMPLATE_BLOCK_TAGS,
  USE_SKILL_TAG,
  isHiddenOnlyContent,
  isHiddenTemplateTag,
  splitTemplateBlocks,
  templateBlockLabel,
} from "@/components/chat/slash-command-templates";
import {
  COLLAPSED_MESSAGE_MAX_HEIGHT,
  createOverflowTracker,
} from "@/components/chat/user-message-overflow";
import {
  parseAnswerMessage,
  type AgentQuestionPayload,
} from "@/lib/agent-questions/validation";
import { parseSigninSavedMessage } from "@/lib/connections/browser-signin-message";
import { parseSiteAllowMessage } from "@/lib/connections/browser-site-allow";
import { parseProductSelection } from "@/lib/chat/product-selection";
import { formatProductCny } from "@/lib/chat/visual-artifact";
import { parseTakeoverHandbackMessage } from "@/lib/connections/browser-takeover-message";
import { isLocalEdition } from "@/lib/local-edition";
import { parseChannelConnectedMessage } from "@/lib/connections/channel-connected-message";
import { parseConnectionConnectedMessage } from "@/lib/connections/connection-connected-message";
import { useT } from "@/lib/i18n";
import { AddAsTestContext } from "@/components/agents/evals/test-editor";
import { SkillsIcon, TestsIcon } from "@/components/icons/emblems";
import { useLongPressReveal } from "@/hooks/use-long-press-reveal";
import { AudioCard } from "@/components/chat/audio-card";

// Documents render once as inline pills in the bubble. Image/video parts
// keep their media previews, and audio plays from a card (`AudioCard`). The scoped lookup prefers this message's
// uploads over same-named files from previous turns; legacy references can
// still resolve against the thread-wide context.

type MediaPart =
  | ImageInputPart
  | AudioInputPart
  | VideoInputPart
  | DocumentInputPart;

type InlineFileReferenceContextValue = {
  lookup: InlineFileReferenceLookup;
  onPreview?: (preview: AttachmentPreview) => void;
  documents?: AttachmentPreview[];
};

type SenderAttribution = {
  senderLabel?: string | null;
  senderAvatarUrl?: string | null;
  senderIsOwner?: boolean | null;
};

/** Initials for a sender with no picture: first letters of the first two words. */
function senderInitials(label: string | undefined): string {
  const parts = (label ?? "").split(/[\s@._-]+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return ((parts[0][0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase();
}

const InlineFileReferenceContext =
  React.createContext<InlineFileReferenceContextValue | null>(null);

/**
 * Lookup of every known thread attachment, keyed by normalized filename.
 * Used both by the message bubble renderer (to turn `📎 filename` tokens
 * into clickable chips) and by the composer textarea overlay (to highlight
 * the same tokens while the user is typing).
 */
export function useInlineFileReferenceLookup(): InlineFileReferenceLookup {
  return (
    React.useContext(InlineFileReferenceContext)?.lookup ?? {
      byFilename: new Map(),
    }
  );
}

/**
 * Provider that builds a thread-wide filename → AttachmentPreview map
 * from every attachment ever sent in the conversation, so a `📎 filename`
 * token can resolve a file that was originally uploaded on an earlier
 * turn (not the one we're currently rendering).
 */
export function InlineFileReferenceProvider({
  attachments,
  onPreview,
  children,
}: {
  attachments: AttachmentPreview[];
  onPreview: (preview: AttachmentPreview) => void;
  children: React.ReactNode;
}) {
  const value = React.useMemo<InlineFileReferenceContextValue>(() => {
    const byFilename = new Map<string, AttachmentPreview>();
    for (const a of attachments) {
      const key = normalizeFilename(a.filename);
      if (!key || byFilename.has(key)) continue;
      byFilename.set(key, a);
    }
    return { lookup: { byFilename }, onPreview };
  }, [attachments, onPreview]);
  return (
    <InlineFileReferenceContext.Provider value={value}>
      {children}
    </InlineFileReferenceContext.Provider>
  );
}

/**
 * The thread's ask_user questions keyed by their answer-topic
 * (`answerTopicKey`), rebuilt by `ChatConversationDetail` from stored tool
 * calls. Lets an answer bubble's caption pop up the full question that was
 * asked. `null` (or a miss) degrades to a static caption.
 */
export const AskedQuestionsContext = React.createContext<ReadonlyMap<
  string,
  AgentQuestionPayload
> | null>(null);

type Segment = FileReferenceSegment | { kind: "template"; id: string; body: string };

const InlineFileRefChip: React.FC<{
  preview: AttachmentPreview;
  rawToken: string;
}> = ({ preview, rawToken }) => {
  const ctx = React.useContext(InlineFileReferenceContext);
  const t = useT();
  const dot = preview.filename.lastIndexOf(".");
  const hasExtension = dot > 0 && dot < preview.filename.length - 1;
  return (
    <button
      type="button"
      // `not-prose`: the bubble is a CopilotKit `prose` block, whose rule gives
      // every <img> 2em above and below. On a picture's thumbnail that made the
      // pill 68px tall next to a PDF's 24px.
      className="agent-os-inline-file-ref not-prose"
      disabled={!ctx?.onPreview || !preview.previewUrl}
      data-agent-os-inline-file-ref="true"
      data-filename={preview.filename}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        ctx?.onPreview?.(preview);
      }}
      title={preview.filename}
      aria-label={t("Preview {name}", { name: rawToken.replace(/^📎\s*/, "") })}
    >
      {preview.mimeType.startsWith("image/") ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={preview.downloadUrl}
          alt=""
          className="agent-os-inline-file-ref__icon agent-os-inline-file-ref__thumb"
        />
      ) : (
        <Paperclip aria-hidden="true" className="agent-os-inline-file-ref__icon" />
      )}
      <span className="agent-os-inline-file-ref__name">
        {hasExtension ? preview.filename.slice(0, dot) : preview.filename}
      </span>
      {hasExtension ? <span className="agent-os-inline-file-ref__extension">{preview.filename.slice(dot)}</span> : null}
    </button>
  );
};

/**
 * A slash command's canned prompt inside a sent message, shown as the same
 * pill the composer pinned before sending rather than as the raw
 * `<create-skill>…</create-skill>` block. Click to read what was actually
 * sent — the tags and prompt text are still in the transcript verbatim,
 * this only changes how the bubble displays them.
 */
const TemplateBlockChip: React.FC<{ id: string; body: string }> = ({
  id,
  body,
}) => {
  const t = useT();
  const [expanded, setExpanded] = React.useState(false);
  // Two kinds of composed block reach this chip: a slash command's canned
  // prompt, and the dispatch instruction an `@agent` mention appends. A slash
  // command needs its name spelled out; a mention doesn't — the `@` the user
  // typed is already right above it in the same bubble, so the icon alone says
  // it, and the label goes to the tooltip/screen reader instead.
  // A third: the opening of a run a phone call handed off, which the owner
  // never typed — it gets a named chip, not a raw tag.
  // A fourth: the instruction a `$skill` appends. Like a mention, the `$id`
  // the user typed is right above it, so it is an icon-only chip too.
  const isMention = id === AGENT_MENTION_TAG;
  const isSkill = id === USE_SKILL_TAG;
  // A sixth: the note a Claude Code command appends. The `/command` the user
  // typed starts the same bubble, so an icon is enough here too.
  const isClaudeCode = id === CLAUDE_CODE_COMMAND_TAG;
  const isCallHandOff = id === CALL_HAND_OFF_TAG;
  // A fifth: the turn the agent computer started when a background command the
  // agent was waiting for finished. Nobody typed that either.
  const isRunFinished = id === PROCESS_FOLLOW_UP_TAG;
  const iconOnly = isMention || isSkill || isClaudeCode;
  const Icon = isMention
    ? AtSign
    : isSkill
      ? SkillsIcon
      : isCallHandOff
        ? Phone
        : isRunFinished
          ? TerminalSquare
          : SquareSlash;
  const label = isMention
    ? expanded
      ? t("Hide the handoff instructions")
      : t("Show the handoff instructions")
    : isSkill
      ? expanded
        ? t("Hide the skill instructions")
        : t("Show the skill instructions")
      : isClaudeCode
        ? expanded
          ? t("Hide the Claude Code instructions")
          : t("Show the Claude Code instructions")
      : expanded
        ? t("Hide the command prompt")
        : t("Show the command prompt");
  return (
    <span className="my-1 flex flex-col items-start gap-1 whitespace-normal">
      <button
        type="button"
        aria-expanded={expanded}
        title={label}
        aria-label={iconOnly ? label : undefined}
        onClick={() => setExpanded((open) => !open)}
        className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-full border border-border/70 bg-background/60 px-2 py-0.5 text-xs font-medium text-foreground/80 transition-colors hover:text-foreground"
      >
        <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        {iconOnly ? null : (
          <span className="truncate">
            {isCallHandOff ? t("Call follow-up") : isRunFinished ? t("Run finished") : templateBlockLabel(id, t)}
          </span>
        )}
        <ChevronDown
          aria-hidden
          className={twMerge(
            "size-3 shrink-0 text-muted-foreground transition-transform",
            expanded && "rotate-180",
          )}
        />
      </button>
      {expanded ? (
        <span className="block w-full border-l-2 border-border pl-2 text-xs leading-5 whitespace-pre-wrap text-muted-foreground">
          {isRunFinished ? claudeCompletionFromBody(body)?.details ?? body : body}
        </span>
      ) : null}
    </span>
  );
};

const InlineFileReferenceMessageRenderer: React.FC<{
  content: string;
  className?: string;
}> = ({ content, className }) => {
  const ctx = React.useContext(InlineFileReferenceContext);
  const t = useT();
  // An ask_user card answer arrives as "[Answer: <topic>] <body>"
  // (composeAnswerMessage). The transcript keeps that plain text for every
  // other surface; here we lift the topic into a caption row and render only
  // the body as the message, so the bubble reads as a reply, not markup.
  const answerMeta = React.useMemo(() => parseAnswerMessage(content), [content]);
  // Same treatment for the sign-in card's confirmation turn
  // ("[Saved sign-in: …]" from composeSigninSavedMessage): the agent needs the
  // plain text, the human gets a chip.
  const signinMeta = React.useMemo(() => parseSigninSavedMessage(content), [content]);
  // And for the "allow this sign-in on a new site?" card's answer
  // ("[Allowed sign-in …]" / "[Not allowed: sign-in …]").
  const siteAllowMeta = React.useMemo(() => parseSiteAllowMessage(content), [content]);
  // And for the take-control card's hand-back turn ("[Browser handed back …]"
  // from composeTakeoverHandbackMessage): plain text for the agent, chip here.
  const productSelection = React.useMemo(() => parseProductSelection(content), [content]);
  const handbackMeta = React.useMemo(() => parseTakeoverHandbackMessage(content), [content]);
  // And for the connect card's confirmation turn ("[Connected: …]" from
  // composeConnectionConnectedMessage) — plain text for the agent, chip here.
  // The channel card's ("[Channel connected: …]") gets the same chip, the
  // bot people will find standing in for the account.
  const connectedMeta = React.useMemo(() => {
    const connection = parseConnectionConnectedMessage(content);
    if (connection) return { brand: connection.brand, account: connection.account };
    const channel = parseChannelConnectedMessage(content);
    return channel ? { brand: channel.brand, account: channel.bot } : null;
  }, [content]);
  const bodyText = answerMeta?.body ?? content;
  const askedQuestions = React.useContext(AskedQuestionsContext);
  const answeredQuestion = answerMeta
    ? (askedQuestions?.get(answerMeta.topic) ?? null)
    : null;
  const segments = React.useMemo<Segment[]>(() => {
    // A slash command's block collapses to a chip; the text around it still
    // goes through the file-reference tokenizer. The chip is its own block
    // element, so the blank line the block was separated by would read as a
    // gap — trim the newlines that touched it.
    const parts = splitTemplateBlocks(bodyText, TEMPLATE_BLOCK_TAGS);
    const occurrences = new Map<string, number>();
    const rendered = parts.flatMap<Segment>((part, index) => {
      if (part.kind === "template") {
        // The dock's reply instruction and the intro kickoff are plumbing,
        // never shown.
        if (isHiddenTemplateTag(part.id)) return [];
        // Where a coding message works (a folder on the Mac, a GitHub
        // repository) is on the chat's row in the list and in the message
        // box's picker, so the bubble doesn't repeat it under every message.
        if (part.id === MAC_FOLDER_TAG || part.id === CODING_REPOSITORY_TAG) return [];
        return [{ kind: "template", id: part.id, body: part.body }];
      }
      let text = part.text;
      if (parts[index - 1]?.kind === "template") text = text.replace(/^\n+/, "");
      if (parts[index + 1]?.kind === "template") text = text.replace(/\n+$/, "");
      if (text.length === 0) return [];
      if (!ctx || ctx.lookup.byFilename.size === 0) {
        return [{ kind: "text", text }];
      }
      return tokenizeFileReferences(text, ctx.lookup, occurrences);
    });
    const missing = unreferencedDocuments(ctx?.documents ?? [], rendered);
    // Their own paragraph: a single new line after a list or a quote would
    // carry the chip into its last item.
    if (missing.length && rendered.length) rendered.push({ kind: "text", text: "\n\n" });
    for (const preview of missing) {
      rendered.push({ kind: "ref", preview, rawToken: `📎 ${preview.filename}` });
    }
    return rendered;
  }, [bodyText, ctx]);

  // Text and its file chips read as Markdown; a command's chip stays a block
  // of its own between the runs.
  const blocks = React.useMemo(() => {
    const out: Array<
      | { kind: "markdown"; segments: FileReferenceSegment[] }
      | { kind: "template"; id: string; body: string }
    > = [];
    for (const seg of segments) {
      if (seg.kind === "template") {
        out.push(seg);
        continue;
      }
      const last = out[out.length - 1];
      if (last?.kind === "markdown") last.segments.push(seg);
      else out.push({ kind: "markdown", segments: [seg] });
    }
    return out;
  }, [segments]);

  const contentRef = React.useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = React.useState(false);
  const [overflowing, setOverflowing] = React.useState(false);
  // One tracker per mounted bubble, so its decision always matches the state.
  const [trackOverflow] = React.useState(() => createOverflowTracker(setOverflowing));

  // Measure the content's natural height against the clamp so the toggle only
  // shows for genuinely long messages. `scrollHeight` reports the full content
  // height even while `max-height` is clamping it, so this stays accurate in
  // both the collapsed and expanded states. useLayoutEffect measures before
  // paint, so a long message clamps without a flash of full text first.
  // The tracker adds hysteresis so the collapse's own reflow can't flip the
  // decision back and forth, and only sets state when the decision flips.
  // Keyed on the text, not `segments`: segments change identity with the
  // thread's attachment list, which is rebuilt on every transcript update,
  // and any height change that follows (a file token resolving to a chip)
  // reaches the ResizeObserver anyway.
  React.useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const measure = () => trackOverflow(el.scrollHeight);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    // Bubble width changes (side-panel drag, window resize) reflow the text and
    // change its height, so re-measure whenever the content box resizes.
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [bodyText, segments.length, trackOverflow]);

  const collapsed = overflowing && !expanded;

  // A media-only message already has its preview above the bubble.
  if (segments.length === 0) return null;

  if (connectedMeta) {
    // Machine-composed connect confirmation — no human prose to show, so the
    // bubble becomes the chip: which connection, which account, done.
    return (
      <div
        className={twMerge(
          "cpk:bg-muted cpk:relative cpk:max-w-[80%] cpk:rounded-[18px] cpk:px-3.5 cpk:py-1.5 cpk:inline-block",
          "agent-os-copilot-user-bubble",
          className,
        )}
      >
        <span className="flex items-center gap-1.5 whitespace-normal text-xs leading-5">
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full bg-emerald-500"
          />
          <span className="shrink-0 font-medium text-emerald-800 dark:text-emerald-300">
            {t("Connected: {brand}", { brand: t(connectedMeta.brand) })}
          </span>
          {connectedMeta.account ? (
            <span className="min-w-0 truncate text-[11px] text-muted-foreground">
              {connectedMeta.account}
            </span>
          ) : null}
        </span>
      </div>
    );
  }

  if (productSelection) {
    return <div className={twMerge(
      "cpk:bg-muted cpk:relative cpk:max-w-[80%] cpk:rounded-[18px] cpk:px-3.5 cpk:py-2 cpk:inline-block",
      "agent-os-copilot-user-bubble", className,
    )}>
      <span className="flex items-center gap-1.5 text-xs font-medium"><ShoppingBag aria-hidden className="size-3.5 shrink-0" />{t("Buy this for me")}</span>
      <p className="mt-1 break-words text-xs leading-5">{productSelection.product} · {productSelection.site}</p>
      <p className="mt-1 text-[12px] leading-5 text-muted-foreground">{t("Payment total")} JPY ¥{productSelection.payment.toLocaleString("ja-JP")}{productSelection.shippingUnknown && ` ${t("+ shipping")}`}</p>
      {productSelection.cnyExchangeRate && <p className="mt-1 text-[12px] leading-5 text-muted-foreground">≈ {formatProductCny(productSelection.payment, productSelection.cnyExchangeRate)}{productSelection.shippingUnknown && ` ${t("+ shipping")}`}</p>}
      <p className="mt-1 text-[12px] leading-5 text-muted-foreground">{t("Final order pending confirmation")}</p>
    </div>;
  }

  if (handbackMeta) {
    // Machine-composed like the sign-in chip below: the bubble IS the chip.
    let host = handbackMeta.url;
    try {
      host = handbackMeta.url ? new URL(handbackMeta.url).host : "";
    } catch {
      /* not a URL; show it as is */
    }
    return (
      <div
        className={twMerge(
          "cpk:bg-muted cpk:relative cpk:max-w-[80%] cpk:rounded-[18px] cpk:px-3.5 cpk:py-1.5 cpk:inline-block",
          "agent-os-copilot-user-bubble",
          className,
        )}
      >
        <span className="flex items-center gap-1.5 whitespace-normal text-xs leading-5">
          <Undo2 aria-hidden="true" className="size-3 shrink-0 text-sky-600 dark:text-sky-400" />
          <span className="shrink-0 font-medium text-sky-800 dark:text-sky-300">
            {/* On a person's own computer nothing was handed over: the browser is shared all along. */}
            {isLocalEdition() ? t("Done in the browser") : t("Browser handed back")}
          </span>
          {host ? (
            <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground" title={handbackMeta.url}>
              {host}
            </span>
          ) : null}
        </span>
      </div>
    );
  }

  if (siteAllowMeta) {
    // Machine-composed like the sign-in chip below: the bubble IS the chip.
    const Icon = siteAllowMeta.allowed ? ShieldCheck : ShieldX;
    return (
      <div
        className={twMerge(
          "cpk:bg-muted cpk:relative cpk:max-w-[80%] cpk:rounded-[18px] cpk:px-3.5 cpk:py-1.5 cpk:inline-block",
          "agent-os-copilot-user-bubble",
          className,
        )}
      >
        <span className="flex items-center gap-1.5 whitespace-normal text-xs leading-5">
          <Icon
            aria-hidden="true"
            className={
              siteAllowMeta.allowed
                ? "size-3 shrink-0 text-emerald-600 dark:text-emerald-400"
                : "size-3 shrink-0 text-muted-foreground"
            }
          />
          <span
            className={
              siteAllowMeta.allowed
                ? "shrink-0 font-medium text-emerald-800 dark:text-emerald-300"
                : "shrink-0 font-medium text-foreground/80"
            }
          >
            {siteAllowMeta.allowed
              ? t("Sign-in allowed on {host}", { host: siteAllowMeta.host })
              : t("Sign-in not allowed on {host}", { host: siteAllowMeta.host })}
          </span>
          <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground">{siteAllowMeta.label}</span>
        </span>
      </div>
    );
  }

  if (signinMeta) {
    // The whole turn is machine-composed — there is no human prose to show, so
    // the bubble becomes the chip itself: what was saved, for whom, done.
    return (
      <div
        className={twMerge(
          "cpk:bg-muted cpk:relative cpk:max-w-[80%] cpk:rounded-[18px] cpk:px-3.5 cpk:py-1.5 cpk:inline-block",
          "agent-os-copilot-user-bubble",
          className,
        )}
      >
        <span className="flex items-center gap-1.5 whitespace-normal text-xs leading-5">
          <Lock
            aria-hidden="true"
            className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400"
          />
          <span className="shrink-0 font-medium text-emerald-800 dark:text-emerald-300">
            {t("Sign-in saved")}
          </span>
          <span className="shrink-0 font-mono text-[11px]">{signinMeta.label}</span>
          {signinMeta.username ? (
            <span className="min-w-0 truncate text-[11px] text-muted-foreground">
              {signinMeta.username}
            </span>
          ) : null}
        </span>
      </div>
    );
  }

  return (
    <div
      className={twMerge(
        // Mirror CopilotKit's default MessageRenderer base classes so the
        // bubble keeps the same look. `agent-os-copilot-user-bubble` is the
        // app-level classname previously passed via the slot config.
        "cpk:prose cpk:dark:prose-invert cpk:bg-muted cpk:relative cpk:max-w-[80%] cpk:rounded-[18px] cpk:px-4 cpk:py-1.5 cpk:data-[multiline]:py-3 cpk:inline-block cpk:whitespace-pre-wrap",
        "agent-os-copilot-user-bubble",
        collapsed && "agent-os-copilot-user-bubble--collapsed",
        className,
      )}
    >
      {answerMeta ? (
        // Caption tying the reply to its question card — same sky accent as
        // the ask_user card. `whitespace-normal` counters the bubble's
        // pre-wrap so the caption never inherits stray line breaks. When the
        // question is recoverable from the thread's tool calls, the caption
        // becomes a popover trigger showing exactly what was asked (question
        // text + options, chosen ones highlighted); otherwise it's static.
        answeredQuestion ? (
          <Popover>
            <PopoverTrigger
              className="mb-1.5 flex w-full cursor-pointer items-center gap-1.5 whitespace-normal border-b border-sky-500/20 pb-1.5 text-left text-[11px] font-medium text-sky-700 transition-colors hover:text-sky-900 dark:text-sky-300 dark:hover:text-sky-100"
              title={t("Show the question")}
            >
              <MessageCircleQuestion aria-hidden="true" className="size-3 shrink-0" />
              <span className="min-w-0 truncate">{answerMeta.topic}</span>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-96 max-w-[min(24rem,90vw)] whitespace-normal">
              <AgentOsMarkdown content={answeredQuestion.question} />
              {answeredQuestion.options.length > 0 ? (
                <div className="mt-2 flex flex-col gap-1">
                  {answeredQuestion.options.map((option) => {
                    const chosen = bodyText.includes(option.label);
                    return (
                      <div
                        key={option.label}
                        className={twMerge(
                          "rounded-md border px-2 py-1 text-xs",
                          chosen
                            ? "border-sky-500/50 bg-sky-500/10"
                            : "border-border/60 text-muted-foreground",
                        )}
                      >
                        <span className="flex items-center gap-1.5 font-medium">
                          {chosen ? (
                            <Check className="size-3 shrink-0 text-sky-600 dark:text-sky-400" />
                          ) : null}
                          <span className="min-w-0">{option.label}</span>
                        </span>
                        {option.description ? (
                          <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">
                            {option.description}
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </PopoverContent>
          </Popover>
        ) : (
          <div
            className="mb-1.5 flex items-center gap-1.5 whitespace-normal border-b border-sky-500/20 pb-1.5 text-[11px] font-medium text-sky-700 dark:text-sky-300"
            title={t("Answer to: {topic}", { topic: answerMeta.topic })}
          >
            <MessageCircleQuestion aria-hidden="true" className="size-3 shrink-0" />
            <span className="min-w-0 truncate">{answerMeta.topic}</span>
          </div>
        )
      ) : null}
      <div
        ref={contentRef}
        className="agent-os-user-bubble-content"
        style={
          collapsed
            ? { maxHeight: COLLAPSED_MESSAGE_MAX_HEIGHT }
            : undefined
        }
      >
        {blocks.map((block, idx) =>
          block.kind === "template" ? (
            <TemplateBlockChip key={idx} id={block.id} body={block.body} />
          ) : (
            <UserMessageMarkdown
              key={idx}
              segments={block.segments.map((seg) =>
                seg.kind === "text"
                  ? seg
                  : {
                      kind: "chip" as const,
                      chip: <InlineFileRefChip preview={seg.preview} rawToken={seg.rawToken} />,
                    },
              )}
            />
          ),
        )}
      </div>
      {overflowing && (
        <button
          type="button"
          className="agent-os-user-bubble-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? t("Show less") : t("Show more")}
        </button>
      )}
    </div>
  );
};

function flattenUserMessageContent(content?: UserMessage["content"]): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  return content
    .map((part) => {
      if (
        part &&
        typeof part === "object" &&
        "type" in part &&
        (part as { type?: unknown }).type === "text" &&
        typeof (part as { text?: unknown }).text === "string"
      ) {
        return (part as { text: string }).text;
      }
      return "";
    })
    .filter((text) => text.length > 0)
    .join("\n");
}

function getMediaParts(content: UserMessage["content"]): MediaPart[] {
  if (!content || typeof content === "string") return [];
  return content.filter(
    (part): part is MediaPart =>
      part.type === "image" ||
      part.type === "audio" ||
      part.type === "video" ||
      part.type === "document",
  );
}

/** A playable address for an attachment: its URL, or its inline bytes as a data URL. */
function mediaSourceUrl(source: MediaPart["source"]): string {
  return source.type === "data" ? `data:${source.mimeType};base64,${source.value}` : source.value;
}

function getFilename(part: MediaPart): string | undefined {
  const meta = part.metadata;
  if (
    meta != null &&
    typeof meta === "object" &&
    "filename" in meta &&
    typeof (meta as { filename?: unknown }).filename === "string"
  ) {
    return (meta as { filename: string }).filename;
  }
  return undefined;
}

/**
 * An icon button under a user message, named by its tooltip on hover (and
 * its aria-label for screen readers and touch, where tooltips don't open).
 * Styled like the copy buttons under a reply.
 */
const UserMessageActionButton: React.FC<{
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ label, onClick, children }) => (
  <Tooltip>
    <TooltipTrigger
      render={
        <button
          type="button"
          onClick={onClick}
          aria-label={label}
          className="agent-os-reply-footer__button"
        >
          {children}
        </button>
      }
    />
    <TooltipContent side="bottom">{label}</TooltipContent>
  </Tooltip>
);

const UserMessageCopyButton: React.FC<{ text: string }> = ({ text }) => {
  const t = useT();
  const [copied, setCopied] = React.useState(false);
  const copyTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard denied (insecure context, permissions): the message is
      // still selectable, so the button just stays as it was.
    }
  };
  return (
    <UserMessageActionButton label={copied ? t("Copied") : t("Copy")} onClick={() => void copy()}>
      {copied ? (
        <Check aria-hidden="true" className="size-3.5 text-emerald-600 dark:text-emerald-400" />
      ) : (
        <Copy aria-hidden="true" className="size-3.5" />
      )}
    </UserMessageActionButton>
  );
};

const AgentOsCopilotUserMessageBase: React.FC<CopilotChatUserMessageProps> = ({
  className,
  ...props
}) => {
  const t = useT();
  const addAsTest = React.useContext(AddAsTestContext);
  // Touch screens have no hover, so the Copy / Add as test buttons show after
  // a long press on the message instead (see `.agent-os-user-message-actions`
  // in globals.css).
  const actionsReveal = useLongPressReveal<HTMLDivElement>();
  const thread = React.useContext(InlineFileReferenceContext);
  const files = React.useMemo(() => {
    const { files, documents } = userMessageFiles(props.message.content);
    return {
      lookup: scopeFileReferenceLookup(thread?.lookup ?? { byFilename: new Map() }, files),
      documents,
      onPreview: thread?.onPreview,
    };
  }, [props.message.content, thread]);
  return (
    <InlineFileReferenceContext.Provider value={files}>
      <CopilotChatUserMessage
        {...props}
        className={twMerge("agent-os-copilot-user-message", className)}
        messageRenderer={InlineFileReferenceMessageRenderer}
        toolbar={{ className: "agent-os-copilot-message-toolbar" }}
      >
        {({ messageRenderer, toolbar, message }) => {
          const mediaParts = getMediaParts(message.content).filter((part) => part.type !== "document");
          const text = flattenUserMessageContent(message.content).trim();
          if (mediaParts.length === 0 && files.documents.length === 0 && text.startsWith(`<${PROCESS_FOLLOW_UP_TAG}>`)) {
            const parts = splitTemplateBlocks(text, [PROCESS_FOLLOW_UP_TAG]);
            if (parts.length === 1 && parts[0].kind === "template") {
              return <BackgroundRunEvent body={parts[0].body} messageId={message.id} />;
            }
          }
          // A turn the UI composed entirely on its own (a specialist's intro
          // kickoff) has nothing the person wrote: draw no bubble, so the
          // conversation opens on the agent's message.
          if (
            mediaParts.length === 0 && files.documents.length === 0 &&
            isHiddenOnlyContent(text)
          ) {
            return null;
          }
          const sender = message as UserMessage & SenderAttribution;
          // Only a shared member's message names its sender; the owner's own
          // messages carry no header, so the name and picture are what tells
          // a "someone else wrote this" bubble apart.
          const showSharedSender = sender.senderIsOwner === false;
          const senderLabel = sender.senderLabel?.trim() || undefined;
          const senderAvatarUrl = sender.senderAvatarUrl?.trim() || undefined;
          const testPrompt = text;
          // Connection confirmations and other UI-generated control messages
          // are not prompts a person would send as a standalone test.
          const testable = testPrompt && !isHiddenOnlyContent(testPrompt) &&
            !parseSigninSavedMessage(testPrompt) && !parseSiteAllowMessage(testPrompt) && !parseTakeoverHandbackMessage(testPrompt) &&
            !parseChannelConnectedMessage(testPrompt) && !parseConnectionConnectedMessage(testPrompt) &&
            !parseAnswerMessage(testPrompt) && !parseProductSelection(testPrompt);
          const showAddAsTest = Boolean(addAsTest && testable);
          const copyText = userMessageCopyText(flattenUserMessageContent(message.content));
          const createdAt = messageCreatedAt(message);
          const showActions = Boolean(copyText) || showAddAsTest || Boolean(createdAt);
          return (
            <div
              ref={actionsReveal.ref}
              {...(showActions ? actionsReveal.handlers : null)}
              data-actions-revealed={showActions && actionsReveal.revealed ? "" : undefined}
              data-testid="copilot-user-message"
              className={twMerge(
                "copilotKitMessage copilotKitUserMessage cpk:flex cpk:flex-col cpk:items-end cpk:group cpk:pt-10",
                "agent-os-copilot-user-message",
                className,
              )}
              data-message-id={message.id}
            >
              {mediaParts.length > 0 && (
                <div className="cpk:flex cpk:flex-row cpk:flex-wrap cpk:justify-end cpk:gap-2 cpk:mb-2">
                  {mediaParts.map((part, index) => {
                    if (part.type === "audio") {
                      const src = mediaSourceUrl(part.source);
                      return (
                        <AudioCard
                          key={index}
                          name={getFilename(part) ?? t("Audio")}
                          src={src}
                          downloadUrl={src}
                        />
                      );
                    }
                    return (
                      <CopilotChatAttachmentRenderer
                        key={index}
                        type={part.type}
                        source={part.source}
                        filename={getFilename(part)}
                      />
                    );
                  })}
                </div>
              )}
              {showSharedSender && (
                <div
                  data-testid="copilot-user-message-sender"
                  className="mb-1 flex max-w-[80%] items-center gap-1.5 self-end"
                  title={senderLabel}
                >
                  <span className="truncate text-[11px] font-medium text-muted-foreground">
                    {senderLabel ?? t("Shared member")}
                  </span>
                  <Avatar className="size-5">
                    {senderAvatarUrl ? <AvatarImage src={senderAvatarUrl} alt="" /> : null}
                    <AvatarFallback className="text-[10px] font-medium">
                      {senderInitials(senderLabel)}
                    </AvatarFallback>
                  </Avatar>
                </div>
              )}
              {messageRenderer}
              {toolbar}
              {showActions ? (
                <div className="agent-os-user-message-actions">
                  <MessageTime createdAt={createdAt} className="agent-os-user-message-actions__time" />
                  {copyText ? <UserMessageCopyButton text={copyText} /> : null}
                  {addAsTest && showAddAsTest ? (
                    <UserMessageActionButton
                      label={t("Add as test")}
                      onClick={() => {
                        actionsReveal.hide();
                        addAsTest({ prompt: testPrompt });
                      }}
                    >
                      <TestsIcon aria-hidden="true" className="size-3.5" />
                    </UserMessageActionButton>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        }}
      </CopilotChatUserMessage>
    </InlineFileReferenceContext.Provider>
  );
};

export const AgentOsCopilotUserMessage: typeof CopilotChatUserMessage =
  Object.assign(AgentOsCopilotUserMessageBase, CopilotChatUserMessage);
