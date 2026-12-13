"use client";

import {
  CopilotChatAssistantMessage,
  type CopilotChatAssistantMessageProps,
} from "@copilotkit/react-core/v2";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardType,
  Copy,
  CornerDownRight,
  GitFork,
  Lightbulb,
  Loader2,
  RotateCcw,
  Square,
} from "lucide-react";
import * as React from "react";
import { harden } from "rehype-harden";
import { defaultRehypePlugins } from "streamdown";

import { ModelIcon, ProjectsIcon } from "@/components/icons/emblems";

import { useChatForkContext } from "@/components/chat/chat-fork-context";
import { useChatRunRetryContext } from "@/components/chat/chat-run-retry-context";
import { useChatSendErrorContext } from "@/components/chat/chat-send-error-context";
import { AgentOsWorkingCursor } from "@/components/chat/agent-os-working-cursor";
import { ChatMarkdownFigureBlock } from "@/components/chat/markdown-figure-block";
import { MessageTime } from "@/components/chat/message-time";
import { MarkdownTableCell } from "@/components/markdown-figures/markdown-table-cell";
import {
  fileCardSubtitle,
  fileExtensionOf,
  KIND_ICON,
  KIND_TINT_VAR,
} from "@/components/chat/file-card-shared";
import {
  assistantMessageInLiveTurn,
  assistantMessageShowsCopyToolbar,
  assistantMessageShowsWorkingCursor,
  assistantProseIntroducesAskUser,
  AGENT_OS_STOPPED_RUN_MARKER,
  isApprovalStatusProse,
  isQueuedRunMarker,
  messageCreatedAt,
  MISSING_MODEL_KEY_REASON,
  parseAssistantErrorBody,
  parseReasoningPrefix,
  parseSendErrorBody,
  type AgentOsAssistantErrorPayload,
  type AgentOsSendErrorPayload,
  type ParsedReasoning,
} from "@/components/chat/message-transforms";
import {
  parseProjectRef,
  useWorkspaceFileRef,
} from "@/components/chat/workspace-file-ref-context";
import { useProjectNameById } from "@/components/projects/project-hooks";
import { projectUrl } from "@/components/projects/project-paths";
import { updateShellUrl } from "@/components/shell/navigation";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { openLocalModelStep } from "@/components/onboarding/local/open-model-step";
import { useWorkspaceApi, useWorkspaceSlug, workspaceApiPath } from "@/lib/api/workspace-fetch";
import { useWorkspaceFetchContext } from "@/lib/api/workspace-fetch-context";
import { WorkspaceHtmlFileCard } from "@/components/chat/workspace-html-file-card";
import { AudioCard } from "@/components/chat/audio-card";
import type { WorkspaceFileResponse } from "@/components/shell/types";
import { frontDoorLink, isLocalEdition } from "@/lib/local-edition";
import { markdownToPlainText } from "@/lib/chat/markdown-plain-text";
import { useLocale, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { pickRenderer } from "@/components/workspace-preview/dispatch";

// Deliberately minimal — a quiet one-line marker (tiny stop square + muted
// text), not a card: interrupting a run is a normal act, and a bordered box
// gave it far more visual weight than it deserves.
export function AgentOsStoppedRunNotice({ className }: { className?: string }) {
  const t = useT();
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "agent-os-run-stopped-notice my-1 inline-flex w-fit items-center gap-1.5 text-xs text-muted-foreground",
        className,
      )}
    >
      <Square aria-hidden="true" className="size-2 fill-current opacity-70" />
      <span>{t("Run stopped.")}</span>
    </div>
  );
}

/**
 * Shows the model's "thinking" for a turn. Driven by provider
 * `reasoning-start`/`-delta`/`-end` frames:
 *   - `active` with no text → a pulsing "Thinking…" pill (the silent
 *     reasoning window; e.g. unverified-OpenAI which sends markers only).
 *   - text present (Anthropic extended thinking, verified-OpenAI summaries)
 *     → an expandable disclosure. Auto-opens while still thinking, collapses
 *     once done, and respects a manual toggle.
 * Renders nothing once the turn is done and there was no thinking text.
 */
