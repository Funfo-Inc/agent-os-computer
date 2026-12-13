"use client";

import { useDefaultRenderTool } from "@copilotkit/react-core/v2";
import {
  AlertCircle,
  ChevronRight,
  Circle,
  CircleCheck,
  CircleDot,
  ExternalLink,
  FileText,
  ListTodo,
  Loader2,
  X,
} from "lucide-react";
import * as React from "react";

import {
  AGENT_DISPATCH_TOOL_NAMES,
  CopilotAgentDispatchCard,
} from "@/components/chat/agent-dispatch-card";
import {
  ApprovalArgsView,
  ApprovalStreamContext,
  CopilotApprovalToolCard,
} from "@/components/chat/approval-tool-card";
import { CopilotAskUserCard } from "@/components/chat/ask-user-card";
import { withoutLiveStepsLine } from "@/lib/chat/coding-live-steps";
import { CopilotBrowserSigninCard } from "@/components/chat/browser-signin-card";
import { CopilotSiteAllowCard } from "@/components/chat/browser-site-allow-card";
import { siteApprovalFromToolOutput } from "@/lib/connections/browser-site-allow";
import { CopilotBrowserTakeoverCard } from "@/components/chat/browser-takeover-card";
import { CopilotChannelRequestCard } from "@/components/chat/channel-request-card";
import { CopilotConnectionRequestCard } from "@/components/chat/connection-request-card";
import { CopilotShowHtmlCard } from "@/components/chat/html-block-card";
import { GeneratedImageTile } from "@/components/chat/generated-image-tile";
import { CopilotVisualArtifactCard } from "@/components/chat/visual-artifact-card";
import { QrCard } from "@/components/chat/qr-card";
import { ReplyButtonsCard } from "@/components/chat/reply-buttons-card";
import {
  CopilotRunStateContext,
  useStoppedToolOverride,
} from "@/components/chat/run-state-context";
import {
  CopilotTalentOfferCard,
  talentOfferCardRenders,
} from "@/components/chat/talent-offer-card";
import { TiktokPostingPage } from "@/components/chat/tiktok-posting-page";
import { tiktokFormIdFromResult, tiktokPostArgs } from "@/lib/tiktok/post-settings";
import { useWorkspaceFileRef } from "@/components/chat/workspace-file-ref-context";
import { assistantErrorPayloadFromProse } from "@/components/chat/message-transforms";
import {
  isPlainObject,
  prettyJson,
} from "@/components/chat/stream-parsers";
import { buildModuleUrl } from "@/components/shell/navigation";
import { subagentCardCalls, type SubagentCardCall } from "@/lib/chat/subagent-cards";
import { pickString, toolCallSummary } from "@/lib/chat/tool-call-summary";
import { Badge } from "@/components/ui/badge";
import { SHOW_HTML_TOOL_ID } from "@/lib/chat/html-block";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { toolDisplayName } from "@/lib/chat/tool-display-name";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export { ApprovalStreamContext };
export { CopilotRunStateContext };

/** CopilotKit uses `complete` for any settled tool message, including failures. */
function toolResultIndicatesError(result?: string): boolean {
  const text = result?.trim();
  if (!text) return false;
  if (looksLikeJson(text)) {
    return jsonResultIndicatesError(text);
  }
  if (/^(?:unknown error|tool failed\.?)$/i.test(text)) return true;
  if (assistantErrorPayloadFromProse(text)) return true;
  if (/^(?:Error|Gemini ).*(?:failed|error|exhausted|quota)/i.test(text)) return true;
  if (/rate limit(?:ed| exceeded)|quota (?:exhausted|exceeded)|RESOURCE_EXHAUSTED|You exceeded your current quota/i.test(text)) {
    return true;
  }
  if (/"code"\s*:\s*429/.test(text)) return true;
  return false;
}

/**
 * Settled cards skip the Arguments section entirely for argument-less tools
 * (e.g. `gbp_auth_setup`) — an italic "No arguments" placeholder is dead
 * space under a header that already names the tool. Only consulted once the
 * call has settled; while streaming the section stays (args may still arrive).
 */
function hasToolArgs(parameters: unknown): boolean {
  if (parameters == null) return false;
  if (isPlainObject(parameters)) return Object.keys(parameters).length > 0;
  if (typeof parameters === "string") {
    const text = parameters.trim();
    return text.length > 0 && text !== "{}" && text !== "null";
  }
  return true;
}

function looksLikeJson(text: string): boolean {
  return (
    (text.startsWith("{") && text.endsWith("}")) ||
    (text.startsWith("[") && text.endsWith("]"))
  );
}

function jsonResultIndicatesError(text: string): boolean {
  try {
    const value = JSON.parse(text) as unknown;
    return jsonValueIndicatesError(value);
  } catch {
    return false;
  }
}

function jsonValueIndicatesError(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  const status = value.status;
  if (
    status === "error" ||
    status === "err" ||
    status === "failed" ||
    status === "failure"
  ) {
    return true;
  }
  if (typeof value.ok === "boolean" && value.ok === false) return true;
  if (typeof value.success === "boolean" && value.success === false) return true;
  if (typeof value.code === "number" && value.code >= 400) return true;
  if (typeof value.statusCode === "number" && value.statusCode >= 400) return true;

  const error = value.error;
  if (typeof error === "string" && error.trim().length > 0) return true;
  if (isPlainObject(error)) return true;
  return false;
}

// Numeric count for badges and zero-result styling.
function toolResultCountNumber(result: string | undefined): number | null {
  if (!result) return null;
  const text = result.trim();
  if (!text || !(text.startsWith("{") || text.startsWith("["))) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (Array.isArray(value)) return value.length;
  if (!isPlainObject(value)) return null;
  if (Array.isArray(value.results)) return value.results.length;
  if (Array.isArray(value.urls)) return value.urls.length;
  if (Array.isArray(value.matches)) return value.matches.length;
  if (Array.isArray(value.todos)) return value.todos.length;
  if (Array.isArray(value.items)) return value.items.length;
  if (Array.isArray(value.entries)) return value.entries.length;
  if (Array.isArray(value.files)) return value.files.length;
  return null;
}

