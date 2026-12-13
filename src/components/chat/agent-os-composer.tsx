"use client";

/* eslint-disable react-hooks/refs -- The composer API carries refs for JSX bindings and event handlers; render does not read .current. */

import { ArrowUp, CalendarClock, CircleDot, ListEnd, Loader2, Square } from "lucide-react";
import * as React from "react";
import { Toaster } from "@/components/ui/toaster";
import {
  appendMentionDirective,
  mentionAliasesFor,
  mentionableRuntimeAgents,
  type MentionableAgent,
} from "./agent-mention";
import { AgentOsAgentMentionButton } from "./agent-mention-menu";
import type { AttachmentPreview } from "./attachment-preview-dialog";
import { AgentOsAddMenuButton } from "./chat-composer-ui";
import { useChatConversations } from "./context";
import {
  canCreateAgents,
  describeSourceAgentConfig,
} from "./create-agent-command";
import { goalPrompt, goalRoute } from "./goal-command";
import {
  ComposerTemplateChip,
  type ComposerTemplate,
} from "./composer-template-chip";
import {
  AgentOsComposerEditor,
  type ComposerEditorHandle,
} from "./agent-os-composer-editor";
import {
  ComposerAttachmentContext,
  ComposerImageTray,
} from "./composer-attachment-chips";
import {
  useComposerAttachments,
  isComposerImage,
  type ComposerAttachment,
} from "./use-composer-attachments";
import { useComposerPastedText } from "./use-composer-pasted-text";
import { ImageMarkupContext, useImageMarkupSession } from "./image-markup-context";
import { ComposerCard, ComposerSendButton } from "./composer-card";
import { ComposerMoreMenu } from "./composer-more-menu";
import {
  HistorySharingNotice,
  historyNoticeOwnerId,
  type HistoryNoticeChat,
} from "./history-sharing-notice";
import {
  AgentOsSlashCommandButton,
  type AgentOsSlashCommand,
} from "./slash-command-menu";
import {
  SELF_INTRODUCTION_COMMAND,
  SCHEDULE_TASK_COMMAND,
  SLASH_COMMAND_IDS,
  wrapTemplateBlock,
} from "./slash-command-templates";
import { appendSkillDirective } from "./skill-mention";
import { useClaudeCodeCommands } from "./use-claude-code-commands";
import { AgentOsSkillMentionButton } from "./skill-mention-menu";
import { useComposerSkills } from "./use-composer-skills";
import { useComposerDraftPersistence } from "./use-composer-draft";
import { SendShortcutSetting } from "./send-shortcut-setting";
import { useSendShortcut } from "./use-send-shortcut";
import { useAudioInput } from "./use-audio-input";
import { AudioInputControls, AudioInputStatus } from "./audio-input-controls";
import { ComposerMeetingRecorder, type RecordingUpload } from "./meeting-recorder/composer-meeting-recorder";
import { useMeetingRecorder } from "./meeting-recorder/meeting-recorder-provider";
import type { ChatMessageAttachment } from "@/components/shell/types";
import { CHAT_ATTACHMENT_ACCEPT } from "@/lib/chat/attachment-limits";
import { AGENT_INTRO_INSTRUCTION } from "@/lib/chat/agent-intro";
import { composerEnterAction, steerShortcutLabel } from "@/lib/chat/send-shortcut";
import {
  attachmentToken,
  composerAttachmentIds,
  composerMessageText,
  composerSegments,
  removeAttachmentTokens,
} from "@/lib/chat/composer-document";
import { composerScratchDraft, type ComposerDraft } from "@/lib/chat/composer-drafts";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useWorkspaceFetchContext } from "@/lib/api/workspace-fetch-context";
import { isLocalEdition } from "@/lib/local-edition";
import { useCodingRepositorySelection } from "./use-coding-repository-selection";
import { CodingRepositoryPicker, useMacCodingFoldersAvailable } from "./coding-repository-picker";
import { appendCodingRepository } from "@/lib/chat/coding-repository";
import { appendClaudeCodeCommandDirective, drivesClaudeCode } from "@/lib/chat/claude-code-commands";
import { appendImageMarkupDirective } from "@/lib/chat/image-markup";
import { canRecordMeetings } from "@/lib/meeting-recorder/recording";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type UseAgentOsComposerOptions = {
  /** The agent this composer talks to — excluded from its own `@` roster. */
  agentSlug: string | null;
  /** Editor placeholder. Hosts word it themselves (thread vs new chat). */
  placeholder: string;
  /** Prompt handed over via `?q=` — seeds the draft on mount. */
  initialDraft?: string;
  /**
   * Where to keep unsent text so leaving the page doesn't discard it. Build
   * it with `composerDraftKey` (`@/lib/chat/composer-drafts`); null turns
   * persistence off. The text is kept with its uploaded files; not the
   * pinned `/command`.
   */
  draftStorageKey?: string | null;
  /**
   * A send was requested. Receives the RAW typed text: the host decides what
   * to do with it and runs it through `composeMessage` on its own send path
   * (the thread folds composition into `onSend`, which other callers share).
   */
  onSubmit: (value: string) => void;
  /** Open the preview dialog for a staged attachment chip the user clicked. */
  onPreviewAttachment?: (preview: AttachmentPreview) => void;
  /** The composer took focus (the thread collapses its profile card). */
  onFocus?: () => void;
  /** A turn is in flight: show Stop and Send next. */
  isRunning?: boolean;
  /** Stop the in-flight turn. */
  onStop?: () => void;
  /**
   * The in-flight turn is not this person's to stop (a thread shared with
   * them, running someone else's turn): Stop renders disabled, with the
   * reason as its title, instead of a Stop that silently does nothing.
   */
  stopDisabled?: boolean;
  /**
   * Park the RAW typed text to go out after the in-flight turn ends. While
   * `isRunning`, the send shortcut and the button beside Stop call this.
   * Hosts with nothing to park behind (the hub has no run) leave it unset.
   */
  onQueue?: (value: string) => void;
  /**
   * Hand the RAW typed text to the reply in progress instead (a steer:
   * docs/chat-follow-up-steer.md), on the send shortcut plus one more key.
   * Left unset where there is no reply to steer; `canSteer` says whether this
   * person can steer the one running now. A draft with files is never offered
   * to it: it goes to `onQueue`.
   */
  onSteer?: (value: string) => void;
  /** The reply in flight takes a steered message from this person. */
  canSteer?: boolean;
  /** A send is being started (the hub's awaited POST): spinner on the button. */
  busy?: boolean;
  /** Host-specific reason the send button is unavailable. */
  sendDisabled?: boolean;
  /** Show the scheduling shortcut only where this agent's tasks are available. */
  canScheduleTasks?: boolean;
  /** Put the meeting controls above the new-chat composer. */
  meetingWelcome?: boolean;
  /** Connection status rendered in its own row above the composer toolbar. */
  extraChips?: React.ReactNode;
  /** The agent, when it drives a coding CLI: what it works on can be picked per message. */
  repositoryAgentSlug?: string | null;
  /** That agent has GitHub, so its repositories are offered. A folder on the Mac needs none. */
  repositoryGithub?: boolean;
  repositoryUserId?: string | null;
  /** Undefined on the new-chat composer. Existing threads supply their own last choice, including null. */
  lastRepository?: string | null;
  /**
   * Chips rendered at the OTHER end of the toolbar row — inside the send
   * button's column, immediately to its left. For ambient status that is
   * about the conversation rather than about composing (the context-usage
   * ring), which would otherwise crowd the `+` / `/` / `@` cluster.
   */
  trailingChips?: React.ReactNode;
  /**
   * The chat this composer sends into, for the "Share chat history" notice:
   * `"new"` before the chat has started, or who started it and when. When the
   * agent's owner can read that chat, the composer says so. Leave unset where
   * there is no chat to speak of.
   */
  historyChat?: HistoryNoticeChat | null;
};