function AgentOsReasoningDisclosure({ reasoning }: { reasoning: ParsedReasoning }) {
  const t = useT();
  const text = reasoning.text.trim();
  const hasText = text.length > 0;
  const [override, setOverride] = React.useState<boolean | null>(null);
  if (!reasoning.active && !hasText) return null;

  // Done label carries the accumulated thinking time when we measured one
  // ("Thought for 12s"); sub-second or unmeasured turns fall back to "Thought".
  const seconds = Math.round((reasoning.durationMs ?? 0) / 1000);
  const label = reasoning.active
    ? t("Thinking…")
    : seconds >= 60
      ? t("Thought for {minutes}m {seconds}s", {
          minutes: Math.floor(seconds / 60),
          seconds: seconds % 60,
        })
      : seconds >= 1
        ? t("Thought for {seconds}s", { seconds })
        : t("Thought");

  const labelSpan = (
    <span
      className={cn(
        "agent-os-reasoning__label",
        reasoning.active && "agent-os-reasoning__label--active",
      )}
    >
      {label}
    </span>
  );

  if (!hasText) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="agent-os-reasoning agent-os-reasoning--pending my-1 inline-flex w-fit items-center gap-1.5 px-1.5 py-0.5 text-xs font-medium text-muted-foreground"
      >
        <ModelIcon className="size-3 animate-pulse" />
        {labelSpan}
      </div>
    );
  }

  const expanded = override ?? reasoning.active;
  return (
    <div className="agent-os-reasoning agent-os-reasoning--text my-1 flex max-w-xl flex-col">
      <button
        type="button"
        onClick={() => setOverride(() => !expanded)}
        aria-expanded={expanded}
        className="inline-flex w-fit items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <ModelIcon
          className={cn("size-3", reasoning.active && "animate-pulse")}
        />
        {labelSpan}
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "size-3 opacity-70 transition-transform duration-200 motion-reduce:transition-none",
            !expanded && "-rotate-90",
          )}
        />
      </button>
      {/* Always mounted so open/close animates via the grid-rows trick;
          `inert` keeps clipped content out of tab order while collapsed. */}
      <div
        inert={!expanded}
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none",
          expanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <div className="min-h-0 overflow-hidden">
          {/* Rail sits under the brain icon's center (6px row padding + half
              of the 12px icon → 12px in; the 2px border spans 11–13px). */}
          <div className="agent-os-reasoning__text mt-1 ml-[11px] break-words border-l-2 border-muted-foreground/15 py-0.5 pl-3 pr-2 text-xs leading-relaxed text-muted-foreground">
            <CopilotChatAssistantMessage.MarkdownRenderer
              content={text}
              className="agent-os-reasoning__markdown"
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Threshold above which an error `detail` body is collapsed behind a
 * "Show details" toggle. Real-world errors range from a 30-character
 * "Rate limited" line all the way to multi-thousand-character upstream
 * tool dumps (e.g. a Brave Search API doc paste arriving as the
 * `detail`). Inlining the long ones drowns the chat surface, so we
 * default-collapse anything beyond this length OR anything with
 * embedded newlines — both signal a structured payload rather than a
 * one-line message.
 */
const INLINE_DETAIL_MAX_CHARS = 240;

function detailNeedsCollapse(detail: string): boolean {
  return detail.length > INLINE_DETAIL_MAX_CHARS || /\r?\n/.test(detail);
}

// Same restraint as AgentOsStoppedRunNotice above: a quiet inline marker, not
// a bordered red box — a failed turn is information, not an alarm. The reason
// line carries the only destructive color; detail, hint, and actions hang
// under it in muted text, indented to the text edge of the icon.
function AgentOsInlineErrorCard({
  reason,
  detail,
  hint,
  statusBadge,
  className,
  action,
}: {
  reason: string;
  detail?: string;
  hint?: string;
  statusBadge?: string | null;
  className?: string;
  action?: React.ReactNode;
}) {
  const t = useT();
  const trimmedDetail = detail?.trim() ?? "";
  const collapsible = trimmedDetail.length > 0 && detailNeedsCollapse(trimmedDetail);
  const [expanded, setExpanded] = React.useState(false);
  return (
    <div
      role="alert"
      className={cn(
        "agent-os-inline-error-card my-1 flex max-w-xl flex-col gap-1 text-xs",
        className,
      )}
    >
      <div className="inline-flex flex-wrap items-center gap-1.5 text-destructive">
        <AlertCircle aria-hidden="true" className="size-3.5 shrink-0 opacity-80" />
        <span className="font-medium leading-snug">{t(reason)}</span>
        {statusBadge ? (
          <span className="text-[10px] font-medium uppercase tracking-wide opacity-70">
            {statusBadge}
          </span>
        ) : null}
      </div>
      {trimmedDetail.length > 0 ? (
        collapsible ? (
          <div className="flex flex-col gap-1 pl-5">
            <button
              type="button"
              onClick={() => setExpanded((value) => !value)}
              aria-expanded={expanded}
              className="inline-flex w-fit items-center gap-1 rounded-md py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {expanded ? (
                <ChevronDown className="size-3" />
              ) : (
                <ChevronRight className="size-3" />
              )}
              {expanded ? t("Hide details") : t("Show details")}
            </button>
            {expanded ? (
              <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-muted-foreground">
                {trimmedDetail}
              </pre>
            ) : null}
          </div>
        ) : (
          <p className="break-words pl-5 leading-relaxed text-muted-foreground">
            {trimmedDetail}
          </p>
        )
      ) : null}
      {hint ? (
        // No pl-5 here: the lightbulb sits in the same column as the reason
        // line's alert icon (icon 3.5 + gap-1.5 = the pl-5 text edge), so
        // icons and text each align down the notice.
        <p className="flex items-start gap-1.5 break-words leading-relaxed text-muted-foreground">
          <Lightbulb aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-amber-500/90" />
          <span>{t(hint)}</span>
        </p>
      ) : null}
      {action ? <div className="pl-5">{action}</div> : null}
    </div>
  );
}