// Short, glanceable count for the row badge — e.g. "5 results" for a
// Brave search, "exit 1" for an execute_command run, or null when the
// result doesn't have a meaningful summary number.
function toolResultCountLabel(result: string | undefined): string | null {
  if (!result) return null;
  const text = result.trim();
  if (!text || !(text.startsWith("{") || text.startsWith("["))) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (Array.isArray(value)) {
    return value.length === 0 ? "empty" : `${value.length} items`;
  }
  if (!isPlainObject(value)) return null;
  const count = toolResultCountNumber(result);
  if (count === null) {
    const exitCode = value.exit_code ?? value.exitCode;
    if (typeof exitCode === "number") {
      return exitCode === 0 ? "ok" : `exit ${exitCode}`;
    }
    return null;
  }
  if (Array.isArray(value.results)) return `${count} results`;
  if (Array.isArray(value.urls)) return `${count} urls`;
  if (Array.isArray(value.matches)) return `${count} matches`;
  if (Array.isArray(value.todos)) return `${count} todos`;
  if (Array.isArray(value.items)) return `${count} items`;
  if (Array.isArray(value.entries)) return `${count} entries`;
  if (Array.isArray(value.files)) return `${count} files`;
  return null;
}

export function AgentOsCopilotToolRenderers() {
  useDefaultRenderTool(
    {
      render: (props) => {
        const { name, parameters, status, result } = props;
        // CopilotKit spreads the whole renderer payload — including
        // `toolCallId` — but its wildcard prop type only declares the four
        // fields above (see `useRenderTool`, which builds
        // `{ ...props, parameters: props.args }`). The generic card needs the
        // id to know whether it is still the newest thing in the thread.
        const rawToolCallId = (props as unknown as { toolCallId?: unknown })
          .toolCallId;
        const toolCallId =
          typeof rawToolCallId === "string" ? rawToolCallId : undefined;
        // The `agent_run` family is a conversation between agents, so it
        // renders as one — an outgoing message and the teammate's reply —
        // instead of the generic args/result tool card.
        if (AGENT_DISPATCH_TOOL_NAMES.has(name)) {
          return (
            <CopilotAgentDispatchCard
              name={name}
              parameters={parameters}
              status={status}
              result={result}
              toolCallId={toolCallId}
            />
          );
        }
        if (name === "tiktok_post" && status === "complete") {
          const id = tiktokFormIdFromResult(typeof result === "string" ? safeParseJson(result) : result);
          const args = tiktokPostArgs(parameters);
          if (id && args) return <TiktokPostingPage key={id} id={id} args={args} initialStatus="ready" inline />;
        }
        if (name === "mastra_approval") {
          return (
            <CopilotApprovalToolCard
              parameters={parameters}
              status={status}
              result={result}
            />
          );
        }
        // `write_todos` and `read_todos` share the same `{ path, count, todos }`
        // shape — render them as an always-visible checklist instead of the
        // collapsed JSON card so the user can see plan progress at a glance.
        if (name === "write_todos" || name === "read_todos") {
          return (
            <CopilotTodosToolCard
              name={name}
              parameters={parameters}
              status={status}
              result={result}
            />
          );
        }
        // `show_qr` is the SINGLE, canonical way any agent surfaces a
        // verification / device-login URL (Lark config, user login, scope
        // grant). It renders a scannable QR from its call args. We deliberately
        // do NOT also auto-render a QR from the `lark_auth_setup` result: two
        // QR-rendering paths for the same URL is exactly what double-showed the
        // config QR. One path, agent calls it explicitly, one QR per link.
        if (name === "show_qr") {
          return <CopilotShowQrCard parameters={parameters} />;
        }
        // `reply_buttons` only runs on messaging-channel turns; it shows up
        // here in the conversations the web app mirrors from Lark/Slack/Teams.
        // Draw the same link buttons the agent put under its reply.
        if (name === "reply_buttons") {
          return <ReplyButtonsCard parameters={parameters} />;
        }
        // `ask_user` renders an interactive options card: the pick is recorded
        // on the control plane and sent back as the user's next turn (the tool
        // itself already ended the agent's turn — two-turn pattern, no
        // suspension; docs/plans/ask-user-tool.md).
        if (name === "ask_user") {
          return <CopilotAskUserCard parameters={parameters} result={result} />;
        }
        // `browser_request_signin` renders a secure sign-in form: what the
        // user types goes straight to the encrypted runtime store via the
        // browser-credential lane — never into the thread — and the agent
        // gets a plain "saved" confirmation as the next user turn.
        if (name === "browser_request_signin") {
          return <CopilotBrowserSigninCard parameters={parameters} result={result} />;
        }
        // A `browser_fill_secret` the agent computer refused because the page
        // isn't on the sign-in's allowed sites asks the agent's owner to allow
        // it (browser-site-allow-card.tsx). Every other fill keeps the
        // generic row.
        if (name === "browser_fill_secret" && siteApprovalFromToolOutput(result)) {
          return <CopilotSiteAllowCard result={typeof result === "string" ? result : JSON.stringify(result)} />;
        }
        // `browser_request_takeover` renders the "take control" card: the
        // button opens a live view of the agent's own browser for the step a
        // person has to finish (a bot check, an SMS code), and "hand back"
        // there sends the confirmation as the next user turn — two-turn like
        // the sign-in card above.
        if (name === "browser_request_takeover") {
          return <CopilotBrowserTakeoverCard parameters={parameters} result={result} />;
        }
        // `request_connection` renders the agent's in-chat connect card: the
        // requested connection lane's own connect/manage UI (OAuth popup /
        // credential paste / Lark QR), embedded in the thread. Lane status is
        // the source of truth (same query the checklist rows use), so an
        // already-connected card collapses across reloads — two-turn pattern
        // like the sign-in card above.
        if (name === "request_connection") {
          return <CopilotConnectionRequestCard parameters={parameters} result={result} />;
        }
        // `request_channel` renders the agent's in-chat channel setup card:
        // the Slack / Lark connect flow of its Channels tab (shared hook),
        // with step-by-step guidance, embedded in the thread. Same two-turn
        // pattern — the channel's live status is the source of truth.
        if (name === "request_channel") {
          return <CopilotChannelRequestCard parameters={parameters} result={result} />;
        }
        // `talent_offer` is the Agent Manager offering a ready-made
        // specialist from the Talent pool: its card adds it to the viewer's
        // team, or opens its chat when they already have it. A refused call
        // (unknown or coming-soon id) falls through to the generic card.
        if (name === "talent_offer" && talentOfferCardRenders(parameters, result)) {
          return <CopilotTalentOfferCard parameters={parameters} result={result} />;
        }
        // `show_html` was retired in runtime 0.80.0 (agents write `.html` files
        // the workspace previews instead), but the blocks agents already made
        // live on in stored transcripts as tool calls — keep rendering them
        // from the call args, in the same sandboxed no-network frame as the
        // agent profile card, so old threads don't turn into raw tool cards.
        if (name === SHOW_HTML_TOOL_ID) {
          return <CopilotShowHtmlCard parameters={parameters} status={status} />;
        }
        if (name === "present_visual") {
          return <CopilotVisualArtifactCard status={status} result={result} />;
        }
        // `browser_screenshot` returns the page PNG as base64; render it inline
        // so the user can watch what the agent's browser is looking at as it
        // navigates. Other browser_* tools fall through to the generic card.
        if (name === "browser_screenshot") {
          return <CopilotBrowserScreenshotCard status={status} result={result} />;
        }
        // `gpt_image_generate` results carry the R2 serving paths of the
        // pictures it made (`images[].imagePath`) — render them inline, like
        // a screenshot, so the person sees what was made without a link.
        if (name === "gpt_image_generate") {
          return (
            <CopilotGeneratedImagesCard
              toolCallId={toolCallId}
              parameters={parameters}
              status={status}
              result={result}
            />
          );
        }
        // The video tools hand back a finished clip as `video_path` (an R2
        // serving path) — `video_generate`'s mp4, and what the editing tools
        // write — so render it as an inline player.
        if (GENERATED_VIDEO_TOOLS.has(name)) {
          return (
            <CopilotGeneratedVideoCard
              name={name}
              toolCallId={toolCallId}
              parameters={parameters}
              status={status}
              result={result}
            />
          );
        }
        // `browser_record` stop-results carry the R2 serving path of a short
        // webm clip of the agent's browsing (with the zoom-follows-the-action
        // effect baked in at encode time) — render it as an inline player.
        // Start calls and failures fall back to a slim status row.
        if (name === "browser_record") {
          return (
            <CopilotBrowserRecordingCard
              parameters={parameters}
              status={status}
              result={result}
            />
          );
        }
        const generic = (
          <CopilotGenericToolCard
            name={name}
            toolCallId={toolCallId}
            parameters={parameters}
            status={status}
            // A coding run moved to the background names its live steps in a
            // line for the chat, which shows the steps under it instead.
            result={typeof result === "string" && name.endsWith("execute_command") ? withoutLiveStepsLine(result) : result}
          />
        );
        // A subagent's hand-over (`agent-<slug>`): the cards it asked for —
        // a sign-in, a question, a connection — never reached the chat as
        // calls of their own, so draw them from its result, under the row
        // (lib/chat/subagent-cards.ts).
        const subagentCards = subagentCardCalls(name, result);
        if (subagentCards.length === 0) return generic;
        return (
          <>
            {generic}
            {subagentCards.map((call) => (
              <SubagentCard key={call.toolCallId} call={call} />
            ))}
          </>
        );
      },
    },
    [],
  );
  return null;
}

