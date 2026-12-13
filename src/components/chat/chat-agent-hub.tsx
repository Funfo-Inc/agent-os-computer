"use client";

import {
  ArrowDown,
  CopyPlus,
  FileCode,
  GitBranch,
  ImageDown,
  Loader2,
  Lock,
  Settings,
} from "lucide-react";
import * as React from "react";
import toast from "react-hot-toast";

import { displayAgentHandle } from "@/lib/agents/handle-display";
import { AgentIcon, ModelIcon } from "@/components/icons/emblems";
import {
  CapabilityChips,
  type CapabilityItem,
} from "@/components/agents/capability-chips";
import type { ChannelConnection } from "@/components/agents/agent-detail/channels";
import { AgentProfileChannels } from "@/components/chat/agent-profile-channels";
import { AgentProfileSkills } from "@/components/chat/agent-profile-skills";
import { AgentProfileTools } from "@/components/chat/agent-profile-tools";
import { ChatSchedulesPanel } from "@/components/chat/chat-schedules-panel";
import { skillIdFromRef } from "@/components/agents/utils";
import { RETIRED_SKILL_IDS } from "@/lib/api/workspace-skills-index";
import { VoiceCallButton } from "@/components/voice/voice-call-dialog";

import { useChatConversations } from "@/components/chat/context";
import { AgentDescription } from "@/components/chat/agent-description";
import { useCloneToMyTeam } from "@/components/chat/use-clone-to-my-team";
import {
  AttachmentPreviewDialog,
  type AttachmentPreview,
} from "@/components/chat/attachment-preview-dialog";
import {
  AgentOsComposerHost,
  useAgentOsComposer,
} from "@/components/chat/agent-os-composer";
import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import {
  MARK_PNG_SIZE,
  saveAgentMark,
  type MarkFormat,
} from "@/components/agent-art/save-mark";
import { MissingKeysNotice } from "@/components/chat/missing-keys-notice";
import { useAskForModelFirst } from "@/components/chat/use-ask-for-model-first";
import {
  formatCapabilityName,
  newThreadId,
} from "@/components/chat/chat-start-helpers";
import {
  TEMPLATE_BLOCK_TAGS,
  SELF_INTRODUCTION_COMMAND,
  SCHEDULE_TASK_PARAM,
  collapseTemplateBlocks,
} from "@/components/chat/slash-command-templates";
import {
  buildAgentDetailUrl,
  buildModuleUrl,
  updateShellUrl,
} from "@/components/shell/navigation";
import type {
  ChatConversation,
  ChatMessage,
  RuntimeAgentRow,
} from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAgentDetail } from "@/components/agents/use-agent-detail";
import { AgentConnectionChips } from "@/components/chat/connection-chips";
import { canPickCodingRepository } from "@/lib/chat/coding-repository";
import { drivesCodingCli } from "@/lib/models/coding-cli-options";
import { CodingCliOptionsChip, useCodingCliOptions } from "@/components/chat/coding-cli-options-chip";
import { useVoicePick, VoicePickerSetup } from "@/components/chat/voice-picker-chip";
import { useViewerProfile } from "@/components/chat/use-viewer-profile";
import { useStartAgentChat } from "@/components/chat/use-start-agent-chat";
import { AgentProfileFrame } from "@/components/agents/agent-profile-frame";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { AGENT_INTRO_PARAM } from "@/lib/chat/agent-intro";
import { composerDraftKey } from "@/lib/chat/composer-drafts";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import { cn } from "@/lib/utils";
import { useMeetingRecorder } from "./meeting-recorder/meeting-recorder-provider";

type TFn = ReturnType<typeof useT>;