/**
 * Renders the error card we show in place of the assistant bubble when
 * `POST /api/chat` fails. The error message gets a short, human-readable
 * heading, an optional collapsible detail line (server body / network
 * reason), and a Retry button when we still have the original payload in
 * `lastFailedSendRef`. Status code is exposed as a small caption to keep it
 * useful for debugging without screaming at the user.
 */
function AgentOsSendErrorCard({
  messageId,
  payload,
  className,
}: {
  messageId: string;
  payload: AgentOsSendErrorPayload;
  className?: string;
}) {
  const t = useT();
  const ctx = useChatSendErrorContext();
  const canRetry = payload.canRetry && (ctx?.canRetry(messageId) ?? false);
  const statusBadge =
    typeof payload.status === "number" && payload.status > 0
      ? `HTTP ${payload.status}`
      : payload.status === 0
        ? t("Network error")
        : null;
  return (
    <AgentOsInlineErrorCard
      className={cn("agent-os-send-error-card", className)}
      reason={payload.reason}
      detail={payload.detail}
      statusBadge={statusBadge}
      action={
        canRetry ? (
          <div className="mt-0.5">
            <button
              type="button"
              onClick={() => ctx?.retry(messageId)}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <RotateCcw className="size-3.5" />
              {t("Retry send")}
            </button>
          </div>
        ) : null
      }
    />
  );
}

/**
 * The card a failed run leaves in place of its reply. On the latest turn,
 * when a retry can help, it offers one (ChatRunRetryContext): "Try again"
 * sends the person's message again when the run failed before doing
 * anything, "Continue" asks the agent to pick up where it stopped when its
 * tools had already run.
 */
function AgentOsAssistantErrorCard({
  messageId,
  payload,
  className,
}: {
  messageId: string;
  payload: AgentOsAssistantErrorPayload;
  className?: string;
}) {
  const t = useT();
  const ctx = useChatRunRetryContext();
  const plan = messageId ? ctx?.planFor(messageId) ?? null : null;
  // No model to answer with: a local edition's person connects one on the
  // welcome's model step, so the card opens it. In the cloud the key is often
  // someone else's to add, and the hint says where it goes.
  const chooseModel = payload.reason === MISSING_MODEL_KEY_REASON && isLocalEdition();
  const buttonClass =
    "inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
  return (
    <AgentOsInlineErrorCard
      className={cn("agent-os-assistant-error-card", className)}
      reason={payload.reason}
      detail={payload.detail}
      hint={payload.hint}
      action={
        plan || chooseModel ? (
          <div className="mt-0.5 flex flex-wrap items-center gap-2">
            {chooseModel ? (
              <button type="button" onClick={openLocalModelStep} className={buttonClass}>
                <ModelIcon className="size-3.5" />
                {t("Choose a model")}
              </button>
            ) : null}
            {plan ? (
              <button type="button" onClick={() => ctx?.retry(messageId)} className={buttonClass}>
                {plan.kind === "retry" ? <RotateCcw className="size-3.5" /> : <CornerDownRight className="size-3.5" />}
                {t(plan.kind === "retry" ? "Try again" : "Continue")}
              </button>
            ) : null}
          </div>
        ) : null
      }
    />
  );
}

/**
 * Coerces a streamdown `code` element's `children` (string | ReactNode[])
 * into a single string. Inline code spans nearly always arrive as a
 * single text child, but render pipelines occasionally wrap text in
 * nested fragments (e.g. when KaTeX or sanitization passes mutate the
 * tree), so we walk the children defensively.
 */
function flattenCodeChildren(children: React.ReactNode): string {
  if (typeof children === "string") return children;
  return React.Children.toArray(children)
    .map((child) => (typeof child === "string" ? child : ""))
    .join("");
}

/**
 * Renders the agent-emitted workspace path as a rich attachment card
 * (shared visual chrome with the user-side `AgentOsDocumentChip` via
 * `file-card-shared`). Surfaces two things the older pill chip could
 * not:
 *   - File type at a glance (color-coded icon + "Table · CSV" subtitle)
 *   - More breathing room around long filenames, which were getting
 *     truncated unreadably in the old single-line chip.
 *
 * Click does what the pill did: open the preview modal AND highlight in
 * the tree (one motion to "look at this file").
 */
/**
 * Variant of the workspace file reference card. Both render the same rich
 * content — thumb + name + type subtitle — and differ only in WIDTH:
 *
 *   - `standalone`: the path was the only meaningful content of its
 *     paragraph (e.g. the agent ended a turn with the file path on its
 *     own line). Renders as the full-width card.
 *
 *   - `inline`: the path was mentioned alongside other text (mid-prose or
 *     in a labelled list item). Renders the same card but sized to hug its
 *     content (capped) instead of stretching full width, so it sits neatly
 *     next to the surrounding text.
 *
 * The distinction is detected at the parent paragraph level (see
 * `AgentOsAssistantParagraphOverride` + `ParagraphVariantContext`).
 */