/** One card a subagent asked for, drawn the way its own call would be. */
function SubagentCard({ call }: { call: SubagentCardCall }) {
  switch (call.toolName) {
    case "browser_request_signin":
      return <CopilotBrowserSigninCard parameters={call.parameters} result={call.result} />;
    case "browser_fill_secret":
      return <CopilotSiteAllowCard result={call.result} />;
    case "browser_request_takeover":
      return <CopilotBrowserTakeoverCard parameters={call.parameters} result={call.result} />;
    case "ask_user":
      return <CopilotAskUserCard parameters={call.parameters} result={call.result} />;
    case "request_connection":
      return <CopilotConnectionRequestCard parameters={call.parameters} result={call.result} />;
    case "request_channel":
      return <CopilotChannelRequestCard parameters={call.parameters} result={call.result} />;
    default:
      return null;
  }
}

// Generic QR display: the agent calls `show_qr` with { url, caption?, code? }
// and we render a scannable QR from the call args (no result needed), so the
// QR appears as soon as the tool is invoked.
function CopilotShowQrCard({ parameters }: { parameters: unknown }) {
  const params = isPlainObject(parameters) ? parameters : {};
  const url = typeof params.url === "string" ? params.url : null;
  const caption = typeof params.caption === "string" ? params.caption : null;
  const code = typeof params.code === "string" ? params.code : null;
  if (!url) return null;
  return <QrCard url={url} caption={caption} userCode={code} className="my-2" />;
}

// Turn a raw base64 (or already-formed data URL) into an <img> src.
function toScreenshotDataUrl(value: string, mediaType?: unknown): string {
  if (value.startsWith("data:")) return value;
  const mime = typeof mediaType === "string" && mediaType ? mediaType : "image/png";
  return `data:${mime};base64,${value}`;
}