export function ChatAgentHub({
  agent,
  runtimeAgent,
  onThreadStarted,
  disableAgentSettings,
  disableSchedules,
}: {
  agent: ChatConversation;
  runtimeAgent: RuntimeAgentRow | null;
  /**
   * Called with the freshly-started thread id INSTEAD of navigating the shell
   * URL. The embed passes this so starting a chat stays inside the iframe
   * (client-side selection) rather than driving `updateShellUrl`, which would
   * navigate the frame out of `/embed/...`. Omitted in the app → URL nav.
   */
  onThreadStarted?: (threadId: string) => void;
  /**
   * Hide the agent-management affordances that navigate to the settings page
   * (the Settings gear) and the profile card's channel cards. The embed sets
   * this: those surface operator-only controls / the agent's channel wiring,
   * and their links would navigate the iframe out of `/embed/...` anyway.
   */
  disableAgentSettings?: boolean;
  /** Task management belongs to the app; embeds hide it. */
  disableSchedules?: boolean;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const meetingRecorder = useMeetingRecorder();
  const { conversations, setConversations, runtimeAgentsLoading } =
    useChatConversations();

  const slug = agent.runtimeAgentSlug ?? "";
  const agentName = agent.title;
  const agentDescription =
    (runtimeAgent?.description ?? "").trim() || null;
  const agentModel = agent.runtimeAgentModel ?? runtimeAgent?.model ?? null;

  // --- Run access ---------------------------------------------------------
  // The `/api/agents` row is authoritative; fall back to the fields carried on
  // the synthetic conversation. `canRun` defaults to `true` while the agent row
  // is still loading so we never flash a "locked" state on a runnable agent.
  const runVisibility =
    runtimeAgent?.run_visibility ?? agent.agentRunVisibility ?? null;
  const isPrivate = runVisibility === "private";
  const canRun = runtimeAgent?.can_run ?? agent.agentCanRun ?? true;

  // --- Blueprint cloning ----------------------------------------------------
  // When the owner introduced this agent (flagged `cloneable`), any other
  // member landing on its chat page gets an inline clone card — this page IS
  // the introduction-link target, replacing the old ?introduce dialog.
  // Deliberately gated on the explicit `cloneable` opt-in (not mere public
  // visibility) so shared-to-run agents don't all sprout clone cards.
  const cloneOffered = Boolean(
    !disableAgentSettings &&
      slug &&
      runtimeAgent &&
      runtimeAgent.is_owner === false &&
      runtimeAgent.cloneable === true,
  );
  const cloneSource = React.useMemo(
    () => (slug && runtimeAgent ? { id: runtimeAgent.id, slug } : null),
    [runtimeAgent, slug],
  );
  const { myCopySlug, cloning, clone: cloneToMyTeam } = useCloneToMyTeam(cloneSource);
  const alreadyCloned = myCopySlug !== null;

  // --- Capability chips ---------------------------------------------------
  const toolItems = React.useMemo(() => {
    return (runtimeAgent?.tool_names ?? agent.runtimeAgentToolNames ?? []).map((id) => ({
      id,
      name: formatCapabilityName(id),
    }));
  }, [agent.runtimeAgentToolNames, runtimeAgent?.tool_names]);
  const skillItems = React.useMemo(() => {
    return (agent.runtimeAgentSkillNames ?? runtimeAgent?.skill_names ?? [])
      // A retired default skill stays on the agent's row after the skill
      // itself is gone; it is not a skill to show or to pick with `$`.
      .filter((id) => !RETIRED_SKILL_IDS.has(skillIdFromRef(id)))
      .map((id) => ({
        id,
        name: formatCapabilityName(skillIdFromRef(id)),
      }));
  }, [agent.runtimeAgentSkillNames, runtimeAgent?.skill_names]);
  const mcpItems = React.useMemo(() => {
    return (agent.runtimeAgentMcpClientIds ?? []).map((id) => ({
      id,
      name: formatCapabilityName(id),
    }));
  }, [agent.runtimeAgentMcpClientIds]);
  // --- HTML profile ---------------------------------------------------------
  // The admin-agent-generated HTML profile renders inside the hero profile
  // card (sandboxed iframe). The raw system prompt no longer renders here —
  // it stays visible only on the settings/edit surface. The card is not in
  // the slim agent list, so it comes from the per-agent detail read.
  const { agent: agentDetail } = useAgentDetail(slug);
  const profileHtml = (agentDetail?.profile_html ?? runtimeAgent?.profile_html ?? "").trim() || null;
  // The agent-detail route matches its id against `fleetAgents[].id`, which is
  // the agent SLUG (see runtimeAgentToFleetAgent), not the runtime row's DB id.
  // Linking with the DB id never matches and the detail page silently falls
  // back to fleetAgents[0] (the Leader) — so deep-link by slug.
  // Null in the embed: the settings links navigate to the agent-detail page
  // (out of the iframe) and expose operator-only controls. A null href hides
  // the Settings gear and the channel settings links.
  const agentSettingsHref =
    slug && !disableAgentSettings ? buildAgentDetailUrl(workspaceSlug, slug) : null;

  // --- Channel connections ------------------------------------------------
  // One reconciling read (same route as the settings Channels tab — passive,
  // never wakes a sleeping runtime). Feeds the profile card's channel cards;
  // it is informational: connect / disconnect / QR flows stay on the settings
  // page.
  const [channelConnections, setChannelConnections] = React.useState<
    ChannelConnection[] | null
  >(null);
  const [channelsLoading, setChannelsLoading] = React.useState(true);
  const [channelsError, setChannelsError] = React.useState(false);

  React.useEffect(() => {
    // The embed hides the channel cards, and an embed member can't read the
    // channels route anyway — skip the fetch entirely.
    if (!slug || disableAgentSettings) {
      setChannelConnections(null);
      return;
    }
    const ctrl = new AbortController();
    setChannelsLoading(true);
    setChannelsError(false);
    setChannelConnections(null);
    (async () => {
      try {
        const res = await apiFetch(
          `/api/agents/${encodeURIComponent(slug)}/channels`,
          { cache: "no-store", signal: ctrl.signal },
        );
        // A private agent's channels are its owner's and editors' only — a
        // granted runner just sees none, not an error.
        if (res.status === 403) {
          if (!ctrl.signal.aborted) setChannelConnections([]);
          return;
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const body = (await res.json()) as { channels?: ChannelConnection[] };
        if (!ctrl.signal.aborted) {
          setChannelConnections(Array.isArray(body.channels) ? body.channels : []);
        }
      } catch {
        if (!ctrl.signal.aborted) setChannelsError(true);
      } finally {
        if (!ctrl.signal.aborted) setChannelsLoading(false);
      }
    })();
    return () => ctrl.abort();
  }, [apiFetch, slug, disableAgentSettings]);

  // Disconnected rows are historical residue — the hub only reports where the
  // agent can currently be reached (or is in the middle of connecting).
  const visibleChannels = React.useMemo(
    () =>
      (channelConnections ?? []).filter(
        (conn) => conn.status !== "disabled",
      ),
    [channelConnections],
  );

  // --- Composer -----------------------------------------------------------
  // The same composer the thread view uses (see `agent-os-composer`): one input
  // experience whether or not a thread exists yet. Pick up a prompt handed
  // over via the `?q=` URL param (the skill library's "New skill" handoff and
  // other prefill deep links) — the same contract the thread view honors.
  const [starting, setStarting] = React.useState(false);
  const manualChatStartedRef = React.useRef(false);
  const [attachmentPreview, setAttachmentPreview] =
    React.useState<AttachmentPreview | null>(null);
  // `startNewThread` is defined below (it needs the composer's draft and
  // attachments); route the send through a ref so the hook can be created
  // first.
  const startNewThreadRef = React.useRef<() => void>(() => {});
  // A local edition with no model yet opens the model step instead of sending
  // a message that could only fail. The draft stays in the composer.
  const askForModelFirst = useAskForModelFirst(agentModel);
  const submitComposer = React.useCallback(() => {
    if (askForModelFirst()) return;
    startNewThreadRef.current();
  }, [askForModelFirst]);
  // --- Required per-agent connections ---------------------------------------
  // Connection state lives as chips in the composer's toolbar row: a quiet
  // green pill per connected lane, an amber "Connect {brand}" ask while one is
  // missing. Clicking the ask starts a chat carrying the ready-made request —
  // the agent answers with its in-chat connect card (`request_connection`), so
  // the whole flow stays in the conversation. MCP connections
  // (`mcp_client_ids`) get the same chips; their amber ask opens the
  // provider's sign-in directly, since MCP has no in-chat card. The full
  // checklist remains on the agent detail page.
  const { startChat, starting: connectionStarting } = useStartAgentChat();
  const [setupStarting, setSetupStarting] = React.useState(false);
  const connectStarting = connectionStarting || setupStarting;
  const handleSetupBusy = React.useCallback((busy: boolean) => {
    if (busy) manualChatStartedRef.current = true;
    setSetupStarting(busy);
  }, []);
  // An agent that drives a coding CLI (Claude Code Cody, Codex Ada) lets the
  // sender pick that CLI's model and reasoning effort for the first message.
  const codingCli = useCodingCliOptions(runtimeAgent);
  // An agent that voices scripts (Voice Kai) lets the sender pick its voice,
  // listening to samples first; it rides with every message (docs/voice.md).
  const voicePick = useVoicePick(runtimeAgent);
  // Next to the send button, like the model picker of other chat apps: it is
  // about how the message is answered, not about what goes into it.
  const codingCliChip = React.useMemo(
    () =>
      codingCli.picker && slug ? (
        <CodingCliOptionsChip
          agentSlug={slug}
          picker={codingCli.picker}
          options={codingCli.options}
          onChange={codingCli.setOptions}
          disabled={starting || !canRun}
        />
      ) : null,
    [slug, canRun, codingCli.options, codingCli.picker, codingCli.setOptions, starting],
  );
  const connectionChips = React.useMemo(
    () => (
      <AgentConnectionChips
        agent={runtimeAgent}
        agentSlug={slug || null}
        disabled={connectStarting || starting || !canRun}
        onSetupBusyChange={handleSetupBusy}
        onAskAgent={(_lane, prompt) => {
          manualChatStartedRef.current = true;
          startChat(slug, prompt).catch((err: unknown) => {
            toast.error(
              t("Couldn't start the chat: {error}", {
                error: err instanceof Error ? err.message : String(err),
              }),
            );
          });
        }}
      />
    ),
    [
      canRun,
      connectStarting,
      handleSetupBusy,
      runtimeAgent,
      slug,
      startChat,
      starting,
      t,
    ],
  );
  const repoSlug = canRun && drivesCodingCli(runtimeAgent) ? slug : null;
  const viewer = useViewerProfile(!isLocalEdition());
  const composer = useAgentOsComposer({
    agentSlug: slug || null,
    placeholder: t("Message {agent}...", {
      agent: agentName,
    }),
    // A message typed here but not sent yet survives leaving the page: the
    // hub's draft belongs to the agent, since that is all it can be sent to.
    draftStorageKey: composerDraftKey(workspaceSlug, "agent", slug),
    onSubmit: submitComposer,
    onPreviewAttachment: setAttachmentPreview,
    busy: starting || connectStarting,
    sendDisabled: runtimeAgentsLoading || !slug,
    canScheduleTasks: !disableAgentSettings && !disableSchedules && canRun && !runtimeAgentsLoading,
    extraChips: connectionChips,
    repositoryAgentSlug: repoSlug,
    repositoryGithub: canPickCodingRepository(runtimeAgent),
    repositoryUserId: viewer?.userId,
    trailingChips: codingCliChip,
    // The hub only ever starts a chat: its first message is a new one.
    historyChat: "new",
    meetingWelcome: true,
  });
  const {
    draft,
    setDraft,
    attachCommand,
    attachedCommandId,
    hasUploadingAttachment,
    textareaRef,
  } = composer;
  React.useEffect(() => {
    const consumePrompt = () => {
      // Read the same browser URL the shell uses. Its history navigation can
      // mount this hub while Next's search params still describe the old page.
      const url = new URL(window.location.href);
      const params = url.searchParams;
      if (params.get("agent") !== slug || params.has("thread")) return;
      const prompt = params.get("q");
      if (!prompt) return;
      setDraft(prompt);
      // Consume once so refresh/share doesn't re-paste over an edited draft.
      params.delete("q");
      updateShellUrl(`${url.pathname}${url.search}${url.hash}`, "replace");
      // Land ready to edit, with the caret at the end of the seeded text.
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focusEnd();
      });
    };
    consumePrompt();
    // Also handle another prefill while this agent's hub stays mounted.
    window.addEventListener("popstate", consumePrompt);
    return () => window.removeEventListener("popstate", consumePrompt);
  }, [slug, setDraft, textareaRef]);

  // The empty task list opens the existing scheduling guide. Keep the draft
  // intact and consume the marker once; the person still decides when to send.
  const scheduleTask = composer.host.scheduleTask;
  React.useEffect(() => {
    const consumeTaskSetup = () => {
      if (!scheduleTask || starting || connectStarting) return;
      const url = new URL(window.location.href);
      const params = url.searchParams;
      if (
        params.get("agent") !== slug || params.has("thread") ||
        params.get(SCHEDULE_TASK_PARAM) !== "1"
      ) return;
      params.delete(SCHEDULE_TASK_PARAM);
      updateShellUrl(`${url.pathname}${url.search}${url.hash}`, "replace");
      scheduleTask();
    };
    consumeTaskSetup();
    window.addEventListener("popstate", consumeTaskSetup);
    return () => window.removeEventListener("popstate", consumeTaskSetup);
  }, [connectStarting, scheduleTask, slug, starting]);

  // --- Specialist intro ---------------------------------------------------
  // Use the browser URL, as the shell does: Next's search params can still
  // describe Talent when this hub mounts after updateShellUrl navigates.
  // Consume the marker before any async work so Strict Mode and re-renders
  // cannot attach the same introduction twice. This only prepares a prompt:
  // the person starts the conversation by pressing Send.
  const hasPriorThread = conversations.some(
    (conversation) =>
      conversation.persisted === true &&
      conversation.isOwner === true &&
      !conversation.id.startsWith("cv_agent_") &&
      (conversation.threadAgentSlug ?? conversation.runtimeAgentSlug) === slug,
  );
  React.useEffect(() => {
    let active = true;
    const consumeIntro = () => {
      if (!active || !slug || runtimeAgentsLoading) return;
      const url = new URL(window.location.href);
      const params = url.searchParams;
      if (
        params.get("agent") !== slug ||
        params.get(AGENT_INTRO_PARAM) !== "1" ||
        params.has("thread")
      ) return;
      params.delete(AGENT_INTRO_PARAM);
      updateShellUrl(`${url.pathname}${url.search}${url.hash}`, "replace");
      // A known owned thread is sufficient. Otherwise check the full history
      // quietly: the loaded list may be incomplete, and the composer stays usable.
      if (
        !canRun || hasPriorThread || manualChatStartedRef.current ||
        draft || attachedCommandId
      ) return;
      void (async () => {
        try {
          const response = await apiFetch(
            `/api/chat/sessions/intro?agent=${encodeURIComponent(slug)}`,
          );
          if (!response.ok) {
            const body = (await response.json().catch(() => null)) as { error?: string } | null;
            throw new Error(body?.error ?? `HTTP ${response.status}`);
          }
          const body = (await response.json()) as { needsIntro?: boolean };
          // A manual edit, send, or navigation during the lookup wins over the intro.
          if (!active || manualChatStartedRef.current || !body.needsIntro) return;
          attachCommand(SELF_INTRODUCTION_COMMAND);
          textareaRef.current?.focus();
        } catch (err) {
          toast.error(
            t("Couldn't prepare the introduction: {error}", {
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        }
      })();
    };
    // The first Strict Mode setup is cleaned up before this runs, so only
    // the live setup consumes the marker and owns the history request.
    queueMicrotask(consumeIntro);
    window.addEventListener("popstate", consumeIntro);
    return () => {
      active = false;
      window.removeEventListener("popstate", consumeIntro);
    };
  }, [
    apiFetch, attachCommand, attachedCommandId, canRun, draft,
    hasPriorThread, runtimeAgentsLoading, slug, t, textareaRef,
  ]);

  // --- startNewThread -----------------------------------------------------
  const startNewThread = React.useCallback(async () => {
    if (!slug) return;
    // Guard the run path: a private agent the caller can't run would 403 on
    // send. The composer is replaced by a notice below, but keep this so no
    // keyboard shortcut or stale handler can fire a doomed request.
    if (!canRun) return;
    if (starting || connectStarting) return;
    if (hasUploadingAttachment) return;
    const value = composer.textareaRef.current?.getValue() ?? draft;
    const pendingAttachments = composer.consumeReadyAttachments();
    if (pendingAttachments === null) return;
    manualChatStartedRef.current = true;
    const id = newThreadId();
    // The first message runs through the same composition step as a thread
    // message: a pinned `/command` becomes its prompt block, and an `@agent`
    // mention becomes the hand-off directive.
    const trimmed = composer.composeMessage(value.trim(), pendingAttachments).trim();
    const hasContent = trimmed.length > 0 || pendingAttachments.length > 0;
    // Title/preview should read as what the user wrote, so a pinned command's
    // canned prompt collapses back to `/command` and a files-only send falls
    // back to the filenames — same shaping as a send from the thread view.
    const previewText =
      collapseTemplateBlocks(trimmed, TEMPLATE_BLOCK_TAGS) || pendingAttachments
            .map((a) => a.filename)
            .filter((name) => name.length > 0)
            .join(", ");
    const threadNumber =
      conversations.filter(
        (conversation) =>
          (conversation.threadAgentSlug ?? conversation.runtimeAgentSlug) ===
            slug && conversation.id !== `cv_agent_${slug}`,
      ).length + 1;
    const now = new Date();
    const time = now.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
    const optimisticUserMessage: ChatMessage | null = hasContent
      ? {
          id: `start_${id}`,
          author: "You",
          role: "human",
          time,
          createdAt: now.toISOString(),
          body: trimmed,
          attachments:
            pendingAttachments.length > 0 ? pendingAttachments : undefined,
        }
      : null;
    const thread: ChatConversation = {
      ...agent,
      id,
      title: previewText
        ? previewText.slice(0, 80)
        : threadNumber === 1
          ? "New chat"
          : `New chat ${threadNumber}`,
      preview: previewText ? previewText.slice(0, 80) : "No messages yet.",
      updatedAt: "now",
      unread: false,
      mention: false,
      needsApproval: false,
      saved: false,
      messages: optimisticUserMessage ? [optimisticUserMessage] : [],
      persisted: hasContent,
      runtimeAgentSlug: slug,
      threadAgentSlug: slug,
    };
    setConversations((prev) => [thread, ...prev]);
    composer.clearAttachedCommand();
    composer.setDraft("");

    if (hasContent) {
      const attachmentIds = pendingAttachments
        .map((a) => a.driveObjectId)
        .filter((v): v is string => Boolean(v));
      // AWAIT the run actually starting before opening the thread. The POST
      // resolves the instant the background run is created and streaming, so by
      // the time we navigate the thread page mounts, finds the run in the runs
      // index, and streams immediately — the same reliable path as opening an
      // existing thread (no optimistic-attach race that needed a manual
      // refresh). The body is the SSE replay we don't consume here; the detail
      // page reconnects via /api/chat/runs/<id>/stream once it mounts.
      setStarting(true);
      try {
        const response = await apiFetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            agentId: slug,
            sessionId: id,
            content: trimmed,
            attachments: attachmentIds,
            // The composer's pick for the coding CLI this agent drives.
            codingCli: codingCli.requestRef.current,
            // The voice picked beside Send, for an agent that voices scripts.
            voice: voicePick.requestRef.current,
          }),
        });
        void response.body?.cancel().catch(() => undefined);
        if (!response.ok) {
          console.warn(
            "[agent-hub] /api/chat returned non-OK",
            response.status,
          );
        }
      } catch (err) {
        console.warn("[agent-hub] /api/chat failed", err);
      } finally {
        setStarting(false);
      }
    }

    // The embed selects the new thread client-side (staying in the iframe); the
    // app switches the shell URL to the thread view.
    if (onThreadStarted) {
      onThreadStarted(id);
    } else {
      const params = new URLSearchParams();
      params.set("agent", slug);
      params.set("thread", id);
      // Switch to the thread view client-side via `updateShellUrl` rather
      // than `router.push` — no RSC refetch of the `force-dynamic` catch-all
      // page, so no `loading.tsx` blank-out and no shell remount.
      updateShellUrl(
        `${buildModuleUrl(workspaceSlug, "chat", "Direct messages")}?${params.toString()}`,
      );
    }
  }, [
    starting,
    connectStarting,
    agent,
    apiFetch,
    canRun,
    composer,
    conversations,
    draft,
    hasUploadingAttachment,
    onThreadStarted,
    setConversations,
    slug,
    workspaceSlug,
  ]);

  startNewThreadRef.current = () => {
    if (runtimeAgentsLoading || hasUploadingAttachment) return;
    void startNewThread();
  };

  return (
    <>
      <div className="chat-scrollbar relative h-full min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-2xl border bg-card @container/agent-hub">
        {/* Invitation to clone — the introduce-link landing action, so it
            leads the page. Soft family style (rounded surface, hairline
            border — the pixel look is retired), with the amber invitation
            accent the sidebar and inbox rows use; hidden once the viewer's
            copy exists. */}
        {cloneOffered && !alreadyCloned ? (
          <section className="m-4 flex flex-wrap items-center gap-4 rounded-xl border bg-background p-4">
            <div className="size-12 shrink-0">
              <AgentAvatar slug={slug} name={agentName} px={48} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-sm font-semibold tracking-tight">
                <GitBranch className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                {t("Invitation to clone")}
              </p>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                {t("The copy joins your team — you'll connect your own accounts.")}
              </p>
            </div>
            <Button
              size="sm"
              className="h-8 shrink-0 gap-1.5"
              disabled={cloning}
              onClick={() => void cloneToMyTeam()}
            >
              {cloning ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <CopyPlus className="size-4" />
              )}
              {t("Clone to my team")}
            </Button>
          </section>
        ) : null}

        <Hero
          key={slug}
          t={t}
          agentName={agentName}
          slug={slug}
          model={agentModel}
          description={agentDescription}
          meetingWelcome={Boolean(canRun && meetingRecorder && composer.host.canRecordMeeting)}
          voiceWelcome={Boolean(canRun && voicePick.enabled && slug)}
          isPrivate={isPrivate}
          settingsHref={agentSettingsHref}
          canCall={!disableAgentSettings && Boolean(slug) && !runtimeAgentsLoading && canRun}
          composer={canRun ? (
            <>
              {voicePick.enabled && slug ? (
                <div className="mb-6 px-4">
                  <VoicePickerSetup
                    key={slug}
                    agentSlug={slug}
                    pick={voicePick.pick}
                    onChange={voicePick.setPick}
                    disabled={starting || connectStarting || runtimeAgentsLoading}
                  />
                </div>
              ) : null}
              <AgentOsComposerHost composer={composer} standalone className="relative w-full" />
            </>
          ) : (
            <RestrictedComposerNotice t={t} isPrivate={isPrivate} />
          )}
          onUseSkill={canRun && !runtimeAgentsLoading ? (skill) => {
            // The same `$id` the composer's skill menu inserts, so the send
            // carries the instruction to load it.
            const token = `$${skillIdFromRef(skill.id)} `;
            composer.setDraft((current) => !current || /\s$/.test(current) ? `${current}${token}` : `${current} ${token}`);
            // Focus after the skill dialog has restored its trigger focus.
            requestAnimationFrame(() => requestAnimationFrame(() => {
              textareaRef.current?.focus();
              textareaRef.current?.scrollIntoView({ block: "nearest" });
            }));
          } : undefined}
          profileHtml={profileHtml}
          capabilities={{ toolItems, skillItems, mcpItems }}
          tasks={!disableAgentSettings && !disableSchedules && canRun && slug ? (
            <ChatSchedulesPanel key={slug} agentSlug={slug} canRunAgent={canRun} layout="preview" />
          ) : null}
          channels={
            !disableAgentSettings
              ? {
                  loading: channelsLoading && channelConnections === null,
                  error: channelsError,
                  connections: visibleChannels,
                  manageHref: agentSettingsHref
                    ? `${agentSettingsHref}?tab=channels`
                    : null,
                  agentSlug: slug,
                }
              : null
          }
          keysAgent={
            slug
              ? {
                  // The slug lets the notice see a key connected to THIS
                  // agent (Exa), not just the workspace-wide one.
                  id: slug,
                  name: agentName,
                  model: agentModel,
                  toolNames:
                    agent.runtimeAgentToolNames ??
                    runtimeAgent?.tool_names ??
                    undefined,
                }
              : null
          }
        />
      </div>
      <AttachmentPreviewDialog
        preview={attachmentPreview}
        onOpenChange={(open) => {
          if (!open) setAttachmentPreview(null);
        }}
        onMarkUp={(file) => {
          setAttachmentPreview(null);
          composer.imageMarkup.api.open({ kind: "attachment", ...file });
        }}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// Hero — conversation first, with the full agent profile below the fold