const WorkspaceFileRefCard: React.FC<{
  resolved: { name: string; path: string; displayPath: string };
  rawToken: string;
  variant: "standalone" | "inline";
}> = ({ resolved, rawToken, variant }) => {
  const ctx = useWorkspaceFileRef();
  const t = useT();
  // Project citations (`projects/<id>/<okfPath>`) are knowledge references, not
  // files: they get the project icon and the project's NAME as the subtitle, and
  // the click navigates to the Projects surface (the file isn't in the chat
  // workspace tree).
  const projectRef = parseProjectRef(resolved.path);
  const projectName = useProjectNameById(projectRef?.projectId ?? null);
  const kind = pickRenderer({ name: resolved.name, path: resolved.path });
  const KindIcon = projectRef ? ProjectsIcon : KIND_ICON[kind];
  const subtitle = projectRef
    ? projectName
      ? `${t("Project")} · ${projectName}`
      : t("Project")
    : fileCardSubtitle({
        t,
        kind,
        extensionUpper: fileExtensionOf(resolved.name),
      });

  if (!ctx) return null;

  if (kind === "html" && !projectRef && ctx.agentSlug) {
    return (
      <WorkspaceHtmlFileCard
        key={`${ctx.agentSlug}:${resolved.path}`}
        agentSlug={ctx.agentSlug}
        file={resolved}
        onOpen={() => ctx.previewFile(rawToken)}
      />
    );
  }

  if (kind === "audio" && !projectRef && ctx.agentSlug) {
    return <WorkspaceAudioRefCard resolved={resolved} agentSlug={ctx.agentSlug} />;
  }

  return (
    <span
      className={cn(
        "agent-os-file-card agent-os-file-card--workspace-ref",
        variant === "inline" && "agent-os-file-card--inline",
      )}
      data-agent-os-workspace-ref="true"
      data-agent-os-variant={variant}
      data-kind={projectRef ? "project" : kind}
      style={
        {
          "--agent-os-file-card-tint": projectRef
            ? "var(--agent-os-tint-teal, oklch(0.6 0.11 195))"
            : KIND_TINT_VAR[kind],
        } as React.CSSProperties
      }
    >
      <button
        type="button"
        className="agent-os-file-card__main"
        title={resolved.displayPath}
        aria-label={`${t("Open preview")}: ${resolved.displayPath}`}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          ctx.previewFile(rawToken);
        }}
      >
        <span className="agent-os-file-card__thumb" aria-hidden="true">
          <KindIcon className="agent-os-file-card__thumb-icon" />
        </span>
        <span className="agent-os-file-card__text">
          <span className="agent-os-file-card__name">{resolved.name}</span>
          <span className="agent-os-file-card__meta">{subtitle}</span>
        </span>
      </button>
    </span>
  );
};

/**
 * An audio file the agent named in its reply (a voiced script, a recording it
 * cut) plays from a card right in the reply, instead of the quiet file pill
 * whose click opens the preview. The file stays on the agent computer until
 * someone presses play: then one call relays it to storage and the card plays
 * the presigned copy (which also seeks without another trip). Without a relay,
 * the app's own byte route serves it; the embed has no cookie for that route,
 * so it fetches the bytes once with its bearer instead.
 */
const WorkspaceAudioRefCard: React.FC<{
  resolved: { name: string; path: string; displayPath: string };
  agentSlug: string;
}> = ({ resolved, agentSlug }) => {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const inEmbed = Boolean(useWorkspaceFetchContext()?.getAuthHeaders);
  const metaPath = `/api/workspace/file?agent=${encodeURIComponent(agentSlug)}&path=${encodeURIComponent(resolved.path)}`;
  const loadSrc = React.useCallback(async () => {
    const res = await apiFetch(`${metaPath}&relay=1`, { cache: "no-store" });
    const body = (await res.json().catch(() => null)) as WorkspaceFileResponse | null;
    if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
    if (body?.relay?.kind === "file") return body.relay.url;
    if (!inEmbed) return workspaceApiPath(workspaceSlug, `${metaPath}&mode=inline`);
    const bytes = await apiFetch(`${metaPath}&mode=inline`, { cache: "no-store" });
    if (!bytes.ok) throw new Error(`HTTP ${bytes.status}`);
    return URL.createObjectURL(await bytes.blob());
  }, [apiFetch, inEmbed, metaPath, workspaceSlug]);
  return (
    <AudioCard
      name={resolved.name}
      loadSrc={loadSrc}
      downloadUrl={inEmbed ? undefined : workspaceApiPath(workspaceSlug, `${metaPath}&mode=download`)}
    />
  );
};

/**
 * Per-paragraph hint plumbed from `AgentOsAssistantParagraphOverride` down
 * to `AgentOsAssistantCodeOverride`. `singleCodeChild` is true when the
 * current `<p>` contains exactly one meaningful child — an inline code
 * span — so the code override knows the path mention "owns" its
 * paragraph and can render the full-width card. The default (`false`)
 * keeps mid-prose mentions compact.
 */
const ParagraphVariantContext = React.createContext<{ singleCodeChild: boolean }>({
  singleCodeChild: false,
});

const MarkdownAnchorContext = React.createContext(false);

/** A bare UUID becomes a link only after the caller's project list recognizes
 * it. Thread/run IDs and inaccessible projects keep their original code text. */