// The `browser_screenshot` tool returns `{ imagePath, url, title }` on current
// runtimes (the PNG lives in R2; `imagePath` is our stable serving route) or
// `{ base64, url, title }` from older runtimes / when the upload fell back to
// inline. The exact shape the renderer receives also varies: the result can
// arrive as that object, as a JSON string of it, or as an AI-SDK tool-result
// content array of media parts (`{ value: [{ type: "media", data, mediaType }] }`).
// Extract the image src from whichever shape we get so the screenshot always
// renders.
function extractScreenshotSrc(result: unknown): string | null {
  let r: unknown = result;
  if (typeof r === "string") {
    const s = r.trim();
    if (s.startsWith("data:image")) return s;
    try {
      r = JSON.parse(s);
    } catch {
      return null;
    }
  }
  if (!isPlainObject(r)) return null;
  // R2-offloaded shape: a same-origin serving path (session-authenticated).
  if (typeof r.imagePath === "string" && r.imagePath.startsWith("/api/browser-screenshots/")) {
    return r.imagePath;
  }
  if (typeof r.base64 === "string" && r.base64) return toScreenshotDataUrl(r.base64);
  if (typeof r.image === "string" && r.image) return toScreenshotDataUrl(r.image);
  // AI-SDK content shapes: { value: [...] } (toModelOutput) or { content: [...] }.
  const parts = Array.isArray(r.value)
    ? r.value
    : Array.isArray(r.content)
      ? r.content
      : null;
  if (parts) {
    for (const part of parts) {
      if (!isPlainObject(part)) continue;
      if (typeof part.data === "string" && part.data) {
        return toScreenshotDataUrl(part.data, part.mediaType);
      }
      if (typeof part.image === "string" && part.image) {
        return toScreenshotDataUrl(part.image);
      }
    }
  }
  return null;
}

// Renders the PNG captured by the `browser_screenshot` tool so the user can see
// the page the agent's browser is on. The chat's markdown renderer blocks images
// from agent text (see qr.ts), so — like show_qr — we render from the tool result
// via our own <img>, not markdown.
function CopilotBrowserScreenshotCard({
  status,
  result,
}: {
  status: string;
  result: unknown;
}) {
  const src = extractScreenshotSrc(result);
  if (!src) {
    // Still capturing, or the tool returned no image (e.g. an error message).
    if (status !== "complete") {
      return (
        <div className="my-2 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" />
          Capturing screenshot…
        </div>
      );
    }
    return null;
  }
  return (
    <div className="my-2 overflow-hidden rounded-md border border-border">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="Browser screenshot" className="block w-full" />
    </div>
  );
}

// The pictures `gpt_image_generate` made: `{ images: [{ imagePath, workspace_path }], ... }`
// on a control plane that presigned the upload, or `imagePath: null` per
// image when the upload fell back (the file is still in the workspace). As
// with screenshots, the result may arrive as the object or a JSON string of it.
function extractGeneratedImages(
  result: unknown,
): { src: string; workspacePath: string | null }[] {
  let r: unknown = result;
  if (typeof r === "string") {
    try {
      r = JSON.parse(r);
    } catch {
      return [];
    }
  }
  if (!isPlainObject(r) || !Array.isArray(r.images)) return [];
  const out: { src: string; workspacePath: string | null }[] = [];
  for (const image of r.images) {
    if (!isPlainObject(image)) continue;
    if (typeof image.imagePath === "string" && image.imagePath.startsWith("/api/browser-screenshots/")) {
      out.push({
        src: image.imagePath,
        // Where the same picture sits in the agent's workspace: what an edit
        // that follows the person's marks starts from.
        workspacePath:
          typeof image.workspace_path === "string" && image.workspace_path
            ? image.workspace_path
            : null,
      });
    }
  }
  return out;
}

// Renders the images a `gpt_image_generate` call produced. While the model is
// still painting there is nothing to show but a status row; a finished call
// whose uploads all fell back (older control plane, R2 hiccup) shows the
// generic card so the workspace paths in the result stay readable.
function CopilotGeneratedImagesCard({
  toolCallId,
  parameters,
  status,
  result,
}: {
  toolCallId?: string;
  parameters: unknown;
  status: "inProgress" | "executing" | "complete";
  result?: string;
}) {
  const images = extractGeneratedImages(result);
  if (images.length === 0) {
    if (status !== "complete") {
      return (
        <div className="my-2 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" />
          Generating image…
        </div>
      );
    }
    return (
      <CopilotGenericToolCard
        name="gpt_image_generate"
        toolCallId={toolCallId}
        parameters={parameters}
        status={status}
        result={result}
      />
    );
  }
  return (
    <div className={images.length > 1 ? "my-2 grid grid-cols-2 gap-2" : "my-2"}>
      {images.map(({ src, workspacePath }) => (
        <GeneratedImageTile key={src} src={src} workspacePath={workspacePath} />
      ))}
    </div>
  );
}

// Tools whose result is `{ video_path, workspace_path, ... }` — one finished
// clip (or `video_edit`'s GIF), uploaded through the same lane as recordings.
const GENERATED_VIDEO_TOOLS = new Set([
  "video_generate",
  "video_edit",
  "video_merge_audio",
  "video_subtitle",
]);

// `video_path` is null when the upload for display failed (the file is still
// in the workspace); like the other media results, the result may arrive as
// the object or a JSON string of it.
function extractGeneratedVideoSrc(result: unknown): string | null {
  let r: unknown = result;
  if (typeof r === "string") {
    try {
      r = JSON.parse(r);
    } catch {
      return null;
    }
  }
  if (!isPlainObject(r)) return null;
  if (
    typeof r.video_path === "string" &&
    r.video_path.startsWith("/api/browser-screenshots/") &&
    /\.(mp4|webm|gif)$/.test(r.video_path)
  ) {
    return r.video_path;
  }
  return null;
}

// Renders the clip a video tool produced. A generation takes minutes, so
// `video_generate` holds a status row until it lands; the post-production
// tools, and any call that finished without a displayable clip, use the
// generic card so the arguments and workspace path stay readable.
function CopilotGeneratedVideoCard({
  name,
  toolCallId,
  parameters,
  status,
  result,
}: {
  name: string;
  toolCallId?: string;
  parameters: unknown;
  status: "inProgress" | "executing" | "complete";
  result?: string;
}) {
  const t = useT();
  const src = extractGeneratedVideoSrc(result);
  if (src) {
    return (
      <div className="my-2 overflow-hidden rounded-md border border-border">
        {src.endsWith(".gif") ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt={t("Animated GIF")} className="block w-full" />
        ) : (
          <video src={src} controls playsInline preload="metadata" className="block w-full" />
        )}
      </div>
    );
  }
  if (status !== "complete" && name === "video_generate") {
    return (
      <div className="my-2 flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-3 w-3 animate-spin" />
        {t("Generating the video…")}
      </div>
    );
  }
  return (
    <CopilotGenericToolCard
      name={name}
      toolCallId={toolCallId}
      parameters={parameters}
      status={status}
      result={result}
    />
  );
}