// ---------------------------------------------------------------------------

/**
 * The first viewport centers the identity, shared composer, and tasks.
 * Agent metadata, skills, channels, and the authored profile remain in the same
 * scroller below it, reachable from the details button or by scrolling.
 *
 * The HTML profile (docs/plans/agent-profile-html.md) renders in a sandboxed
 * iframe: `allow-scripts` WITHOUT `allow-same-origin` gives the document an
 * opaque origin (no app session/cookies/parent DOM), and `composeProfileDoc`
 * prepends a no-network CSP, so a hostile profile cannot phone out. The frame
 * auto-sizes via the height reporter the composer injects (source-checked +
 * clamped in `AgentProfileFrame` — a lying profile can only make itself tall,
 * never touch the app). The plain-text description introduces the agent above
 * the composer; the raw system prompt never renders here.
 *
 * The channel cards show where this agent can be reached —
 * connect / disconnect / QR flows stay on the settings Channels tab behind
 * their settings menus. `channels` is null in the embed, which hides the cards.
 */
function Hero({
  t,
  agentName,
  slug,
  model,
  description,
  meetingWelcome,
  voiceWelcome,
  isPrivate,
  settingsHref,
  canCall,
  composer,
  onUseSkill,
  profileHtml,
  capabilities,
  tasks,
  channels,
  keysAgent,
}: {
  t: TFn;
  agentName: string;
  slug: string;
  model: string | null;
  description: string | null;
  meetingWelcome: boolean;
  voiceWelcome: boolean;
  isPrivate: boolean;
  settingsHref: string | null;
  canCall: boolean;
  composer: React.ReactNode;
  onUseSkill?: (skill: CapabilityItem) => void;
  profileHtml: string | null;
  /** Tools and skills have visible sections; MCP connections remain a counter. */
  capabilities: {
    toolItems: CapabilityItem[];
    skillItems: CapabilityItem[];
    mcpItems: CapabilityItem[];
  };
  tasks: React.ReactNode;
  channels: {
    loading: boolean;
    error: boolean;
    connections: ChannelConnection[];
    manageHref: string | null;
    agentSlug?: string | null;
  } | null;
  keysAgent: {
    /** Agent slug — lets a key connected to THIS agent count as set. */
    id?: string;
    name: string;
    model: string | null | undefined;
    toolNames?: string[];
  } | null;
}) {
  const markRef = React.useRef<HTMLDivElement | null>(null);
  const detailsRef = React.useRef<HTMLElement | null>(null);
  return (
    <>
      <section className="flex min-h-full flex-col">
        <div className="flex min-h-16 shrink-0 flex-wrap items-center justify-end gap-2 px-4 pt-4 @md/agent-hub:px-6">
          <MissingKeysNotice variant="badge" agent={keysAgent} />
          {canCall ? <VoiceCallButton agentId={slug} agentName={agentName} compact hideWithoutKey /> : null}
          {settingsHref ? (
            <Button size="sm" variant="outline" nativeButton={false}
              render={<a href={settingsHref} aria-label={t("Settings")} title={t("Settings")} />}>
              <Settings className="size-3.5" />
              <span className="hidden @md/agent-hub:inline">{t("Settings")}</span>
            </Button>
          ) : null}
        </div>

        <div className={cn(
          "flex flex-1 flex-col items-center justify-center",
          tasks ? "py-6 @md/agent-hub:py-8" : "py-10 @md/agent-hub:py-14",
        )}>
          <div className="flex w-full max-w-2xl flex-col items-center px-6 text-center">
            {/* Save the generated SVG from the mark itself, as on the detail page. */}
            <div className="group relative mb-5 size-16 shrink-0">
              <div ref={markRef} className="size-16">
                <AgentAvatar slug={slug} name={agentName} px={64} />
              </div>
              <SaveMarkMenu t={t} markRef={markRef} slug={slug} agentName={agentName} />
            </div>
            <div className="flex max-w-full flex-wrap items-center justify-center gap-2">
              <h1 className="min-w-0 text-balance break-words text-2xl font-semibold tracking-tight [overflow-wrap:anywhere] @md/agent-hub:text-3xl">
                {agentName}
              </h1>
              {/* With one person, private from whom? A local edition leaves the mark out. */}
              {isPrivate && !isLocalEdition() ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground"
                  title={t("Private — only its owner can chat with this agent.")}>
                  <Lock className="size-3" />{t("Private")}
                </span>
              ) : null}
            </div>
            {meetingWelcome ? (
              <p className="mt-4 text-sm leading-relaxed text-muted-foreground">{t("Record your meeting and turn it into decisions and next steps.")}</p>
            ) : voiceWelcome ? (
              <p className="mt-4 text-sm leading-relaxed text-muted-foreground">{t("Turn your words into audio, in a voice you choose.")}</p>
            ) : description ? (
              <AgentDescription key={description} description={description} t={t} />
            ) : null}
          </div>

          {/* Keep the real composer mounted once: drafts, attachments, and
              skill/mention commands use the same implementation as a thread. */}
          <div className="mt-8 w-full max-w-3xl">{composer}</div>
          {tasks ? <div className="mt-6 w-full max-w-3xl px-6 empty:hidden">{tasks}</div> : null}
        </div>

        <div className="flex shrink-0 justify-center px-6 pb-5">
          <Button variant="ghost" size="sm" className="gap-2 text-muted-foreground" onClick={() => {
            detailsRef.current?.focus({ preventScroll: true });
            detailsRef.current?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
          }}>
            {t("Agent details")}<ArrowDown className="size-3.5" />
          </Button>
        </div>
      </section>

      <section ref={detailsRef} tabIndex={-1} aria-label={t("Agent details")} className="border-t px-4 py-6 outline-none @md/agent-hub:px-6">
        <div className="mx-auto max-w-4xl space-y-6">
          {(meetingWelcome || voiceWelcome) && description ? <p className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{description}</p> : null}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
            <span className="inline-flex min-w-0 items-center gap-1 font-mono [overflow-wrap:anywhere]">
              <AgentIcon className="size-3 shrink-0" />@{displayAgentHandle(slug || "agent")}
            </span>
            {model ? <span className="inline-flex min-w-0 items-center gap-1 [overflow-wrap:anywhere]"><ModelIcon className="size-3 shrink-0" />{model}</span> : null}
            <CapabilityChips toolItems={[]} skillItems={[]} mcpItems={capabilities.mcpItems} />
          </div>
          <AgentProfileTools key={slug} items={capabilities.toolItems} />
          <AgentProfileSkills items={capabilities.skillItems} canReadDetails={Boolean(settingsHref)} onUseSkill={onUseSkill} />
          {channels ? <AgentProfileChannels {...channels} /> : null}
          {profileHtml ? (
            <AgentProfileFrame
              html={profileHtml}
              title={t("{name} profile", { name: agentName })}
              // The card is painted in this agent's own accent, so it matches the
              // avatar directly above it rather than a palette its author guessed.
              slug={slug}
              name={agentName}
              fit="natural"
              // A profile's setup step can point at the settings tab that
              // completes it. Only known destinations are honored, and only when
              // settings are reachable at all — in the embed `settingsHref` is
              // null, so the request is dropped rather than navigating the
              // iframe out of the host page.
              onNavigate={(target) => {
                if (target === "channels" && settingsHref) {
                  updateShellUrl(`${settingsHref}?tab=channels`);
                }
              }}
            />
          ) : null}
        </div>
      </section>
    </>
  );
}