function ProjectIdLink({
  projectId,
  children,
}: {
  projectId: string;
  children: React.ReactNode;
}) {
  const workspaceSlug = useWorkspaceSlug();
  const projectName = useProjectNameById(projectId);
  if (!projectName) return children;

  const href = projectUrl(workspaceSlug, projectId, "overview");
  return (
    <a
      href={href}
      title={projectId}
      className="font-medium text-primary underline decoration-primary/40 underline-offset-4 hover:decoration-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      onClick={(event) => {
        event.stopPropagation();
        // Keep native new-tab/window behavior for modified clicks.
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        updateShellUrl(href);
      }}
    >
      <ProjectsIcon aria-hidden="true" className="mr-1 inline-block size-3.5 align-[-0.125em]" />
      {projectName}
    </a>
  );
}

type HastNode = {
  type?: string;
  tagName?: string;
  value?: string;
  properties?: { className?: unknown };
  children?: HastNode[];
};

function isWhitespaceTextNode(node: HastNode): boolean {
  return (
    node.type === "text" &&
    typeof node.value === "string" &&
    node.value.trim().length === 0
  );
}

function isInlineCodeElement(node: HastNode): boolean {
  if (node.type !== "element" || node.tagName !== "code") return false;
  const raw = node.properties?.className;
  const classes = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(/\s+/)
      : [];
  return !classes.some(
    (entry) => typeof entry === "string" && entry.startsWith("language-"),
  );
}

function paragraphHasOnlyInlineCodeChild(node: unknown): boolean {
  const paragraph = node as HastNode | undefined;
  if (!paragraph || paragraph.type !== "element" || paragraph.tagName !== "p")
    return false;
  const meaningful = (paragraph.children ?? []).filter(
    (child) => !isWhitespaceTextNode(child),
  );
  return meaningful.length === 1 && isInlineCodeElement(meaningful[0]);
}

const AgentOsAssistantParagraphOverride: React.FC<
  React.HTMLAttributes<HTMLParagraphElement> & { node?: unknown }
> = ({ node, children, ...rest }) => {
  const singleCodeChild = paragraphHasOnlyInlineCodeChild(node);
  return (
    <ParagraphVariantContext.Provider value={{ singleCodeChild }}>
      <p {...rest}>{children}</p>
    </ParagraphVariantContext.Provider>
  );
};

/**
 * Inline `<code>` override for the assistant markdown stream. When the
 * span's text resolves to a workspace path (e.g. `outputs/foo.csv`
 * rendered relative to the current thread), we swap it for the rich
 * attachment card above. Anything that doesn't look like a workspace
 * path or a known project ID falls back to a regular `<code>` element so
 * prose like `process.env.X` keeps its monospace styling.
 *
 * react-markdown v9 (used by streamdown) routes both inline and fenced
 * `code` through the same component, so we treat anything with a
 * `language-*` className or embedded newlines as a block code span and
 * leave it alone — only true inline backtick spans are eligible.
 */
const AgentOsAssistantCodeOverride: React.FC<
  React.HTMLAttributes<HTMLElement> & { node?: unknown }
> = ({ node: _node, className, children, ...rest }) => {
  const ctx = useWorkspaceFileRef();
  const paragraphCtx = React.useContext(ParagraphVariantContext);
  const insideAnchor = React.useContext(MarkdownAnchorContext);
  const text = flattenCodeChildren(children);
  const isBlock =
    /\blanguage-/.test(className ?? "") || /[\r\n]/.test(text);
  const resolved =
    !isBlock && !insideAnchor && ctx && text.length > 0 ? ctx.resolvePath(text) : null;

  if (resolved && ctx) {
    const variant: "standalone" | "inline" = paragraphCtx.singleCodeChild
      ? "standalone"
      : "inline";
    return (
      <WorkspaceFileRefCard
        resolved={resolved}
        rawToken={text}
        variant={variant}
      />
    );
  }

  const code = (
    <code className={className} {...rest}>
      {children}
    </code>
  );
  const token = text.trim();
  if (
    !isBlock &&
    !insideAnchor &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)
  ) {
    return <ProjectIdLink projectId={token.toLowerCase()}>{code}</ProjectIdLink>;
  }
  return code;
};

/**
 * Normalize a markdown link href into a workspace-path candidate. Models
 * habitually emit generated-file links as `sandbox:` URIs (the
 * code-interpreter convention), e.g.
 * `[report.md](sandbox:/users/<seg>/workspace/<thread>/report.md)` — strip
 * the scheme, percent-decoding (remark encodes non-ASCII filenames), and
 * leading slashes so the result can run through `resolvePath`. External
 * (http/mailto/…) hrefs return null — they are not workspace candidates.
 */