// The `browser_record` clip. The stop result is `{ videoPath, ... }` — a
// same-origin serving path (`/api/browser-screenshots/...webm`, session-
// authenticated, 302s to a short-lived R2 URL) — rendered via our own <video>
// for the same reason the screenshot card uses its own <img>: the chat's
// markdown renderer blocks media from agent text. Results can arrive as the
// object or as a JSON string of it; start-call results have no videoPath and
// render as a slim status row instead.
function extractRecordingSrc(result: unknown): string | null {
  let r: unknown = result;
  if (typeof r === "string") {
    try {
      r = JSON.parse(r);
    } catch {
      return null;
    }
  }
  if (!isPlainObject(r)) return null;
  if (
    typeof r.videoPath === "string" &&
    r.videoPath.startsWith("/api/browser-screenshots/") &&
    r.videoPath.endsWith(".webm")
  ) {
    return r.videoPath;
  }
  return null;
}

function CopilotBrowserRecordingCard({
  parameters,
  status,
  result,
}: {
  parameters: unknown;
  status: string;
  result: unknown;
}) {
  const t = useT();
  const src = extractRecordingSrc(result);
  if (src) {
    return (
      <div className="my-2 overflow-hidden rounded-md border border-border">
        <video src={src} controls preload="metadata" className="block w-full" />
      </div>
    );
  }
  if (status !== "complete") {
    const action = isPlainObject(parameters) ? parameters.action : undefined;
    return (
      <div className="my-2 flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-3 w-3 animate-spin" />
        {action === "stop" ? t("Preparing the clip…") : t("Recording the browser…")}
      </div>
    );
  }
  // Complete without a clip: a start-call ack or a failure note — the agent's
  // own text carries the story, so stay out of the way.
  return null;
}