/** Names of Agent OS's own commands, which a Claude Code command of the same name never takes over. */
const RESERVED_COMMAND_IDS: ReadonlySet<string> = new Set(SLASH_COMMAND_IDS);

export function useAgentOsComposer(options: UseAgentOsComposerOptions) {
  const {
    agentSlug,
    placeholder,
    initialDraft = "",
    draftStorageKey = null,
    onSubmit,
    onPreviewAttachment,
    onFocus,
    isRunning = false,
    onStop,
    stopDisabled = false,
    onQueue,
    onSteer,
    canSteer = false,
    busy = false,
    sendDisabled = false,
    canScheduleTasks = false,
    extraChips,
    trailingChips,
  } = options;
  const t = useT();
  const { runtimeAgents, runtimeReadySlugs } = useChatConversations();
  const {
    shortcut: sendShortcut,
    setShortcut: setSendShortcut,
    shortcutLabel: sendShortcutLabel,
    modifierLabel: modifierShortcutLabel,
  } = useSendShortcut();
  const [draft, setDraft] = React.useState(initialDraft);
  // A coding agent with no GitHub still has something to pick in the Mac app: a folder on the Mac.
  const macFolders = useMacCodingFoldersAvailable();
  const repoSlug = options.repositoryGithub || macFolders ? options.repositoryAgentSlug : null;
  const workspaceSlug = useWorkspaceSlug();
  const fetchContext = useWorkspaceFetchContext();
  const viewerId = fetchContext?.embedViewer ? fetchContext.viewerUserId
    : isLocalEdition() ? "local-owner" : options.repositoryUserId;
  const { repository, selectRepository, restoreRepository } = useCodingRepositorySelection({
    workspaceSlug, viewerId, agentSlug: repoSlug, draftStorageKey, threadRepository: options.lastRepository,
  });
  const textareaRef = React.useRef<ComposerEditorHandle>(null);
  const audioInput = useAudioInput({
    scope: draftStorageKey ?? agentSlug,
    disabled: busy,
    onText: (text) => {
      const editor = textareaRef.current;
      if (editor) {
        const value = editor.getValue();
        editor.focusEnd();
        editor.insertText(`${value && !/\s$/.test(value) ? " " : ""}${text}`);
      } else setDraft((current) => `${current}${current && !/\s$/.test(current) ? " " : ""}${text}`);
    },
  });
  const [attachedCommandId, setAttachedCommandId] = React.useState<
    string | null
  >(null);
  const insertFiles = React.useCallback((files: ComposerAttachment[], options?: { textIfEmpty?: string }) => {
    if (!files.length) return;
    const pasted = files.some((file) => file.pastedText !== undefined);
    if (textareaRef.current)
      textareaRef.current.insertAttachments(files, { pad: !pasted, textIfEmpty: options?.textIfEmpty });
    else
      setDraft(
        (current) => {
          const text = !current.trim() && options?.textIfEmpty ? `${options.textIfEmpty} ` : current;
          return pasted
            ? `${text}${files.map(attachmentToken).join("")}`
            : `${text}${text && !/\s$/.test(text) ? " " : ""}${files.map(attachmentToken).join(" ")} `;
        },
      );
  }, []);
  const removeReference = React.useCallback((id: string) => {
    if (textareaRef.current) textareaRef.current.removeAttachment(id);
    else setDraft((current) => removeAttachmentTokens(current, id));
  }, []);
  const replaceReference = React.useCallback(
    (id: string, file: ComposerAttachment) =>
      textareaRef.current?.replaceAttachment(id, file) ?? false,
    [],
  );
  const attachmentsApi = useComposerAttachments({
    draft,
    onInsert: insertFiles,
    onRemoveReference: removeReference,
    onReplaceReference: replaceReference,
    onPreview: onPreviewAttachment,
  });
  const pastedText = useComposerPastedText({
    editorRef: textareaRef,
    draft,
    files: attachmentsApi,
  });
  // Uploaded files come back with the draft as chips; pastes as their text.
  // A file still uploading is asked for again (`composer-drafts.ts`).
  const { restoreDraftFiles } = attachmentsApi;
  const restoreDraft = React.useCallback(
    (stored: ComposerDraft) => {
      restoreDraftFiles(stored.files, stored.dropped);
      setDraft((current) => (current.length > 0 ? current : stored.text));
    },
    [restoreDraftFiles],
  );
  useComposerDraftPersistence(
    draftStorageKey,
    composerScratchDraft(draft, attachmentsApi.items),
    restoreDraft,
  );
  const visibleAttachments = attachmentsApi.attachments.filter(
    (item) => item.status === "ready",
  );
  // Kept as the host gate's existing name: failures and missing references also block send.
  const hasUploadingAttachment = attachmentsApi.blocked;
  const focusComposerEnd = React.useCallback(() => {
    requestAnimationFrame(() => textareaRef.current?.focusEnd());
  }, []);
  // Drawing on a picture: the dialog, and the marked-up copy landing here as
  // an attachment with the caret back in the editor for the note.
  const imageMarkup = useImageMarkupSession(attachmentsApi, focusComposerEnd);
  const scheduleTask = React.useCallback(() => {
    if (!canScheduleTasks || !agentSlug || busy) return;
    setAttachedCommandId(SCHEDULE_TASK_COMMAND);
    focusComposerEnd();
  }, [agentSlug, busy, canScheduleTasks, focusComposerEnd]);

  // --- `@agent` mentions --------------------------------------------------

  // The roster is every agent this member may run that the runtime can
  // actually mount right now, minus the agent this composer talks to (see
  // `mentionableRuntimeAgents`). Mentioning one doesn't open a second thread:
  // the message still goes to THIS agent, carrying the dispatch instruction
  // appended at send time (see `composeMessage`).
  const mentionableAgents = React.useMemo<MentionableAgent[]>(() => {
    return (
      mentionableRuntimeAgents(runtimeAgents, runtimeReadySlugs, agentSlug)
        // Seeded managers also answer to their role in every locale, so `@agent`
        // finds a Japanese-named エージェントマネージャー on a legacy `assistant-`
        // slug (see `mentionAliasesFor`).
        .map((agent) => ({
          slug: agent.slug,
          name: agent.name || agent.slug,
          description: agent.description ?? undefined,
          aliases: mentionAliasesFor(agent.slug),
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
    );
  }, [agentSlug, runtimeAgents, runtimeReadySlugs]);

  // The "@" button seeds the draft the way the "/" button does — the menu
  // itself lives in the editor and opens off the caret, so all this has to
  // do is put an `@` where the caret will land.
  const openMentionMenu = React.useCallback(() => {
    textareaRef.current?.insertText(" @");
  }, []);

  // The roster row of the agent this composer talks to: its skills for `$`,
  // its tools and configuration for the `/` commands below.
  const currentAgent = React.useMemo(
    () => runtimeAgents.find((agent) => agent.slug === agentSlug) ?? null,
    [agentSlug, runtimeAgents],
  );

  // "Record a meeting" belongs to agents that can transcribe one: the
  // `transcribe_meeting` tool (Meeting Minutes Emma, or any agent given the
  // meeting-minutes bundle), not to every agent. docs/meeting-minutes.md.
  const canRecordMeeting = Boolean(agentSlug) && canRecordMeetings(currentAgent?.tool_names);
  const [meetingDialogOpen, setMeetingDialogOpen] = React.useState(false);

  // --- `$skill` tokens ----------------------------------------------------

  // `$` lists the skills attached to this agent, the same list its profile
  // shows. Draft storage and send retain the readable `$id` token, and
  // the send adds the instruction to load it (see `composeMessage` and
  // `skill-mention.ts`).
  const skills = useComposerSkills(currentAgent?.skill_names);
  const openSkillMenu = React.useCallback(() => {
    textareaRef.current?.insertText(" $");
  }, []);

  // --- Claude Code's own commands ----------------------------------------

  // An agent that drives the `claude` CLI (Claude Code Cody) also offers that
  // CLI's commands in the `/` menu: its skills, plugin and custom commands,
  // and the built-ins that work in a one-shot run. Picking one writes
  // `/name ` into the draft; the message goes out as typed, and a note asks
  // the agent to hand it to `claude -p` unchanged (`claude-code-commands.ts`).
  // A name Agent OS uses for a command of its own keeps that meaning.
  const reportedClaudeCodeCommands = useClaudeCodeCommands(agentSlug, drivesClaudeCode(currentAgent));
  const claudeCodeCommands = React.useMemo(
    () => reportedClaudeCodeCommands.filter((command) => !RESERVED_COMMAND_IDS.has(command.name)),
    [reportedClaudeCodeCommands],
  );

  // --- `/command` pin -----------------------------------------------------

  // `/create-agent` is offered only to an agent that can build agents itself:
  // `agent_create` is an admin tool the workspace's admin agent and each
  // member's Agent Manager carry and ordinary workers don't (see
  // `create-agent-command.ts`). Both that gate and the configuration block
  // the prompt ships — what the new agent has to be built to match — read the
  // roster row the composer already holds, rather than asking the model to
  // look itself up with `agent_get`.
  const offersCreateAgent = canCreateAgents(currentAgent);
  const sourceAgentConfig = React.useMemo(
    () => describeSourceAgentConfig(currentAgent, agentSlug),
    [agentSlug, currentAgent],
  );
  // `/goal` is on every agent with a Project Manager behind it: the Project
  // Manager builds the goal's Project itself, any other agent plans it and
  // hands the build to the person's own Project Manager (see `goal-command.ts`).
  const goalSetup = React.useMemo(
    () => goalRoute(currentAgent, runtimeAgents),
    [currentAgent, runtimeAgents],
  );

  // Slash-command prompt bodies, keyed by command id. Two ways in, one
  // outgoing shape: picking a command (the "/" button or the editor's
  // type-`/` menu) PINS it as a composer chip, and typing `/command` by
  // hand expands at send time. Either way the message goes out as the
  // command's localized prompt wrapped in `<command>…</command>` tags,
  // with whatever the user typed appended as extra context. Unknown
  // `/words` send literally, and programmatic sends (ask_user answers,
  // retries, seeded prompts) are never touched.
  const slashCommandPrompts = React.useMemo<Record<string, string>>(
    () => ({
      [SELF_INTRODUCTION_COMMAND]: t(AGENT_INTRO_INSTRUCTION),
      ...(canScheduleTasks && agentSlug
        ? {
            [SCHEDULE_TASK_COMMAND]: t(
              "Help me create a scheduled task. Use the context I've provided and ask about any missing details: what to do, when and how often to run it, the time zone, and where to send the result. Summarize the setup and wait for my confirmation before creating it.",
            ),
          }
        : {}),
      "create-skill": t(
        "Create a reusable skill from this conversation: review our interactions in this thread, distill the repeatable workflow into clear step-by-step instructions, and save it with the `skill_upsert` tool — pick a short lowercase skill id and a description of when to use the skill. Then attach it to yourself with `self_update` (`attach_skills`): a saved skill reaches only the agents it is attached to, and this command is my go-ahead for that change. If you can't attach it here, say why and that someone who can edit you can add it from your Skills tab. Finally, reply with the skill id, a summary of what it covers, and whether it is now attached to you (it takes effect from your next turn); other agents can add it from their own Skills tab.",
      ),
      // Only where the agent can act on it (`offersCreateAgent`); elsewhere
      // the id is absent here too, so a hand-typed `/create-agent` sends as
      // plain text like any unknown `/word`. The `{config}` block travels as
      // data, so the new agent can be given the same tools, MCP clients, and
      // skills that made the work possible here.
      ...(offersCreateAgent
        ? {
            "create-agent": t(
              "Turn what we did in this conversation into a dedicated agent. First review this thread and write the workflow down: the goal, the steps in the order they happened, the inputs and sources each step needs, the rules and decisions we settled on along the way, and what the finished result looks like. What made that work possible is your own configuration:\n\n{config}\n\nThen build the agent with the `agent_create` tool: the whole workflow as its instructions, and the same `tool_names`, `mcp_client_ids`, `skill_names`, and `model` (leave out only what this workflow genuinely never touched), under a name and slug that say what it does. Report back every `auth_warnings` entry `agent_create` returns — a new agent starts with no credentials of its own, so every connection this work depends on has to be authorized for it separately. Then tell me the new agent's name and slug, what it can now do from start to finish, and exactly which connections I have to authorize before it can run.",
              { config: sourceAgentConfig },
            ),
          }
        : {}),
      // Absent only when no Project Manager could build it (`goalRoute`).
      ...(goalSetup ? { goal: goalPrompt(goalSetup, t) } : {}),
      compact: t(
        "Compact this conversation: distill everything so far into a standalone summary and save it as `COMPACT.md` in the current thread's workspace directory, overwriting any existing version. If the conversation extends beyond your visible history, first read the full thread with the `agent_thread_fetch` tool — your own agent slug plus the `thread_id` from the Agent computer context — and page through all of it. The summary must stand on its own: the user's goals, decisions made and why, the current state of the work, open items, and every important file path. After saving the file, reply with a brief recap of the summary. From the next message on the saved summary is added to your context automatically and the messages it covers are hidden from you, so anything you leave out of the file is forgotten.",
      ),
    }),
    [goalSetup, offersCreateAgent, sourceAgentConfig, canScheduleTasks, agentSlug, t],
  );
  // The hub remounts the composer per conversation, so a pin can't outlive
  // the agent that offered it — but the roster row can change underneath a
  // mounted one (an `agent_update` that drops `agent_create` is patched in
  // live). A pinned command no longer on offer would then send as an empty
  // message: its chip is gone, yet the pin still counts as content for
  // `canSendWithoutText`. Drop it instead.
  React.useEffect(() => {
    if (attachedCommandId && !(attachedCommandId in slashCommandPrompts)) {
      setAttachedCommandId(null);
    }
  }, [attachedCommandId, slashCommandPrompts]);

  const expandSlashCommand = React.useCallback(
    (typed: string): string => {
      const match = /^\/([a-z0-9][a-z0-9-]*)(?:\s+([\s\S]*))?$/.exec(typed);
      const prompt = match ? slashCommandPrompts[match[1]] : undefined;
      if (!prompt) return typed;
      // Wrap in the command-named tags so the typed path sends the same
      // shape as a pinned chip (see composeMessage).
      const block = wrapTemplateBlock(match![1], prompt);
      const extra = match?.[2]?.trim();
      return extra ? `${block}\n\n${extra}` : block;
    },
    [slashCommandPrompts],
  );

  /**
   * Turn a composer draft into the message that actually goes out: a pinned
   * command becomes its `<command>…</command>` block with the typed text
   * appended as context; otherwise a hand-typed `/command` expands. Any
   * `@agent` the user mentioned then adds an `<agent-mention>` block telling
   * this agent to hand that work over with `agent_run` — the mention itself
   * stays in the user's words, which is what the agent (and the bubble) reads.
   * A picture the person drew on adds a hidden `<image-markup>` block naming
   * its original and its marks, which is why the message's attachments are
   * passed in: by the time a host composes, the composer has let go of them.
   * Any `$skill` they named adds a `<use-skill>` block the same way, telling
   * the agent to load that skill first.
   * Only composer sends run through here.
   */
  const composeMessage = React.useCallback(
    (raw: string, attachments: readonly ChatMessageAttachment[] = []): string => {
      const typed = composerMessageText(raw);
      const prompt = attachedCommandId
        ? slashCommandPrompts[attachedCommandId]
        : undefined;
      const withCommand =
        !attachedCommandId || !prompt
          ? expandSlashCommand(typed)
          : typed.length > 0
            ? `${wrapTemplateBlock(attachedCommandId, prompt)}\n\n${typed}`
            : wrapTemplateBlock(attachedCommandId, prompt);
      // A Claude Code command counts only at the start of the person's own
      // words: files attached before it don't move it, a pinned Agent OS
      // command does.
      const words = composerSegments(raw)
        .map((part) => (part.kind === "text" ? part.text : ""))
        .join("");
      const withClaudeCode = attachedCommandId
        ? withCommand
        : appendClaudeCodeCommandDirective(withCommand, words, claudeCodeCommands, t);
      const content = appendImageMarkupDirective(
        appendSkillDirective(
          appendMentionDirective(withClaudeCode, typed, mentionableAgents, t),
          typed,
          skills,
          t,
        ),
        attachments,
      );
      return appendCodingRepository(content, repository, attachments.length > 0);
    },
    [
      repository,
      attachedCommandId,
      claudeCodeCommands,
      expandSlashCommand,
      mentionableAgents,
      skills,
      slashCommandPrompts,
      t,
    ],
  );

  // Commands and file references share the editor's caret menu. A command
  // is pinned separately, so the draft continues to hold the user's words.
  // Picking a command PINS it as a chip above the editor; the canned
  // prompt itself is never pasted into the draft (it's a paragraph of text
  // the user would only have to scroll past), just previewable from the
  // chip and composed into the message at send time. `composeMessage`
  // also covers the power-user path of typing `/create-skill` and sending
  // it directly. The command *names* stay verbatim across locales (CLI-verb
  // style); only descriptions and the prompt bodies localize.
  const openSlashMenu = React.useCallback(() => {
    textareaRef.current?.insertText(" /");
  }, []);
  const insertSlashCommand = React.useCallback((id: string) => {
    setAttachedCommandId(id);
  }, []);

  const removeAttachedCommand = React.useCallback(() => {
    setAttachedCommandId(null);
  }, []);

  const slashCommands = React.useMemo<AgentOsSlashCommand[]>(
    () => [
      {
        id: SELF_INTRODUCTION_COMMAND,
        description: t(
          "Ask this agent to introduce itself and explain how it can help",
        ),
        run: () => insertSlashCommand(SELF_INTRODUCTION_COMMAND),
      },
      {
        id: "create-skill",
        description: t(
          "Turn this conversation's interactions into a reusable skill",
        ),
        run: () => insertSlashCommand("create-skill"),
      },
      ...(offersCreateAgent
        ? [
            {
              id: "create-agent",
              description: t(
                "Turn this conversation's workflow into a dedicated agent",
              ),
              run: () => insertSlashCommand("create-agent"),
            },
          ]
        : []),
      ...(goalSetup
        ? [
            {
              id: "goal",
              description: t(
                "Turn a goal into a Project with a plan, scheduled sessions, and a progress dashboard",
              ),
              run: () => insertSlashCommand("goal"),
            },
          ]
        : []),
      {
        id: "compact",
        description: t("Summarize this conversation and compact its context"),
        run: () => insertSlashCommand("compact"),
      },
      ...claudeCodeCommands.map((command) => ({
        id: command.name,
        description: command.description,
        argumentHint: command.argumentHint,
        insertText: `/${command.name} `,
        source: "claude-code" as const,
        atStartOnly: true,
      })),
    ],
    [claudeCodeCommands, goalSetup, insertSlashCommand, offersCreateAgent, t],
  );

  const composerTemplate = React.useMemo<ComposerTemplate | null>(() => {
    if (!attachedCommandId) return null;
    const body = slashCommandPrompts[attachedCommandId];
    return body ? {
      id: attachedCommandId,
      body,
      description: slashCommands.find((command) => command.id === attachedCommandId)?.description ?? body,
    } : null;
  }, [attachedCommandId, slashCommandPrompts, slashCommands]);

  const hasContent =
    draft.trim().length > 0 ||
    attachedCommandId !== null ||
    visibleAttachments.length > 0;
  const canSend =
    hasContent && !attachmentsApi.blocked && !busy && !sendDisabled && !audioInput.busy;
  const canQueue = isRunning && Boolean(onQueue) && canSend;
  // Can THIS draft go into the reply in progress instead of waiting behind
  // it? Words only: a turn's files are staged when it starts, so a draft that
  // carries any goes out as its own.
  const canSteerDraft =
    canQueue && Boolean(onSteer) && canSteer && attachmentsApi.attachments.length === 0;
  const send = () => {
    const value = textareaRef.current?.getValue() ?? draft;
    if (canSend && !isRunning && attachmentsApi.canConsume(value)) onSubmit(value);
  };
  const queueDraft = () => {
    const value = textareaRef.current?.getValue() ?? draft;
    if (canQueue && attachmentsApi.canConsume(value)) onQueue?.(value);
  };
  const steerDraft = () => {
    const value = textareaRef.current?.getValue() ?? draft;
    if (canSteerDraft && attachmentsApi.canConsume(value)) onSteer?.(value);
  };
  const stageAttachment = (attachment: ChatMessageAttachment) => {
    const item = attachmentsApi.stage(attachment, false);
    if (!item) return;
    setDraft((current) =>
      composerAttachmentIds(current).has(item.id)
        ? current
        : `${current}${current && !/\s$/.test(current) ? " " : ""}${attachmentToken(item)} `,
    );
  };
  return {
    audioInput,
    draft,
    setDraft,
    textareaRef,
    attachedCommandId,
    clearAttachedCommand: removeAttachedCommand,
    attachCommand: setAttachedCommandId,
    composeMessage,
    restoreRepository,
    mentionableAgents,
    skills,
    hasUploadingAttachment,
    visibleAttachments,
    consumeReadyAttachments: () => {
      const ready = attachmentsApi.consume(textareaRef.current?.getValue() ?? draft);
      if (ready !== null) textareaRef.current?.clearHistory();
      return ready;
    },
    removeAttachment: attachmentsApi.remove,
    stageAttachment,
    handleAttachmentDrop: attachmentsApi.handleDrop,
    attachmentsApi,
    imageMarkup,
    pastedText,
    host: {
      placeholder,
      onFocus,
      agentSlug,
      extraChips: <>
        {extraChips}
        {repoSlug && (
          <div className="min-w-0 flex-[1_1_8rem]">
            <CodingRepositoryPicker
              key={draftStorageKey ?? repoSlug}
              agentSlug={repoSlug}
              github={options.repositoryGithub === true}
              selected={repository}
              onSelect={selectRepository}
              disabled={busy || sendDisabled || !viewerId}
            />
          </div>
        )}
      </>,
      trailingChips,
      historyNoticeOwnerId: historyNoticeOwnerId(currentAgent, options.historyChat),
      busy,
      isRunning,
      onStop,
      stopDisabled,
      canSend,
      canQueue,
      send,
      queueDraft,
      /** The draft can go into the reply in progress, and the gesture that sends it there. */
      canSteerDraft,
      steerDraft,
      composerTemplate,
      removeAttachedCommand,
      slashCommands,
      openSlashMenu,
      openMentionMenu,
      openSkillMenu,
      scheduleTask: canScheduleTasks && agentSlug ? scheduleTask : null,
      canRecordMeeting,
      meetingWelcome: options.meetingWelcome ?? false,
      meetingDialogOpen,
      setMeetingDialogOpen,
      sendShortcut,
      setSendShortcut,
      sendShortcutLabel,
      modifierShortcutLabel,
    },
  };
}
export type AgentOsComposerApi = ReturnType<typeof useAgentOsComposer>;
const ComposerContext = React.createContext<AgentOsComposerApi | null>(null);

/** Shared owned input: CopilotKit only supplies the transcript/overlay placement. */
export function AgentOsComposerInput() {
  const composer = React.useContext(ComposerContext);
  const t = useT();
  const markupHintId = React.useId();
  // Outside the app shell (an embed) there is no recorder, so no menu row.
  const meetingRecorder = useMeetingRecorder();
  if (!composer) return null;
  const { attachmentsApi: files, host } = composer;
  const showMeetingWelcome = Boolean(meetingRecorder && host.canRecordMeeting && host.meetingWelcome);
  // A finished meeting recording lands like any upload, with a first line
  // asking for minutes when the draft is empty (notes typed while recording stay).
  // The browser's copy goes once the upload ends, and comes back as an offer if
  // this composer lets the files go first.
  const attachRecording = (recorded: File[], upload: RecordingUpload) => {
    files.addFiles(recorded, { textIfEmpty: t("Please make minutes from this meeting."), ...upload });
  };
  const sendNextLabel = t("Send next ({shortcut})", { shortcut: host.sendShortcutLabel });
  const showMarkupHint =
    composer.imageMarkup.hasMarkedImage &&
    !composerSegments(composer.draft).some((part) => part.kind === "text" && part.text.trim());
  const selectedIds = new Set(
    files.attachments.flatMap((item) =>
      item.attachment ? [item.attachment.driveObjectId] : [],
    ),
  );
  const stagePreview = (preview: AttachmentPreview) => {
    if (!preview.driveObjectId) return;
    files.stage({
      driveObjectId: preview.driveObjectId,
      filename: preview.filename,
      mimeType: preview.mimeType,
      downloadUrl: preview.downloadUrl,
    });
  };
  const recordingControls = (
    <ComposerMeetingRecorder
      agentSlug={host.agentSlug}
      dialogOpen={host.meetingDialogOpen}
      onDialogOpenChange={host.setMeetingDialogOpen}
      onRecorded={attachRecording}
      welcome={showMeetingWelcome}
      onUpload={() => files.fileInputRef.current?.click()}
    />
  );
  return (
    <div className="agent-os-chat-composer-wrap pointer-events-auto">
      <Toaster
        toasterId={composer.pastedText.toasterId}
        position="bottom-center"
      />
      <ComposerAttachmentContext.Provider
        value={{
          items: files.items,
          preview: files.preview,
          retry: files.retry,
          remove: files.remove,
          insertAsText: composer.pastedText.insertAsText,
        }}
      >
        {showMeetingWelcome ? <div className="mb-6 px-4">{recordingControls}</div> : null}
        <ComposerCard
          className={cn(
            "agent-os-chat-composer",
            files.dragOver && "ring-2 ring-ring",
          )}
          compact
          status={host.extraChips}
          tools={
            <>
              <AgentOsAddMenuButton
                className="size-11 rounded-lg @min-[480px]/composer:size-7"
                onAddFile={() => files.fileInputRef.current?.click()}
                currentAgentSlug={host.agentSlug}
                selectedDriveIds={selectedIds}
                onSelectAttachment={(attachment) => files.stage(attachment)}
                onRecordMeeting={
                  meetingRecorder && host.canRecordMeeting && !showMeetingWelcome
                    ? () => host.setMeetingDialogOpen(true)
                    : undefined
                }
                menuFooter={
                  <SendShortcutSetting
                    shortcut={host.sendShortcut}
                    onChange={host.setSendShortcut}
                    modifierLabel={host.modifierShortcutLabel}
                  />
                }
              />
              {meetingRecorder && host.canRecordMeeting && !showMeetingWelcome ? (
                <button type="button" onClick={() => host.setMeetingDialogOpen(true)} title={t("Record a meeting")} aria-label={t("Record a meeting")} className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring @min-[480px]/composer:h-7">
                  <CircleDot className="size-4 text-destructive" aria-hidden="true" />
                  {t("Record meeting")}
                </button>
              ) : null}
              <ComposerMoreMenu
                onCommand={host.openSlashMenu}
                onMention={composer.mentionableAgents.length ? host.openMentionMenu : undefined}
                onSkill={composer.skills.length ? host.openSkillMenu : undefined}
                onSchedule={host.scheduleTask ?? undefined}
                disabled={host.busy}
              />
              <AgentOsSlashCommandButton className="hidden @min-[480px]/composer:inline-flex" onOpen={host.openSlashMenu} />
              {composer.mentionableAgents.length ? (
                <AgentOsAgentMentionButton className="hidden @min-[480px]/composer:inline-flex" onOpen={host.openMentionMenu} />
              ) : null}
              {composer.skills.length ? (
                <AgentOsSkillMentionButton className="hidden @min-[480px]/composer:inline-flex" onOpen={host.openSkillMenu} />
              ) : null}
              {host.scheduleTask ? (
                <button
                  type="button"
                  aria-label={t("Schedule a task")}
                  title={t("Schedule a task")}
                  disabled={host.busy}
                  onClick={host.scheduleTask}
                  className="hidden size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-muted @min-[480px]/composer:inline-flex"
                >
                  <CalendarClock className="size-4" />
                </button>
              ) : null}
            </>
          }
          actions={
            <>
              {host.trailingChips}
              <AudioInputControls input={composer.audioInput} disabled={host.busy} />
              {host.isRunning ? (
                <>
                  {!composer.audioInput.busy && (host.canQueue ||
                  composer.draft.trim() ||
                  files.attachments.length) ? (
                    <ComposerSendButton
                      data-testid="agent-os-composer-send-next"
                      aria-label={sendNextLabel}
                      title={
                        host.canSteerDraft
                          ? `${sendNextLabel}\n${t("{shortcut}: steer the reply instead", {
                              shortcut: steerShortcutLabel(host.sendShortcut, host.modifierShortcutLabel),
                            })}`
                          : sendNextLabel
                      }
                      disabled={!host.canQueue}
                      onClick={(event) => {
                        // The mouse's version of the steer keys: hold ⌘ / Ctrl.
                        if ((event.metaKey || event.ctrlKey) && host.canSteerDraft) host.steerDraft();
                        else host.queueDraft();
                      }}
                    >
                      <ListEnd className="size-4" />
                    </ComposerSendButton>
                  ) : null}
                  <ComposerSendButton
                    quiet
                    data-testid="agent-os-composer-stop"
                    aria-label={t("Stop")}
                    title={
                      host.stopDisabled
                        ? t(
                            "Only the thread owner or whoever started this reply can stop it",
                          )
                        : t("Stop")
                    }
                    disabled={host.stopDisabled}
                    onClick={host.onStop}
                  >
                    {/* Red only on the square: the sign for stop, on a button that stays quiet. */}
                    <Square className="size-3 fill-current text-destructive" />
                  </ComposerSendButton>
                </>
              ) : !composer.audioInput.busy ? (
                <ComposerSendButton
                  className="agent-os-copilot-send-button"
                  data-testid="copilot-send-button"
                  aria-label={t("Send message ({shortcut})", {
                    shortcut: host.sendShortcutLabel,
                  })}
                  title={t("Send message ({shortcut})", {
                    shortcut: host.sendShortcutLabel,
                  })}
                  disabled={!host.canSend}
                  onClick={host.send}
                >
                  {host.busy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <ArrowUp className="size-4" />
                  )}
                </ComposerSendButton>
              ) : null}
            </>
          }
        >
          {!showMeetingWelcome ? recordingControls : null}
          <ComposerImageTray
            images={files.attachments.filter(isComposerImage)}
          />
          {showMarkupHint ? (
            <p id={markupHintId} role="status" className="px-3 pt-2 text-xs text-muted-foreground">
              {t("What should change in the marked area?")}
            </p>
          ) : null}
          {host.composerTemplate ? (
            <ComposerTemplateChip
              template={host.composerTemplate}
              onRemove={host.removeAttachedCommand}
            />
          ) : null}
          <AgentOsComposerEditor
            ref={composer.textareaRef}
            value={composer.draft}
            onChange={composer.setDraft}
            descriptionId={showMarkupHint ? markupHintId : undefined}
            placeholder={
              host.composerTemplate
                ? t("Add anything else — optional")
                : showMeetingWelcome
                  ? t("Add meeting background, participants or terminology (optional)")
                  : host.placeholder
            }
            agents={composer.mentionableAgents}
            skills={composer.skills}
            commands={host.slashCommands}
            onFiles={files.addFiles}
            onPasteText={composer.pastedText.onPasteText}
            onStage={stagePreview}
            onFocus={host.onFocus}
            onEmptyBackspace={
              host.composerTemplate ? host.removeAttachedCommand : undefined
            }
            onSend={host.send}
            onQueue={host.queueDraft}
            onSteer={host.steerDraft}
            onEnter={(event) => {
              const action = composerEnterAction(event, host.sendShortcut, {
                menuOpen: false,
                isRunning: host.isRunning,
                canQueue: host.canQueue,
                queueBlocked: files.blocked,
                canSteer: host.canSteerDraft,
              });
              return action === "menu" ? "native" : action;
            }}
          />
          {files.error ? (
            <p role="alert" className="px-3 pb-2 text-xs text-destructive">
              {files.error}
            </p>
          ) : null}
          <AudioInputStatus input={composer.audioInput} />
          {files.attachments.some((item) => item.status === "failed") ? (
            <p role="status" className="px-3 pb-2 text-xs text-destructive">
              {t("Retry or remove failed uploads before sending.")}
            </p>
          ) : null}
          {host.historyNoticeOwnerId ? (
            <HistorySharingNotice ownerUserId={host.historyNoticeOwnerId} />
          ) : null}
        </ComposerCard>
      </ComposerAttachmentContext.Provider>
    </div>
  );
}

export function AgentOsComposerHost({
  composer,
  className,
  style,
  standalone = false,
  markupDisabled = false,
  onClickCapture,
  children,
}: {
  composer: AgentOsComposerApi;
  className?: string;
  style?: React.CSSProperties;
  standalone?: boolean;
  /** A conversation nobody can send into here: pictures get no "Mark up". */
  markupDisabled?: boolean;
  onClickCapture?: (event: React.MouseEvent<HTMLDivElement>) => void;
  children?: React.ReactNode;
}) {
  const files = composer.attachmentsApi;
  return (
    <ComposerContext.Provider value={composer}>
      <ImageMarkupContext.Provider value={markupDisabled ? null : composer.imageMarkup.api}>
      <input
        ref={files.fileInputRef}
        type="file"
        multiple
        accept={CHAT_ATTACHMENT_ACCEPT}
        hidden
        onChange={(event) => {
          files.addFiles(Array.from(event.currentTarget.files ?? []));
          event.currentTarget.value = "";
        }}
      />
      <div
        className={cn("agent-os-composer-scope", className)}
        style={style}
        onClickCapture={onClickCapture}
        onDragOver={standalone ? files.handleDragOver : undefined}
        onDragLeave={standalone ? files.handleDragLeave : undefined}
        onDrop={standalone ? files.handleDrop : undefined}
      >
        {children}
        {standalone ? <AgentOsComposerInput /> : null}
      </div>
      {composer.imageMarkup.dialog}
      </ImageMarkupContext.Provider>
    </ComposerContext.Provider>
  );
}