function workspacePathFromHref(href: string | undefined): string | null {
  if (!href) return null;
  let raw = href.trim();
  // Unwrap the sentinel origin harden resolved bare-relative hrefs against
  // (see AGENT_OS_REHYPE_PLUGINS) — what follows it is the workspace path.
  if (raw.toLowerCase().startsWith(`${WORKSPACE_LINK_ORIGIN}/`)) {
    raw = raw.slice(WORKSPACE_LINK_ORIGIN.length);
  }
  if (/^(https?|mailto|tel):/i.test(raw)) return null;
  raw = raw.replace(/^sandbox:/i, "");
  try {
    raw = decodeURIComponent(raw);
  } catch {
    // Malformed escapes — keep the raw string; resolvePath will reject it.
  }
  raw = raw.replace(/^\/+/, "");
  return raw || null;
}

/**
 * Sentinel origin for streamdown's link hardening. rehype-harden rewrites
 * blocked links at the AST level (span + " [blocked]" text) BEFORE component
 * overrides run — and with no defaultOrigin a bare-relative href (`users/…`,
 * no leading slash — a shape models often emit for workspace files) cannot
 * even be parsed, so it always took that block path. Giving harden this
 * origin lets those hrefs parse and survive as
 * `http://workspace.invalid/users/…`, which `workspacePathFromHref` unwraps
 * back into a workspace path. `.invalid` is an IETF reserved TLD, so the
 * sentinel can never collide with a real link, and it only ever reaches the
 * DOM if path resolution fails (where the override renders a span, not a
 * link).
 */
const WORKSPACE_LINK_ORIGIN = "http://workspace.invalid";

/**
 * Streamdown's default rehype pipeline with one change: harden is
 * reconfigured (same wildcard allow-lists) to parse relative links against
 * the sentinel origin above, and to degrade anything still blocked
 * (`javascript:` etc.) to its readable text instead of appending a dead
 * " [blocked]" label. Module-level so the array identity is stable across
 * renders — streamdown memoizes per-block on it.
 */
const AGENT_OS_REHYPE_PLUGINS = Object.values({
  ...defaultRehypePlugins,
  harden: [
    harden,
    {
      allowedImagePrefixes: ["*"],
      allowedLinkPrefixes: ["*"],
      allowedProtocols: ["*"],
      allowDataImages: true,
      defaultOrigin: WORKSPACE_LINK_ORIGIN,
      linkBlockPolicy: "text-only",
      imageBlockPolicy: "text-only",
    },
  ] satisfies [typeof harden, Parameters<typeof harden>[0]],
});

/**
 * Anchor override for the assistant markdown stream. Streamdown hardens
 * links to http(s), so a `sandbox:`/relative href — the way models link
 * the files they just wrote — rendered as a dead "[blocked]" label. When
 * the href resolves to a workspace path we swap the link for the same
 * preview card inline code paths get; http(s) links stay real links; any
 * other scheme keeps its readable text without a dead link.
 */
const AgentOsAssistantAnchorOverride: React.FC<
  React.AnchorHTMLAttributes<HTMLAnchorElement> & { node?: unknown }
> = ({ node: _node, href, children, ...rest }) => {
  const ctx = useWorkspaceFileRef();
  const candidate = workspacePathFromHref(href);
  const resolved = candidate && ctx ? ctx.resolvePath(candidate) : null;
  if (resolved && ctx && candidate) {
    return (
      <WorkspaceFileRefCard resolved={resolved} rawToken={candidate} variant="inline" />
    );
  }
  // A sentinel-origin href that failed workspace resolution must not fall
  // through to the real-link branch — workspace.invalid is not navigable.
  if (href?.toLowerCase().startsWith(`${WORKSPACE_LINK_ORIGIN}/`)) {
    return <span {...rest}>{children}</span>;
  }
  if (href && /^https?:\/\//i.test(href)) {
    return (
      <a href={frontDoorLink(href)} target="_blank" rel="noopener noreferrer nofollow" {...rest}>
        <MarkdownAnchorContext.Provider value={true}>
          {children}
        </MarkdownAnchorContext.Provider>
      </a>
    );
  }
  return <span {...rest}>{children}</span>;
};

/**
 * Custom markdown renderer for assistant bubbles. Wraps CopilotKit's
 * default `MarkdownRenderer` (built on streamdown) and injects our
 * `code` slot override so inline workspace paths become preview chips,
 * plus the anchor override so workspace-file links (sandbox:/relative
 * hrefs) become the same cards instead of streamdown's "[blocked]",
 * plus `AGENT_OS_REHYPE_PLUGINS` so bare-relative hrefs (`users/…`) survive
 * link hardening long enough for that override to see them at all.
 *
 * Shared by the reply bubble (below, which adds the body class) and by
 * `AgentOsMarkdown`, which draws the agent's words inside a card.
 */
const AgentOsMarkdownRenderer: typeof CopilotChatAssistantMessage.MarkdownRenderer = (props) => {
  const { components, ...rest } = props;
  return (
    <CopilotChatAssistantMessage.MarkdownRenderer
      {...rest}
      rehypePlugins={AGENT_OS_REHYPE_PLUGINS}
      BlockComponent={ChatMarkdownFigureBlock}
      components={{
        ...(components ?? {}),
        code: AgentOsAssistantCodeOverride,
        p: AgentOsAssistantParagraphOverride,
        a: AgentOsAssistantAnchorOverride,
        td: MarkdownTableCell,
      }}
    />
  );
};