function CopilotGenericToolCard({
  name,
  toolCallId,
  parameters,
  status,
  result,
}: {
  name: string;
  toolCallId?: string;
  parameters: unknown;
  status: "inProgress" | "executing" | "complete";
  result?: string;
}) {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const stopped = useStoppedToolOverride(status);
  const { latestToolCallId } = React.useContext(CopilotRunStateContext);
  const isRunning = status !== "complete" && !stopped;
  const isFailed =
    status === "complete" && !stopped && toolResultIndicatesError(result);
  const isSuccess = status === "complete" && !stopped && !isFailed;
  // A failure opens itself so the error is readable the instant it lands — but
  // only while it is still the newest thing in the thread. Once the agent moves
  // on (it retries, calls another tool, or explains what went wrong) the card
  // folds back into the same compact row a success gets; a retry chain left a
  // stack of full-height error cards open otherwise.
  const isLatestActivity =
    toolCallId != null && latestToolCallId === toolCallId;
  const autoExpanded = isFailed && isLatestActivity;
  // Tri-state: null = follow the defaults above (collapsed while running — the
  // header's spinner already says "working", and long tool calls
  // streaming large args would otherwise balloon the card mid-conversation).
  // true/false = user overrode the default by clicking the header, without
  // being trapped in whichever state we chose.
  const [userExpanded, setUserExpanded] = React.useState<boolean | null>(null);
  const expanded = userExpanded ?? autoExpanded;
  const summary = React.useMemo(
    () => toolCallSummary(name, parameters),
    [name, parameters],
  );
  // We render `parameters` as `prettyJson` inside the body so the user sees
  // the arguments tokens stream in as the LLM emits them — that's the
  // "agent is working" feedback the previous static card lacked.
  const argsText = React.useMemo(() => prettyJson(parameters), [parameters]);
  const resultCount = React.useMemo(
    () => (isSuccess ? toolResultCountLabel(result) : null),
    [isSuccess, result],
  );
  const resultCountNumber = React.useMemo(
    () => (isSuccess ? toolResultCountNumber(result) : null),
    [isSuccess, result],
  );
  const driveUploadLink = React.useMemo(
    () =>
      isSuccess
        ? driveUploadResultLink(name, result, workspaceSlug)
        : null,
    [isSuccess, name, result, workspaceSlug],
  );
  // "Open file" affordance: for a successful workspace file write/edit/read,
  // route the exact path the agent used through the file-ref context so the
  // card links to the file even when the agent's prose named it with a bare
  // filename (which never linkifies). Null outside chat (no provider) or when
  // the path can't be resolved to a previewable file.
  const fileRef = useWorkspaceFileRef();
  const openableFile = React.useMemo(() => {
    if (!isSuccess || !fileRef) return null;
    const raw = previewableFileToolPath(name, parameters);
    if (!raw) return null;
    const resolved = fileRef.resolvePath(raw);
    return resolved ? { raw, resolved } : null;
  }, [isSuccess, fileRef, name, parameters]);
  const isZeroResult = resultCountNumber === 0;

  // Running and settled calls share one quiet row. Details stay available
  // through the same disclosure, without a full-width status banner.
  const detailsId = React.useId();
  const statusAttr = stopped
    ? "stopped"
    : isRunning
      ? "running"
      : isFailed
        ? "failed"
        : "complete";

  return (
    <div
      data-tool-card="true"
      data-tool-name={name}
      data-tool-status={statusAttr}
      data-result-count={resultCountNumber === null ? undefined : String(resultCountNumber)}
      className={cn(
        expanded
          ? "agent-os-tool-card my-1.5 overflow-hidden rounded-lg border bg-muted/20"
          : "agent-os-tool-row",
        expanded && isFailed && "border-destructive/25 bg-destructive/[0.04]",
        !expanded && isZeroResult && "agent-os-tool-row--zero-results",
      )}
    >
      <div className="flex w-full min-w-0 items-center gap-1">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={expanded ? detailsId : undefined}
          onClick={() => setUserExpanded(!expanded)}
          className={cn(
            "agent-os-tool-row-trigger group/toolrow flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            expanded ? "border-b px-3 py-2" : "rounded-md border border-transparent px-1.5 py-1",
            isFailed ? "hover:bg-destructive/[0.06]" : "hover:bg-muted/50",
          )}
        >
          <ChevronRight aria-hidden className={cn("size-3 shrink-0 text-muted-foreground/70 transition-transform motion-reduce:transition-none", expanded && "rotate-90")} />
          <ToolStatusGlyph isRunning={isRunning} isFailed={isFailed} stopped={stopped} />
          <span className="agent-os-tool-row-name max-w-[60%] shrink-0 truncate font-medium text-foreground/80">
            {toolDisplayName(name, t)}
            {isRunning && <span className="sr-only"> — {t("Running…")}</span>}
            {stopped && <span className="sr-only"> — {t("Stopped")}</span>}
          </span>
          {summary && <span className="min-w-0 truncate font-mono text-[10.5px] text-muted-foreground" title={summary}>{summary}</span>}
          {(resultCount || isFailed || stopped) && (
            <span className={cn("agent-os-tool-row-badge ml-auto shrink-0 rounded-sm px-1.5 py-px text-[10px]", isFailed ? "bg-destructive/10 text-destructive" : "text-muted-foreground")}>
              {stopped ? t("Stopped") : isFailed ? t("Failed") : resultCount}
            </span>
          )}
        </button>
        {!expanded && openableFile && (
          <button
            type="button"
            onClick={() => fileRef?.previewFile(openableFile.raw)}
            title={openableFile.resolved.displayPath}
            className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium leading-none text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <FileText className="size-3" />{t("Open file")}
          </button>
        )}
        {!expanded && driveUploadLink && (
          <a href={driveUploadLink.href} title={driveUploadLink.href} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium leading-none text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
            {t("Open in Drive")}<ExternalLink className="size-3" />
          </a>
        )}
      </div>
      {expanded ? (
        <div id={detailsId}>
          {isRunning || hasToolArgs(parameters) ? (
            <div className="px-3 pt-3 pb-2">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                  {t("Arguments")}
                </p>
                {status === "inProgress" && !stopped ? (
                  <span className="text-[10px] text-muted-foreground">
                    {t("Streaming…")}
                  </span>
                ) : null}
              </div>
              <ToolArgsBlock value={parameters} argsText={argsText} isRunning={isRunning} />
            </div>
          ) : null}
          {result ? (
            <div
              className={cn(
                "px-3 pb-3",
                // The args section above normally supplies the top padding;
                // when it's skipped (argument-less tool) pad here instead.
                !isRunning && !hasToolArgs(parameters) && "pt-3",
              )}
            >
              <p
                className={cn(
                  "mb-1 text-[10px] font-medium uppercase tracking-wide",
                  isFailed ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {isFailed ? t("Error") : t("Result")}
              </p>
              {openableFile ? (
                <button
                  type="button"
                  onClick={() => fileRef?.previewFile(openableFile.raw)}
                  title={openableFile.resolved.displayPath}
                  className="mb-2 mr-2 inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/60 px-2 py-1 text-[11px] font-medium text-foreground/80 transition-colors hover:bg-muted"
                >
                  <FileText className="size-3" />
                  {t("Open file")}
                </button>
              ) : null}
              {driveUploadLink ? (
                <a
                  href={driveUploadLink.href}
                  title={driveUploadLink.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mb-2 inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/60 px-2 py-1 text-[11px] font-medium text-foreground/80 transition-colors hover:bg-muted"
                >
                  {t("Open in Drive")}
                  <ExternalLink className="size-3" />
                </a>
              ) : null}
              <pre
                className={cn(
                  "max-h-56 overflow-auto whitespace-pre-wrap rounded-md border bg-background p-2 font-mono text-[11px] leading-relaxed",
                  isFailed
                    ? "border-destructive/30 text-destructive/90"
                    : "text-foreground/90",
                )}
              >
                {result}
              </pre>
            </div>
          ) : isRunning ? (
            <div className="px-3 pb-3">
              <p className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                {t("Result")}
              </p>
              <div className="flex items-center gap-2 rounded-md border border-dashed bg-background/40 px-3 py-2 text-[11px] text-muted-foreground">
                <Loader2 className="size-3 animate-spin" />
                {t("Waiting for tool output…")}
              </div>
            </div>
          ) : stopped ? (
            <div className={cn("px-3 pb-3", !hasToolArgs(parameters) && "pt-3")}>
              <p className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                {t("Result")}
              </p>
              <div className="flex items-center gap-2 rounded-md border border-dashed bg-background/40 px-3 py-2 text-[11px] text-muted-foreground">
                <X className="size-3" />
                {t("Tool run stopped before output arrived.")}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ToolStatusGlyph({
  isRunning,
  isFailed,
  stopped,
}: {
  isRunning: boolean;
  isFailed: boolean;
  stopped: boolean;
}) {
  if (stopped) {
    return <X aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
  }
  if (isRunning) {
    return (
      <Loader2 aria-hidden className="size-3.5 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none" />
    );
  }
  if (isFailed) {
    return <AlertCircle aria-hidden className="size-3.5 shrink-0 text-destructive" />;
  }
  return <CircleCheck aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
}

// Dedicated card for `write_todos` / `read_todos`. Renders the plan as an
// checklist with a violet accent, distinct from the neutral tool rows and
// the amber approval card so the user can scan
// progress without expanding anything. The active task (status === "in_progress")
// is highlighted both with a spinning glyph and a soft violet background row.
function CopilotTodosToolCard({
  parameters,
  status,
  result,
}: {
  name: string;
  parameters: unknown;
  status: "inProgress" | "executing" | "complete";
  result?: string;
}) {
  const t = useT();
  const stopped = useStoppedToolOverride(status);
  // `status === "complete"` here means the tool CALL finished. The badge
  // we show on the card is intentionally NOT bound to that — users
  // (rightly) read "完了 / Complete" as "the plan is done", and an
  // every-item-pending plan with a Complete badge reads contradictory.
  // So we derive a plan-level state below from the todo statuses and let
  // the tool-call streaming state only affect the spinner glyph.
  const toolCallStreaming = status !== "complete" && !stopped;
  const todos = React.useMemo(
    () => extractTodos(parameters, result),
    [parameters, result],
  );
  const counts = React.useMemo(() => countTodos(todos), [todos]);
  const activeTodo = React.useMemo(
    () => todos.find((todo) => todo.status === "in_progress") ?? null,
    [todos],
  );
  // Plan-level state (independent of tool-call status):
  //   - "saving"  : the tool call itself is still streaming.
  //   - "done"    : every item completed (and at least one exists).
  //   - "active"  : at least one in_progress item.
  //   - "queued"  : items exist but none in_progress and none completed
  //                 yet (typical of the first write_todos call that
  //                 lays out a plan but hasn't started executing).
  //   - "empty"   : no items.
  const planState: "saving" | "done" | "active" | "queued" | "empty" | "stopped" =
    stopped
      ? "stopped"
      : toolCallStreaming
        ? "saving"
        : counts.total === 0
          ? "empty"
          : counts.completed === counts.total
            ? "done"
            : counts.inProgress > 0
              ? "active"
              : "queued";
  const planLabel =
    planState === "stopped"
      ? t("Stopped")
      : planState === "saving"
      ? t("Updating…")
      : planState === "done"
        ? t("Complete")
        : planState === "active"
          ? t("In progress")
          : planState === "queued"
            ? t("Not started")
            : t("Empty");

  return (
    <div className="my-1.5 overflow-hidden rounded-xl border border-violet-500/25 bg-violet-50/40 shadow-sm dark:bg-violet-500/5">
      <div className="flex items-center gap-2 border-b border-violet-500/15 bg-violet-500/10 px-3 py-2">
        <ListTodo className="size-3.5 shrink-0 text-violet-700 dark:text-violet-300" />
        <span className="shrink-0 text-xs font-medium text-violet-900 dark:text-violet-200">
          {t("Plan")}
        </span>
        {counts.total > 0 ? (
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
            {counts.completed}/{counts.total}
          </span>
        ) : null}
        {activeTodo ? (
          <span
            className="min-w-0 truncate text-[11px] text-violet-700 dark:text-violet-300"
            title={activeTodo.content}
          >
            · {activeTodo.content}
          </span>
        ) : null}
        <Badge
          variant="secondary"
          className={cn(
            "ml-auto h-5 shrink-0 gap-1 px-1.5 text-[10px]",
            planState === "stopped"
              ? "border-muted-foreground/30 bg-muted text-muted-foreground"
              : planState === "done"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : planState === "queued" || planState === "empty"
                ? "border-muted-foreground/30 bg-muted text-muted-foreground"
                : "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
          )}
        >
          {planState === "stopped" ? (
            <>
              <X className="size-3" />
              {planLabel}
            </>
          ) : planState === "done" ? (
            <>
              <CircleCheck className="size-3" />
              {planLabel}
            </>
          ) : planState === "saving" ? (
            <>
              <span className="relative inline-flex size-1.5">
                <span className="absolute inline-flex size-1.5 animate-ping rounded-full bg-violet-500 opacity-75" />
                <span className="relative inline-flex size-1.5 rounded-full bg-violet-500" />
              </span>
              {planLabel}
            </>
          ) : planState === "active" ? (
            <>
              <CircleDot className="size-3" />
              {planLabel}
            </>
          ) : (
            <>
              <Circle className="size-3" />
              {planLabel}
            </>
          )}
        </Badge>
      </div>
      {todos.length === 0 ? (
        <p className="px-3 py-3 text-[11px] italic text-muted-foreground">
          {t("No todos yet.")}
        </p>
      ) : (
        <ol className="space-y-0.5 px-2 py-2">
          {todos.map((todo, idx) => (
            <TodoRow
              key={`${idx}-${todo.content}`}
              todo={todo}
              toolCallStreaming={toolCallStreaming}
              stopped={stopped}
            />
          ))}
        </ol>
      )}
    </div>
  );
}

type TodoStatus = "pending" | "in_progress" | "completed" | "cancelled";
type Todo = { content: string; status: TodoStatus };

function TodoRow({
  todo,
  toolCallStreaming,
  stopped,
}: {
  todo: Todo;
  toolCallStreaming: boolean;
  stopped: boolean;
}) {
  const { status } = todo;
  return (
    <li
      className={cn(
        "flex items-start gap-2 rounded-md px-2 py-1.5 text-[12px] leading-relaxed transition-colors",
        status === "in_progress" && "bg-violet-500/10",
      )}
    >
      <TodoStatusGlyph
        status={status}
        toolCallStreaming={toolCallStreaming}
        stopped={stopped}
      />
      <span
        className={cn(
          "min-w-0 flex-1 break-words",
          status === "completed" && "text-muted-foreground line-through",
          status === "cancelled" && "text-muted-foreground line-through opacity-60",
          status === "in_progress" && "font-medium text-foreground",
          status === "pending" && "text-foreground/80",
        )}
      >
        {todo.content}
      </span>
    </li>
  );
}

// Card glyphs are split by whether the tool CALL is still streaming. While it
// streams we use animated indicators (spinning loader, ping dot) to convey
// "the agent is doing this right now". After it lands the card is just a
// historical snapshot — animation would imply ongoing work the runtime is
// not actually doing — so we switch to static equivalents (CircleDot, plain
// CircleCheck) of the same color.
function TodoStatusGlyph({
  status,
  toolCallStreaming,
  stopped,
}: {
  status: TodoStatus;
  toolCallStreaming: boolean;
  stopped: boolean;
}) {
  if (stopped && status !== "completed") {
    return <X className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />;
  }
  if (status === "completed") {
    return (
      <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
    );
  }
  if (status === "in_progress") {
    if (toolCallStreaming) {
      return (
        <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin text-violet-600 dark:text-violet-400" />
      );
    }
    return (
      <CircleDot className="mt-0.5 size-3.5 shrink-0 text-violet-600 dark:text-violet-400" />
    );
  }
  if (status === "cancelled") {
    return <X className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />;
  }
  return <Circle className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/60" />;
}

// Sources, in priority order:
// 1. Parsed `result` JSON — canonical post-write state from the runtime.
// 2. `parameters.todos` — the call arguments (for `write_todos`); also
//    populated incrementally as args stream in, so the list updates live.
// Either source can be partial during streaming; this function just
// extracts whatever well-formed todos it can find.
function extractTodos(parameters: unknown, result: string | undefined): Todo[] {
  const fromResult = parseTodos(safeParseJson(result));
  if (fromResult.length > 0) return fromResult;
  return parseTodos(parameters);
}

function parseTodos(value: unknown): Todo[] {
  if (!value) return [];
  let raw: unknown = value;
  // Unwrap `{ todos: [...] }` envelopes used by both the tool input schema
  // and the tool output schema.
  if (isPlainObject(raw)) {
    const inner = raw.todos;
    if (Array.isArray(inner)) raw = inner;
  }
  if (!Array.isArray(raw)) return [];
  const out: Todo[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const content = item.content;
    const status = item.status;
    if (typeof content !== "string" || content.length === 0) continue;
    if (
      status !== "pending" &&
      status !== "in_progress" &&
      status !== "completed" &&
      status !== "cancelled"
    ) {
      continue;
    }
    out.push({ content, status });
  }
  return out;
}

function safeParseJson(text: string | undefined): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

type DriveUploadLink = {
  href: string;
};

function driveUploadResultLink(
  name: string,
  result: string | undefined,
  workspaceSlug: string,
): DriveUploadLink | null {
  if (name !== "drive_upload") return null;
  const value = safeParseJson(result);
  if (!isPlainObject(value)) return null;
  const driveObjectId = pickString(value, "driveObjectId", "drive_object_id", "objectId");
  const parentFolderId = pickString(value, "parentFolderId", "parent_folder_id");
  if (!driveObjectId && !parentFolderId) return null;

  const params = new URLSearchParams();
  if (parentFolderId) params.set("folder", parentFolderId);
  if (driveObjectId) params.set("object", driveObjectId);
  const query = params.toString();
  return {
    href: `${buildModuleUrl(workspaceSlug, "drive")}${query ? `?${query}` : ""}`,
  };
}

function countTodos(todos: Todo[]): {
  total: number;
  pending: number;
  inProgress: number;
  completed: number;
  cancelled: number;
} {
  let pending = 0;
  let inProgress = 0;
  let completed = 0;
  let cancelled = 0;
  for (const todo of todos) {
    if (todo.status === "pending") pending += 1;
    else if (todo.status === "in_progress") inProgress += 1;
    else if (todo.status === "completed") completed += 1;
    else if (todo.status === "cancelled") cancelled += 1;
  }
  return { total: todos.length, pending, inProgress, completed, cancelled };
}

function ToolArgsBlock({
  value,
  argsText,
  isRunning,
}: {
  value: unknown;
  argsText: string;
  isRunning: boolean;
}) {
  // During streaming the parameters object is still being populated and
  // a structured `dl` view would re-shuffle rows on every token. Render
  // the raw prettyJson text in a single `pre` so the user sees the JSON
  // grow character-by-character — much closer to what a terminal user
  // would see during a tool call.
  if (isRunning) {
    return (
      <pre
        className={cn(
          "max-h-56 overflow-auto whitespace-pre-wrap rounded-md border bg-background p-2 font-mono text-[11px] leading-relaxed text-foreground/90",
          // Pulsing cursor dot in the bottom-right corner while args stream.
          "relative after:absolute after:bottom-2 after:right-2 after:size-1.5 after:animate-pulse after:rounded-full after:bg-sky-500/80 after:content-['']",
        )}
      >
        {argsText.trim().length === 0 ? "…" : argsText}
      </pre>
    );
  }
  return <ApprovalArgsView value={value} />;
}

// Humanizes a tool id like "agent_update" -> "Agent Update". The optional
// `t` lets us translate the empty-name fallback ("Tool call") into the
// user's locale; the readable tool labels themselves stay in their
// canonical snake_case form so they line up with the runtime tool ids
// the user sees in admin UIs (and avoid us inventing translations for
// every tool name shipped by the runtime catalog).

// The per-tool one-line header summary (`toolCallSummary`, with `pickString`
// and its `agent_update` field hints) lives in `@/lib/chat/tool-call-summary`
// so the dispatch progress row can share it without importing this module
// back (this module imports the dispatch card).

// Workspace file tools whose `path` arg names a single file that still
// exists after a successful call, so the card can offer an "Open file"
// preview chip pointing at the exact path the agent wrote. Excludes
// `delete` (file gone), `ls`/`tree` (directories), `execute_command` (no
// single path), and `move` (the `path` arg is the vanished source). The
// runtime prefixes these built-ins with `mastra_workspace_`.
const PREVIEWABLE_FILE_TOOL_BASES = new Set([
  "write_file",
  "edit_file",
  "read_file",
  "read",
]);

// The raw path arg of a workspace file tool whose result is a previewable
// file, or null. The path is whatever the agent passed (typically thread-CWD
// shorthand like `outputs/foo.csv`); the file-ref context resolves it to the
// root-relative path the preview modal + tree expect — so this stays
// agent-agnostic and doesn't depend on how the agent phrased its prose.
function previewableFileToolPath(name: string, parameters: unknown): string | null {
  const base = name
    .replace(/^mastra_workspace_/, "")
    .replace(/^mastra_/, "")
    .replace(/^workspace_/, "");
  if (!PREVIEWABLE_FILE_TOOL_BASES.has(base)) return null;
  if (!isPlainObject(parameters)) return null;
  return pickString(parameters, "path", "file_path", "filePath");
}