/**
 * Save the agent's mark as an image.
 *
 * It has to be an explicit control: the mark is generated inline SVG with no
 * file behind it (see `save-mark.ts`), so right-click → "Save image as…" finds
 * nothing to offer.
 *
 * It rides the mark's corner rather than the header's action row, because an
 * icon parked next to Settings has to be read to be understood, while a badge
 * on the image it downloads explains itself. The cost of moving it there is
 * that hover is not universal, so the button does not depend on hover alone:
 * it also appears on keyboard focus, stays up while its menu is open, and is
 * permanently visible where there is no hover at all (`hover: none` — touch),
 * since a control you can never reveal is a control that does not exist.
 */
function SaveMarkMenu({
  t,
  markRef,
  slug,
  agentName,
}: {
  t: TFn;
  markRef: React.RefObject<HTMLDivElement | null>;
  slug: string;
  agentName: string;
}) {
  const [saving, setSaving] = React.useState<MarkFormat | null>(null);

  const save = React.useCallback(
    async (format: MarkFormat) => {
      const svg = markRef.current?.querySelector("svg");
      if (!svg) return;
      setSaving(format);
      try {
        await saveAgentMark(svg, { slug, name: agentName }, format);
      } catch (err) {
        toast.error(
          t("Couldn't save the image: {reason}", {
            reason: err instanceof Error ? err.message : String(err),
          }),
        );
      } finally {
        setSaving(null);
      }
    },
    [agentName, markRef, slug, t],
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={t("Save image")}
            title={t("Save image")}
            className={cn(
              "absolute -right-1 -bottom-1 inline-flex size-6 cursor-pointer items-center justify-center",
              "rounded-full border bg-background text-muted-foreground shadow-sm outline-none",
              "transition-opacity hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
              // Hidden until the mark is hovered — but never hidden from a
              // keyboard, from its own open menu, or on a pointer that cannot
              // hover.
              "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100",
              "[@media(hover:none)]:opacity-100",
            )}
          />
        }
      >
        {saving ? (
          <Loader2 className="size-3 animate-spin" />
        ) : (
          <ImageDown className="size-3" />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56 p-1">
        {/* The label is a GROUP label in Base UI: `Menu.GroupLabel` reads its
            group from context and throws without one, so it cannot be a bare
            child of the popup. Every other labelled menu here wraps it the same
            way. */}
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t("Save image")}</DropdownMenuLabel>
          <DropdownMenuItem
            disabled={saving !== null}
            onClick={() => void save("png")}
            className="px-2 py-1.5"
          >
            <ImageDown className="size-4 text-muted-foreground" />
            <span className="flex-1">{t("PNG image")}</span>
            <span className="font-mono text-[10px] text-muted-foreground">
              {MARK_PNG_SIZE}px
            </span>
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={saving !== null}
            onClick={() => void save("svg")}
            className="px-2 py-1.5"
          >
            <FileCode className="size-4 text-muted-foreground" />
            <span className="flex-1">{t("SVG image")}</span>
            <span className="text-[10px] text-muted-foreground">{t("Vector")}</span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------------------------------------------------------------------------
// Restricted notice — shown in place of the composer when the caller can't run
// this agent (a private agent owned by another member). Mirrors the run path's
// 403 so the user sees *why* there's no composer instead of a doomed send.
// ---------------------------------------------------------------------------

function RestrictedComposerNotice({
  t,
  isPrivate,
}: {
  t: TFn;
  isPrivate: boolean;
}) {
  return (
    <div>
      <div className="w-full px-6 pb-4">
        <div className="pointer-events-auto flex items-start gap-3 rounded-2xl border bg-background/70 px-4 py-3 backdrop-blur-xl">
          <Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 text-sm">
            <p className="font-medium text-foreground">
              {isPrivate
                ? t("This agent is private")
                : t("You can't chat with this agent")}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {isPrivate
                ? t("Only its owner can start a chat with this agent.")
                : t("You don't have permission to run this agent.")}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