/** The reply bubble's renderer: its styling lives on `.agent-os-copilot-assistant-body`. */
const AgentOsAssistantMarkdownRenderer: typeof CopilotChatAssistantMessage.MarkdownRenderer = ({
  className,
  ...props
}) => (
  <AgentOsMarkdownRenderer {...props} className={cn("agent-os-copilot-assistant-body", className)} />
);

/**
 * The agent's own Markdown drawn inside a card, such as the question on an
 * `ask_user` card: the same links, file cards, code, lists and tables as its
 * replies. The `prose` box is the one CopilotKit puts around a reply, which is
 * what styles links, bold and code. `.agent-os-card-markdown` sets the card's
 * type and trims the space above the first block and below the last. It is
 * not the reply body's class on purpose: rules for progress notes and
 * resolved approvals reach that class from the message a card sits in, and
 * would dim or hide the card's text.
 */
export function AgentOsMarkdown({ content, className }: { content: string; className?: string }) {
  return (
    <div className="cpk:prose cpk:max-w-full cpk:break-words cpk:dark:prose-invert">
      <AgentOsMarkdownRenderer content={content} className={cn("agent-os-card-markdown", className)} />
    </div>
  );
}

type ReplyCopyFormat = "markdown" | "text";

/**
 * Copy, fork + time under a turn's final reply, revealed on hover (always
 * shown on touch screens, which have no hover). Two copy buttons, one click
 * each: the reply as Markdown (as written) and as plain text (what a person
 * reads, for pasting where Markdown would show as symbols). Fork starts a new
 * chat holding this one up to here (docs/chat-fork.md), where the person may
 * fork it (ChatForkContext). The time is when the agent began writing the
 * reply, with the full date in its tooltip.
 */
function AgentOsReplyFooter({
  messageId,
  content,
  createdAt,
}: {
  messageId: string;
  content: string;
  createdAt: string | null;
}) {
  const { t } = useLocale();
  const forkCtx = useChatForkContext();
  const forking = forkCtx !== null && forkCtx.forkingRowId === messageId;
  const forkLabel = forking ? t("Forking…") : t("Fork from this reply");
  const [copied, setCopied] = React.useState<ReplyCopyFormat | null>(null);
  const copyTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );
  const copy = async (format: ReplyCopyFormat) => {
    try {
      await navigator.clipboard.writeText(
        format === "markdown" ? content : markdownToPlainText(content),
      );
      setCopied(format);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(null), 2000);
    } catch {
      // Clipboard denied (insecure context, permissions): the reply is still
      // selectable, so the button just stays as it was.
    }
  };
  const copyButtons: { format: ReplyCopyFormat; label: string; Icon: typeof Copy }[] = [
    { format: "markdown", label: t("Copy as Markdown"), Icon: Copy },
    { format: "text", label: t("Copy as plain text"), Icon: ClipboardType },
  ];
  return (
    <div className="agent-os-reply-footer">
      {copyButtons.map(({ format, label, Icon }) => {
        const buttonLabel = copied === format ? t("Copied") : label;
        return (
          <Tooltip key={format}>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  onClick={() => void copy(format)}
                  aria-label={buttonLabel}
                  className="agent-os-reply-footer__button"
                >
                  {copied === format ? (
                    <Check aria-hidden="true" className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Icon aria-hidden="true" className="size-3.5" />
                  )}
                </button>
              }
            />
            <TooltipContent side="bottom">{buttonLabel}</TooltipContent>
          </Tooltip>
        );
      })}
      {forkCtx && messageId ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={() => forkCtx.fork(messageId)}
                // One fork at a time: a second press would make a second chat.
                disabled={forkCtx.forkingRowId !== null}
                aria-label={forkLabel}
                data-fork-reply=""
                className="agent-os-reply-footer__button"
              >
                {forking ? (
                  <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
                ) : (
                  <GitFork aria-hidden="true" className="size-3.5" />
                )}
              </button>
            }
          />
          <TooltipContent side="bottom">{forkLabel}</TooltipContent>
        </Tooltip>
      ) : null}
      <MessageTime createdAt={createdAt} className="agent-os-reply-footer__time" />
    </div>
  );
}

/**
 * Renders a compact status chip for user-cancelled runs instead of a lone
 * "Stopped." paragraph in the assistant markdown stream.
 *
 * Note: CopilotKit's `assistantMessage` slot accepts either a config object
 * (className/markdownRenderer/toolbar) or a drop-in subclass of
 * `CopilotChatAssistantMessage`. A plain function alone fails type-checking
 * because `SlotValue<typeof CopilotChatAssistantMessage>` requires the
 * static slot members (MarkdownRenderer, Toolbar, CopyButton, …) the
 * original component re-exports. `withCopilotAssistantStatics` below
 * splices those statics back onto our wrapper so the slot wiring stays
 * type-safe without us re-declaring every sub-component.
 */
function AgentOsCopilotAssistantMessageBase({
  className,
  markdownRenderer,
  toolbar,
  ...props
}: CopilotChatAssistantMessageProps) {
  const rawContent =
    typeof props.message.content === "string" ? props.message.content : "";
  // Peel off the turn's reasoning (if any) and render the rest of the bubble
  // from the stripped body so the CopilotKit markdown renderer never sees our
  // marker line.
  const { reasoning, rest: content } = parseReasoningPrefix(rawContent);
  const strippedMessage =
    reasoning != null ? { ...props.message, content } : props.message;
  // CopilotKit's own toolbar stays off everywhere; the final prose bubble of a
  // finished turn gets `AgentOsReplyFooter` (copy + time) instead. The same
  // predicate drives the progress-note dimming below.
  const isFinalAssistantProse = assistantMessageShowsCopyToolbar(
    strippedMessage,
    props.messages,
  );
  // Reasoning window with no answer text yet (live "Thinking…", or a
  // marker-only step): show just the indicator, no empty prose bubble.
  if (reasoning != null && content.trim().length === 0) {
    return (
      <div className={cn("agent-os-copilot-assistant-message", className)}>
        <AgentOsReasoningDisclosure reasoning={reasoning} />
      </div>
    );
  }
  if (content === AGENT_OS_STOPPED_RUN_MARKER) {
    return (
      <div className={cn("agent-os-copilot-assistant-message", className)}>
        <AgentOsStoppedRunNotice />
      </div>
    );
  }
  // The list's loading animation carries the queue status.
  if (isQueuedRunMarker(content)) return null;
  const sendError = parseSendErrorBody(content);
  if (sendError) {
    return (
      <div className={cn("agent-os-copilot-assistant-message", className)}>
        <AgentOsSendErrorCard
          messageId={typeof props.message.id === "string" ? props.message.id : ""}
          payload={sendError}
        />
      </div>
    );
  }
  const assistantError = parseAssistantErrorBody(content);
  if (assistantError) {
    return (
      <div className={cn("agent-os-copilot-assistant-message", className)}>
        <AgentOsAssistantErrorCard
          messageId={typeof props.message.id === "string" ? props.message.id : ""}
          payload={assistantError}
        />
      </div>
    );
  }
  const approvalOnly = isApprovalStatusProse(content);
  // Prose that leads straight into an `ask_user` card carries the question's
  // substance (option rationale, tables) — keep the normal answer styling
  // even though a later chunk (the agent's closing line after the call) makes
  // it technically mid-turn.
  const introducesAskUser =
    !isFinalAssistantProse &&
    assistantProseIntroducesAskUser(strippedMessage, props.messages);
  const isProgressNote =
    content.trim().length > 0 &&
    !isFinalAssistantProse &&
    !approvalOnly &&
    !introducesAskUser;
  const bubble = (
    <CopilotChatAssistantMessage
      {...props}
      toolbarVisible={false}
      message={
        approvalOnly
          ? { ...props.message, content: "" }
          : strippedMessage
      }
      className={cn(
        "agent-os-copilot-assistant-message",
        approvalOnly && "agent-os-copilot-assistant-message--approval-tool-only",
        isProgressNote && "agent-os-copilot-assistant-message--progress",
        isFinalAssistantProse && !approvalOnly &&
          "agent-os-copilot-assistant-message--final",
        className,
      )}
      markdownRenderer={
        typeof markdownRenderer === "string"
          ? markdownRenderer
          : typeof markdownRenderer === "function"
            ? markdownRenderer
            : AgentOsAssistantMarkdownRenderer
      }
      toolbar={
        typeof toolbar === "string"
          ? toolbar
          : {
              className: "agent-os-copilot-message-toolbar",
              ...(toolbar && typeof toolbar === "object" ? toolbar : {}),
            }
      }
    />
  );
  // Progress stays readable while streaming and when the turn activity is reopened.
  const showFooter =
    isFinalAssistantProse &&
    !approvalOnly &&
    !assistantMessageInLiveTurn(strippedMessage, props.messages, props.isRunning);
  const showWorking = assistantMessageShowsWorkingCursor(props.message, props.messages, props.isRunning);
  // Keep the bubble at the same React path when the turn finishes. Inserting
  // this wrapper only for the footer remounted Streamdown, whose first paint
  // is empty, collapsing the transcript before the Markdown reappeared.
  const body = (
    <div className="agent-os-reply-with-footer">
      {bubble}
      {(showFooter || showWorking) && (
        <div className="agent-os-reply-status">
          {showWorking ? <AgentOsWorkingCursor /> : (
            <AgentOsReplyFooter
              messageId={typeof props.message.id === "string" ? props.message.id : ""}
              content={content}
              createdAt={messageCreatedAt(props.message)}
            />
          )}
        </div>
      )}
    </div>
  );
  if (reasoning != null) {
    return (
      <div className={cn("agent-os-copilot-assistant-message-with-reasoning flex flex-col", className)}>
        <AgentOsReasoningDisclosure reasoning={reasoning} />
        {body}
      </div>
    );
  }
  return body;
}

export const AgentOsCopilotAssistantMessage: typeof CopilotChatAssistantMessage =
  Object.assign(AgentOsCopilotAssistantMessageBase, CopilotChatAssistantMessage);
