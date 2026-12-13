"use client";

import {
  Bold,
  Code,
  Italic,
  Link,
  List,
  Loader2,
  Megaphone,
  Search,
  Smile,
  SquarePen,
} from "lucide-react";
import * as React from "react";
import toast from "react-hot-toast";
import { useAudioInput } from "@/components/chat/use-audio-input";
import { AudioInputControls, AudioInputStatus } from "@/components/chat/audio-input-controls";

import {
  AgentOsComposerEditor,
  type ComposerEditorHandle,
  type ComposerMentionQuery,
} from "@/components/chat/agent-os-composer-editor";
import {
  ComposerAttachmentContext,
  ComposerImageTray,
} from "@/components/chat/composer-attachment-chips";
import {
  useComposerAttachments,
  isComposerImage,
} from "@/components/chat/use-composer-attachments";
import {
  AttachmentPreviewDialog,
  type AttachmentPreview,
} from "@/components/chat/attachment-preview-dialog";
import type { AttachmentUploadOptions } from "@/components/chat/attachment-upload";
import {
  composerMessageText,
  removeAttachmentTokens,
  attachmentToken,
  type ComposerFileReference,
} from "@/lib/chat/composer-document";
import { composerReadyAttachments } from "@/lib/chat/composer-ready-attachments";
import {
  durableComposerAttachments,
  restoreDiscussionAttachments,
  discussionComposerMessage,
} from "@/lib/discussion/composer-attachments";
import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { AgentOsAddMenuButton } from "@/components/chat/chat-composer-ui";
import {
  ComposerCard,
  ComposerSendButton,
} from "@/components/chat/composer-card";
import {
  ComposerPromptCard,
  type ComposerPromptPreview,
} from "@/components/chat/composer-prompt-preview";
import type {
  ChatMessageAttachment,
  MentionDirectory,
} from "@/components/shell/types";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  CHAT_ATTACHMENT_ACCEPT,
  MAX_CHAT_ATTACHMENTS,
} from "@/lib/chat/attachment-limits";
import {
  MAX_DISCUSSION_MESSAGE_CHARS,
  pasteFitsInline,
} from "@/lib/discussion/message-limits";
import { mentionablePeople } from "@/lib/discussion/mentionable-people";
import {
  formatSelectionQuote,
  type SelectionQuote,
  type SelectionQuoteSeed,
} from "@/lib/discussion/selection-quotes";
import {
  draftRecipients,
  hasRecipientPreference,
  readRecipientPreferences,
  recipientKey,
  resolveDiscussionRecipients,
  syncRecipientsWithDraft,
  uniqueRecipients,
  writeRecipientPreferences,
  type RecipientPreference,
} from "@/lib/discussion/recipient-preference";
import { useLocale } from "@/lib/i18n";
import {
  mentionsToPlainText,
  type ParsedMention,
  type MentionKind,
} from "@/lib/projects/mentions";
import { cn } from "@/lib/utils";
import {
  browserDraftStorage,
  readDraft,
  writeDraft,
  retainFailedDraft,
  type FailedDraft,
} from "@/lib/discussion/drafts";
import { EmojiPicker } from "./emoji-picker";

import { addressDiscussionMessage } from "./panel-message";
import { DiscussionRecipientMenu } from "./recipient-menu";
import { DiscussionAgentPicker, type DiscussionAgentPickerOptions } from "./agent-picker";
import { SelectionQuoteCard } from "./selection-quote";

/**
 * Message composer with `@`-mention autocomplete.
 *
 * Picking a suggestion inserts an atomic **chip** that looks the way the mention
 * will look once posted, and only becomes a token (`<@a:slug|Name>`) on send —
 * the shared editor owns that conversion, `@/lib/projects/mentions`
 * owns the format. Mentioning an agent is what makes it answer, so agents lead
 * the suggestion list when the query is empty.
 *
 * Enter sends, Shift+Enter breaks the line (Slack's contract, which is what
 * people typing into a channel expect) — except while an IME is composing,
 * where Enter belongs to the candidate window.
 */

type Suggestion = {
  key: string;
  kind: MentionKind;
  ref: string;
  label: string;
  hint: string | null;
  avatarUrl: string | null;
  agentSlug: string | null;
};

/**
 * Defensive per-group bound only — the list scrolls, so each group ships
 * whole. (A flat top-8 cut across agents-then-people used to let a big agent
 * roster crowd every human out of the dropdown.)
 */
const MAX_SUGGESTIONS_PER_GROUP = 50;

/** The dropdown section a suggestion renders under; `@everyone` needs none. */
function suggestionGroup(
  kind: MentionKind,
  t: (key: string) => string,
): string | null {
  if (kind === "agent") return t("Agents");
  if (kind === "user") return t("Members");
  return null;
}

/** What the composer needs back from a finished upload to mint its token. */
export type ComposerUploadResult = ChatMessageAttachment;

export function DiscussionComposer({
  directory,
  placeholder,
  disabled,
  sending,
  autoFocus,
  seedMention,
  seedKey,
  promptPreview,
  seedSelection,
  onSelectionConsumed,
  recipientStorageKey,
  defaultRecipient,
  onSend,
  onCancel,
  uploadAttachment,
  attachmentContext = "chat",
  preferInlineAgent = true,
  draftStorageKey,
  retryFailedSend = false,
  agentPicker = false,
  headerAction,
  audience,
  suggestions: starters,
}: {
  /**
   * Prominent, adaptive recipient control for a Project's chat, its docks, a
   * group and a task: several recipients at once, kept in step with the
   * draft's `@` mentions. Options say where it sits and what it calls a
   * message for nobody in particular. Without it one recipient is picked from
   * a menu in the toolbar; since 2026-12-10 no page in the app does that.
   */
  agentPicker?: boolean | DiscussionAgentPickerOptions;
  headerAction?: React.ReactNode;
  audience?: string;
  suggestions?: readonly string[] | ((insert: (text: string) => void, disabled: boolean) => React.ReactNode);
  /** Where selected source files are copied in Drive; independent of layout. */
  attachmentContext?: "chat" | "feed";
  /** Whether an inline agent mention replaces a remembered agent recipient. */
  preferInlineAgent?: boolean;
  draftStorageKey?: string | null;
  /** Keep the failed request for retry when the host supports idempotent sends. */
  retryFailedSend?: boolean;
  directory: MentionDirectory;
  placeholder: string;
  disabled?: boolean;
  sending?: boolean;
  autoFocus?: boolean;
  /**
   * A mention the *surface* wants in the draft — the discussion's agent
   * bubbles seed one so clicking an agent opens the channel already addressed
   * to it. Applied once per `seedKey` (which changes on every click, so the
   * same agent can be picked twice). Selects the recipient when the menu is
   * available, otherwise appends a mention. Neither replaces the typed draft.
   */
  seedMention?: { kind: MentionKind; ref: string; label: string } | null;
  seedKey?: string | null;
  /**
   * A starter request the surface pins above the editor (the create-with-
   * Project-Manager buttons). It is part of the message, not of the typed
   * text: the editor stays free for the sender's own details, the pin can be
   * removed, and a send consumes it. Re-pinned with each `seedKey`.
   */
  promptPreview?: ComposerPromptPreview | null;
  /**
   * Remember the chosen recipient for this user here: a project's docks share
   * one key, a group has its own. Without a key, the choice lasts for this
   * mounted conversation only.
   */
  recipientStorageKey?: string | null;
  /**
   * Pre-selected until this person chooses for themselves here — the personal
   * welcome group starts on its member's Agent Manager. Clearing it is a
   * choice too, and it sticks.
   */
  defaultRecipient?: RecipientPreference | null;
  onSend: (body: string, clientId?: string) => Promise<unknown>;
  /** Rendered as a Cancel button when present (thread reply boxes). */
  onCancel?: () => void;
  /**
   * Enables the attachment popover (device upload / Drive / project / agent
   * workspace — the same `AttachmentSourcePopover` the chat composer hosts).
   * This callback is the DEVICE lane's transport (which endpoint, which Drive
   * folder); popover picks arrive as Drive objects and skip it. Either way
   * the composer serializes each attachment into a `<file:…>` body token on
   * send, so attachments ride the message body and no send/edit plumbing
   * changes shape.
   */
  uploadAttachment?: (
    file: File,
    options?: AttachmentUploadOptions,
  ) => Promise<ComposerUploadResult>;
} & SelectionQuoteSeed): React.ReactElement {
  const { t, locale } = useLocale();
  const editorRef = React.useRef<ComposerEditorHandle>(null);
  const [editorReady, setEditorReady] = React.useState(false);
  const [body, setBody] = React.useState("");
  const audioInput = useAudioInput({
    scope: draftStorageKey ?? recipientStorageKey ?? String(seedKey ?? "discussion"),
    disabled: disabled || sending,
    onText: (text) => {
      const editor = editorRef.current;
      if (editor) {
        const value = editor.getValue();
        editor.focusEnd();
        editor.insertText(`${value && !/\s$/.test(value) ? " " : ""}${text}`);
      } else setBody((current) => `${current}${current && !/\s$/.test(current) ? " " : ""}${text}`);
    },
  });
  const [selectionQuotes, setSelectionQuotes] = React.useState<
    SelectionQuote[]
  >([]);
  const consumedSelection = React.useRef<string | null>(null);
  const preferenceKey = recipientStorageKey ?? null;
  const [recipientState, setRecipientState] = React.useState<{
    key: string | null;
    choices: RecipientPreference[];
  }>({ key: null, choices: [] });
  const defaultKind = defaultRecipient?.kind ?? null;
  const defaultRef = defaultRecipient?.ref ?? null;
  React.useEffect(() => {
    const restore = () => {
      let choices: RecipientPreference[] = [];
      let chosen = false;
      try {
        if (preferenceKey) {
          choices = readRecipientPreferences(window.localStorage, preferenceKey);
          chosen = hasRecipientPreference(window.localStorage, preferenceKey);
        }
      } catch { /* Storage may be blocked by the browser. */ }
      if (!chosen && defaultKind && defaultRef) choices = [{ kind: defaultKind, ref: defaultRef }];
      setRecipientState({ key: preferenceKey, choices });
    };
    restore();
    // The channel and a thread can both stay mounted. Keep their next
    // recipient in sync without touching either editor's draft.
    const onLocalChange = (event: Event) => {
      if ((event as CustomEvent<{ key: string }>).detail?.key === preferenceKey) restore();
    };
    const onStorage = (event: StorageEvent) => {
      if (preferenceKey && event.key === preferenceKey) restore();
    };
    window.addEventListener("agent-os:discussion-recipient-changed", onLocalChange);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("agent-os:discussion-recipient-changed", onLocalChange);
      window.removeEventListener("storage", onStorage);
    };
  }, [preferenceKey, defaultKind, defaultRef]);
  // A changed scope clears the visible choice immediately, before the effect
  // reads its preference. Restore only recipients in the current directory.
  const restoredRecipients = recipientState.key === preferenceKey;
  const chosenRecipients = restoredRecipients ? recipientState.choices : [];
  // A Project chat, a group or a task picks several recipients, and the agents
  // and people its draft `@`-mentions are among them: the message reaches them
  // either way, so the picker shows them.
  const pickerOptions: DiscussionAgentPickerOptions | null =
    agentPicker ? (agentPicker === true ? {} : agentPicker) : null;
  const syncsDraft = pickerOptions !== null;
  const draftMentions = React.useMemo(
    () => (syncsDraft ? draftRecipients(body) : []),
    [syncsDraft, body],
  );
  const recipients = resolveDiscussionRecipients(
    syncsDraft
      ? uniqueRecipients([...chosenRecipients, ...draftMentions])
      : chosenRecipients.slice(0, 1),
    directory,
  );
  const recipient = recipients[0] ?? null;
  // Who the placeholder names: a private chat's agent, then the picked.
  const addressees = pickerOptions
    ? [...(pickerOptions.withAgent ? [pickerOptions.withAgent.name] : []), ...recipients.map((entry) => entry.label ?? entry.ref)]
    : [];
  const setRecipients = React.useCallback(
    (next: readonly { kind: string; ref: string }[]) => {
      const choices = uniqueRecipients(next);
      setRecipientState({ key: preferenceKey, choices });
      try {
        if (preferenceKey) {
          writeRecipientPreferences(window.localStorage, preferenceKey, choices);
          window.dispatchEvent(new CustomEvent("agent-os:discussion-recipient-changed", { detail: { key: preferenceKey } }));
        }
      } catch {
        /* Storage may be blocked by the browser. */
      }
    },
    [preferenceKey],
  );
  const setRecipient = React.useCallback(
    (next: ParsedMention | null) => setRecipients(next ? [next] : []),
    [setRecipients],
  );
  // The draft's mentions as last seen in this scope. Typing `@` selects that
  // agent or person, and deleting the chip clears them; text a send clears
  // or a restored draft brings back moves this baseline instead.
  const draftScope = JSON.stringify([preferenceKey, draftStorageKey ?? null]);
  const mentionBaseline = React.useRef<{ scope: string; mentions: RecipientPreference[] } | null>(null);
  React.useEffect(() => {
    if (!syncsDraft || !restoredRecipients) return;
    const prior = mentionBaseline.current;
    mentionBaseline.current = { scope: draftScope, mentions: draftMentions };
    if (prior?.scope !== draftScope) return;
    const next = syncRecipientsWithDraft(recipientState.choices, prior.mentions, draftMentions);
    if (next.map(recipientKey).join("\n") !== recipientState.choices.map(recipientKey).join("\n"))
      setRecipients(next);
  }, [syncsDraft, restoredRecipients, draftScope, draftMentions, recipientState.choices, setRecipients]);
  // Clearing someone in the picker also takes their `@` out of the draft,
  // where it would otherwise still address them.
  const chooseRecipients = React.useCallback(
    (next: readonly ParsedMention[]) => {
      const kept = new Set(next.map(recipientKey));
      for (const mention of draftMentions)
        if (!kept.has(recipientKey(mention))) editorRef.current?.removeMention(mention);
      setRecipients(next);
    },
    [draftMentions, setRecipients],
  );
  React.useEffect(() => {
    if (!seedSelection || consumedSelection.current === seedSelection.id)
      return;
    consumedSelection.current = seedSelection.id;
    const { recipient: selectedAgent, ...quote } = seedSelection;
    setSelectionQuotes((current) => [...current, quote]);
    if (selectedAgent)
      setRecipient({
        kind: "agent",
        ref: selectedAgent.slug,
        label: selectedAgent.name,
      });
    onSelectionConsumed?.(seedSelection.id);
    editorRef.current?.focus();
  }, [seedSelection, onSelectionConsumed, setRecipient]);
  const [query, setQuery] = React.useState<string | null>(null);
  const [highlight, setHighlight] = React.useState(0);
  // Escape hides the list until the next keystroke; a ref so the handlers below
  // never read a stale value.
  const dismissedRef = React.useRef(false);

  // The popover's search box. Typing after `@` filters inline, but with the
  // whole roster in the list a mouse-first reader wants an explicit box too.
  // Focusing it moves the selection out of the editor, so the last located
  // `@query` position is kept here — the editor DOM can't change while the
  // box has focus, so the stored document positions stay valid and a pick
  // still knows what to replace.
  const [search, setSearch] = React.useState("");
  const lastFoundRef = React.useRef<ComposerMentionQuery | null>(null);
  React.useEffect(() => {
    if (query === null) setSearch("");
  }, [query]);

  // With the search box in it, the popover can hold focus itself — so a click
  // anywhere else has to dismiss it (before, only caret movement in the
  // editor or Escape could).
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    if (query === null) return;
    const onDocumentMouseDown = (event: MouseEvent) => {
      const container = containerRef.current;
      if (!container || container.contains(event.target as Node)) return;
      dismissedRef.current = true;
      setQuery(null);
    };
    document.addEventListener("mousedown", onDocumentMouseDown);
    return () => document.removeEventListener("mousedown", onDocumentMouseDown);
  }, [query]);

  const [attachmentPreview, setAttachmentPreview] =
    React.useState<AttachmentPreview | null>(null);
  const insertFiles = React.useCallback((items: ComposerFileReference[]) => {
    if (editorRef.current) editorRef.current.insertAttachments(items);
    else
      setBody(
        (current) => `${current} ${items.map(attachmentToken).join(" ")} `,
      );
  }, []);
  const removeReference = React.useCallback((id: string) => {
    if (editorRef.current) editorRef.current.removeAttachment(id);
    else setBody((current) => removeAttachmentTokens(current, id));
  }, []);
  const attachmentsApi = useComposerAttachments({
    draft: body,
    onInsert: insertFiles,
    onRemoveReference: removeReference,
    onPreview: setAttachmentPreview,
    uploadOverride: uploadAttachment,
  });
  const {
    attachments,
    restore: restoreAttachments,
    addFiles: addAttachmentFiles,
  } = attachmentsApi;
  const fileInputRef = attachmentsApi.fileInputRef;
  const [failedSend, setFailedSend] = React.useState<FailedDraft | null>(null);
  const pendingSend = React.useRef<FailedDraft | null>(null);
  const [retrying, setRetrying] = React.useState(false);
  const [emojiAnchor, setEmojiAnchor] =
    React.useState<HTMLButtonElement | null>(null);
  const [emojiOpen, setEmojiOpen] = React.useState(false);
  const [formatOpen, setFormatOpen] = React.useState(false);
  const hydratedKey = React.useRef<string | null | undefined>(undefined);
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  React.useLayoutEffect(() => {
    if (hydratedKey.current === draftStorageKey) return;
    hydratedKey.current = draftStorageKey;
    if (!draftStorageKey) return;
    const draft = readDraft(browserDraftStorage(), draftStorageKey);
    const restored = restoreDiscussionAttachments(
      draft.text,
      draft.attachments,
    );
    setBody(restored.text);
    restoreAttachments(restored.items, true);
    setFailedSend(draft.failed ?? null);
  }, [draftStorageKey, restoreAttachments]);
  React.useEffect(() => {
    if (!draftStorageKey || hydratedKey.current !== draftStorageKey) return;
    writeDraft(browserDraftStorage(), draftStorageKey, {
      text: body,
      attachments: durableComposerAttachments(attachments),
      failed: failedSend ?? pendingSend.current,
    });
  }, [body, attachments, failedSend, draftStorageKey]);

  const addFiles = React.useCallback(
    (files: FileList | File[] | null) => {
      if (!uploadAttachment || disabled || sending) return;
      setFileDragOver(false);
      return addAttachmentFiles(Array.from(files ?? []));
    },
    [uploadAttachment, disabled, sending, addAttachmentFiles],
  );

  // Files dropped onto the surface the composer sits in attach like the
  // device picker's. The surface is the nearest `data-attachment-drop-zone`
  // ancestor — the whole dock, the way a chat thread takes a drop anywhere on
  // it — else the composer box itself. Native listeners, because the zone is a
  // host element this component doesn't render.
  const [fileDragOver, setFileDragOver] = React.useState(false);
  const acceptsDrops = !!uploadAttachment && !disabled && !sending;
  React.useEffect(() => {
    const container = containerRef.current;
    if (!container || !acceptsDrops) return;
    const zone =
      container.closest<HTMLElement>("[data-attachment-drop-zone]") ??
      container;
    const carriesFiles = (event: DragEvent) =>
      event.dataTransfer?.types.includes("Files") ?? false;
    const onDragOver = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      // Without this the browser opens the file instead of dropping it here.
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      setFileDragOver(true);
    };
    const onDragLeave = (event: DragEvent) => {
      if (
        event.relatedTarget instanceof Node &&
        zone.contains(event.relatedTarget)
      )
        return;
      setFileDragOver(false);
    };
    const onDrop = (event: DragEvent) => {
      // A second composer in the same zone must not attach the files twice.
      if (!carriesFiles(event) || event.defaultPrevented) return;
      event.preventDefault();
      setFileDragOver(false);
      addFiles(event.dataTransfer?.files ?? null);
      editorRef.current?.focus();
    };
    zone.addEventListener("dragover", onDragOver);
    zone.addEventListener("dragleave", onDragLeave);
    zone.addEventListener("drop", onDrop);
    return () => {
      zone.removeEventListener("dragover", onDragOver);
      zone.removeEventListener("dragleave", onDragLeave);
      zone.removeEventListener("drop", onDrop);
      setFileDragOver(false);
    };
  }, [acceptsDrops, addFiles]);

  const addReadyAttachment = attachmentsApi.stage;
  const uploading = attachmentsApi.blocked;
  const readyAttachments = attachments.filter(
    (item) => item.status === "ready",
  );
  const selectedDriveIds = new Set(
    readyAttachments.flatMap((item) =>
      item.attachment ? [item.attachment.driveObjectId] : [],
    ),
  );

  React.useEffect(() => {
    if (autoFocus && editorReady) editorRef.current?.focus();
  }, [autoFocus, editorReady]);

  const appliedSeedRef = React.useRef<string | null>(null);
  const seedScope = seedKey
    ? JSON.stringify([seedKey, preferenceKey])
    : null;
  React.useEffect(() => {
    const root = editorRef.current;
    if (
      !editorReady ||
      !root ||
      !seedMention ||
      !seedScope ||
      appliedSeedRef.current === seedScope
    )
      return;
    appliedSeedRef.current = seedScope;
    setRecipient(seedMention);
    root.focus();
  }, [seedMention, seedScope, setRecipient, editorReady]);

  // The pin is derived, not copied: untouched under a scope it is the surface's
  // prompt; removing or sending it records `text: null` for that scope only,
  // so the next open (a new `seedKey`) pins it again.
  const promptScope = promptPreview
    ? JSON.stringify([seedKey ?? null, promptPreview.prompt])
    : null;
  const [promptState, setPromptState] = React.useState<{
    scope: string | null;
    text: string | null;
    expanded: boolean;
  }>({ scope: null, text: null, expanded: false });
  const attachedPrompt =
    !promptPreview || promptScope === null
      ? null
      : promptState.scope === promptScope
        ? promptState.text
        : promptPreview.prompt;
  const promptExpanded =
    promptState.scope === promptScope && promptState.expanded;

  const suggestions = React.useMemo<Suggestion[]>(() => {
    if (query === null) return [];
    // The search box, when used, takes over from whatever trails the `@` —
    // the inline query is part of the text a pick replaces, not a competing
    // filter.
    const needle = (search.trim() || query).toLowerCase();
    const agents: Suggestion[] = directory.agents.map((agent) => ({
      key: `agent:${agent.slug}`,
      kind: "agent",
      ref: agent.slug,
      label: agent.name || agent.slug,
      hint: agent.slug,
      avatarUrl: null,
      agentSlug: agent.slug,
    }));
    const people: Suggestion[] = mentionablePeople(directory).map((person) => ({
      key: `user:${person.userId}`,
      kind: "user",
      ref: person.userId,
      label: person.name ?? person.email ?? person.userId.slice(0, 8),
      hint: person.name ? person.email : null,
      avatarUrl: person.avatarUrl,
      agentSlug: null,
    }));
    // `@everyone` is offered only when the surface says the caller can
    // broadcast (the feed's mentionables route sets this for workspace
    // owners/admins) — for anyone else the token is inert, so suggesting it
    // would be offering a mention that does nothing.
    const broadcast: Suggestion[] = directory.canBroadcast
      ? [
          {
            key: "everyone",
            kind: "everyone",
            ref: "everyone",
            label: "everyone",
            hint: t("Notify everyone in the agent computer"),
            avatarUrl: null,
            agentSlug: null,
          },
        ]
      : [];
    const matches = (item: Suggestion) =>
      needle
        ? `${item.label} ${item.hint ?? ""}`.toLowerCase().includes(needle)
        : true;
    // Agents first: `@agent` is the action-bearing mention on this surface.
    return [
      ...agents.filter(matches).slice(0, MAX_SUGGESTIONS_PER_GROUP),
      ...people.filter(matches).slice(0, MAX_SUGGESTIONS_PER_GROUP),
      ...broadcast.filter(matches),
    ];
  }, [query, search, directory, t]);

  React.useEffect(() => setHighlight(0), [query]);

  // Arrow-key navigation must keep the highlighted row visible — the list now
  // scrolls (it carries the whole roster, not a top-N cut).
  const listRef = React.useRef<HTMLUListElement | null>(null);
  React.useEffect(() => {
    listRef.current
      ?.querySelector(`[data-suggestion-index="${highlight}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [highlight]);

  const onInput = React.useCallback((text: string) => {
    dismissedRef.current = false;
    setBody(text);
  }, []);
  const onMentionQueryChange = React.useCallback(
    (found: ComposerMentionQuery | null) => {
      if (dismissedRef.current) return;
      if (found) lastFoundRef.current = found;
      setQuery(found?.query ?? null);
    },
    [],
  );
  const applySuggestion = React.useCallback((suggestion: Suggestion) => {
    const root = editorRef.current;
    const found = root?.mentionQuery() ?? lastFoundRef.current;
    if (!root || !found) return;
    root.insertMention(
      { kind: suggestion.kind, ref: suggestion.ref, label: suggestion.label },
      found,
    );
    dismissedRef.current = false;
    setQuery(null);
  }, []);

  /**
   * The body a send posts for the typed `text`: cited selections, then the
   * pinned request, then the sender's own words, with attachments riding as
   * tokens, addressed to the selected recipient. Send and the length limit
   * both read it, so the limit counts exactly what the server will.
   */
  const buildOutgoing = React.useCallback(
    (text: string) => {
      const withFiles = discussionComposerMessage(text, attachments);
      // The pinned request leads, the sender's own words follow it.
      const request = attachedPrompt
        ? withFiles
          ? `${attachedPrompt}\n\n${withFiles}`
          : attachedPrompt
        : withFiles;
      const message = [
        selectionQuotes.map(formatSelectionQuote).join("\n\n"),
        request,
      ]
        .filter(Boolean)
        .join("\n\n");
      const outgoing = message.trim();
      return addressDiscussionMessage(outgoing, recipients, {
        preferInlineAgent,
      });
    },
    [
      attachments,
      attachedPrompt,
      selectionQuotes,
      preferInlineAgent,
      recipients,
    ],
  );
  const outgoingLength = buildOutgoing(body.trim()).length;
  const overLimit = outgoingLength > MAX_DISCUSSION_MESSAGE_CHARS;
  // Shown from 90% of the limit, so the count appears before it matters.
  const showLength = outgoingLength > MAX_DISCUSSION_MESSAGE_CHARS * 0.9;

  const submit = React.useCallback(async () => {
    const root = editorRef.current;
    if (
      !root ||
      disabled ||
      sending ||
      uploading ||
      audioInput.busy ||
      (retryFailedSend &&
        (failedSend || attachments.some((a) => a.status === "failed")))
    )
      return;
    const text = root.getValue().trim();
    // The serialized message must include every file in the live editor,
    // even if a stale handler still has an earlier attachment list.
    if (composerReadyAttachments(text, attachments) === null) return;
    if (
      !text &&
      readyAttachments.length === 0 &&
      !attachedPrompt &&
      selectionQuotes.length === 0
    )
      return;
    const outgoing = buildOutgoing(text);
    // The route refuses it too; stopping here keeps the draft where it is.
    if (outgoing.length > MAX_DISCUSSION_MESSAGE_CHARS) return;
    // Check the live upload registry before clearing or persisting the draft.
    if (attachmentsApi.consume(text) === null) return;
    const clientId = crypto.randomUUID();
    const sentAttachments = attachments;
    const sentPrompt = attachedPrompt;
    const sentSelections = selectionQuotes;
    const recoverable = {
      body: outgoing,
      text,
      clientId,
      attachments: durableComposerAttachments(sentAttachments),
    };
    if (retryFailedSend) {
      pendingSend.current = recoverable;
      if (draftStorageKey)
        writeDraft(browserDraftStorage(), draftStorageKey, {
          text: "",
          attachments: [],
          failed: recoverable,
        });
    }
    root.clear();
    setBody("");
    // Sending empties the draft without changing who the next message is for.
    mentionBaseline.current = { scope: draftScope, mentions: [] };
    setSelectionQuotes([]);
    setPromptState({ scope: promptScope, text: null, expanded: false });
    setQuery(null);
    dismissedRef.current = false;
    try {
      await onSend(outgoing, clientId);
      pendingSend.current = null;
      if (draftStorageKey) {
        const current = readDraft(browserDraftStorage(), draftStorageKey);
        if (current.failed?.clientId === clientId)
          writeDraft(browserDraftStorage(), draftStorageKey, {
            ...current,
            failed: null,
          });
      }
    } catch {
      if (retryFailedSend) {
        pendingSend.current = null;
        const failed = recoverable;
        if (mounted.current) setFailedSend(failed);
        else if (draftStorageKey)
          writeDraft(
            browserDraftStorage(),
            draftStorageKey,
            retainFailedDraft(
              readDraft(browserDraftStorage(), draftStorageKey),
              failed,
            ),
          );
        return;
      }
      toast.error(t("Message could not be sent. Your draft was restored."));
      // Never overwrite a newer draft when the previous request fails.
      setBody((current) => (current.trim() ? `${text}\n${current}` : text));
      restoreAttachments(sentAttachments);
      setSelectionQuotes((current) => [...sentSelections, ...current]);
      setPromptState({ scope: promptScope, text: sentPrompt, expanded: false });
    }
  }, [
    disabled,
    sending,
    uploading,
    audioInput.busy,
    attachments,
    readyAttachments,
    onSend,
    buildOutgoing,
    attachedPrompt,
    promptScope,
    selectionQuotes,
    retryFailedSend,
    draftStorageKey,
    draftScope,
    attachmentsApi,
    restoreAttachments,
    failedSend,
    t,
  ]);

  const onKeyDown = (event: KeyboardEvent): boolean => {
    if (suggestions.length > 0 && query !== null) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setHighlight(
          (index) =>
            (index +
              (event.key === "ArrowDown" ? 1 : -1) +
              suggestions.length) %
            suggestions.length,
        );
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        applySuggestion(suggestions[highlight] ?? suggestions[0]);
        return true;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        dismissedRef.current = true;
        setQuery(null);
        return true;
      }
    }
    if (event.key === "Escape" && onCancel) {
      event.preventDefault();
      onCancel();
      return true;
    }
    return false;
  };

  const onPasteText = (text: string): boolean => {
    // Keep the hard backstop here: mentioned agents receive file references,
    // whereas agent chat inlines text attachments and can use the lower usability threshold.
    if (
      uploadAttachment &&
      !disabled &&
      !sending &&
      attachments.length < MAX_CHAT_ATTACHMENTS &&
      !pasteFitsInline(
        buildOutgoing(editorRef.current?.getValue().trim() ?? "").length,
        text.length,
      )
    ) {
      const added = addFiles([
        new File([text], `${t("Pasted text")}.txt`, { type: "text/plain" }),
      ]);
      if (!added?.length) return false;
      toast(
        t(
          "The pasted text is too long for one message, so it was attached as a text file.",
        ),
      );
      return true;
    }
    return false;
  };

  /** The search box mirrors the editor's list navigation keys. */
  const onSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" && suggestions.length > 0) {
      event.preventDefault();
      setHighlight((index) => (index + 1) % suggestions.length);
      return;
    }
    if (event.key === "ArrowUp" && suggestions.length > 0) {
      event.preventDefault();
      setHighlight(
        (index) => (index - 1 + suggestions.length) % suggestions.length,
      );
      return;
    }
    if (
      (event.key === "Enter" || event.key === "Tab") &&
      suggestions.length > 0
    ) {
      event.preventDefault();
      applySuggestion(suggestions[highlight] ?? suggestions[0]);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      dismissedRef.current = true;
      setQuery(null);
      editorRef.current?.focus();
    }
  };

  const insertStarter = (text: string) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focusEnd();
    editor.insertText(`${editor.getValue().trim() ? "\n" : ""}${text}`);
  };

  return (
    <ComposerAttachmentContext.Provider
      value={{
        items: attachmentsApi.items,
        preview: attachmentsApi.preview,
        retry: attachmentsApi.retry,
        remove: attachmentsApi.remove,
      }}
    >
      <div ref={containerRef} className="relative">
        {(agentPicker || headerAction) && (
          <div className="mb-3 flex min-w-0 items-center gap-3">
            <div className="min-w-0 flex-1">
              {pickerOptions && <DiscussionAgentPicker directory={directory} recipients={recipients} onChange={chooseRecipients} disabled={disabled || sending} unaddressedLabel={pickerOptions.unaddressedLabel} featured={pickerOptions.featured} withAgent={pickerOptions.withAgent} />}
            </div>
            {headerAction}
          </div>
        )}
        {failedSend && (
          <div
            role="alert"
            className="mb-2 flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs"
          >
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {t("Message delivery not confirmed")}
              </p>
              <p className="truncate text-muted-foreground">
                {mentionsToPlainText(composerMessageText(failedSend.text)) ||
                  t("Attachment")}
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={retrying || disabled || sending}
              onClick={async () => {
                setRetrying(true);
                try {
                  await onSend(failedSend.body, failedSend.clientId);
                  setFailedSend(null);
                  if (draftStorageKey) {
                    const current = readDraft(
                      browserDraftStorage(),
                      draftStorageKey,
                    );
                    if (current.failed?.clientId === failedSend.clientId)
                      writeDraft(browserDraftStorage(), draftStorageKey, {
                        ...current,
                        failed: null,
                      });
                  }
                } catch {
                  toast.error(t("Message could not be sent"));
                } finally {
                  setRetrying(false);
                }
              }}
            >
              {retrying ? (
                <Loader2 className="size-3 animate-spin" />
              ) : (
                t("Retry")
              )}
            </Button>
            <button
              type="button"
              disabled={retrying || sending}
              aria-label={t("Restore draft")}
              title={t("Restore draft")}
              className="rounded p-1.5 hover:bg-muted"
              onClick={() => {
                const restored = restoreDiscussionAttachments(
                  failedSend.text,
                  failedSend.attachments,
                );
                setBody((current) =>
                  [restored.text, current].filter(Boolean).join("\n"),
                );
                restoreAttachments(restored.items);
                setFailedSend(null);
                editorRef.current?.focus();
              }}
            >
              <SquarePen className="size-4" />
            </button>
          </div>
        )}
        {query !== null &&
          (suggestions.length > 0 || search.trim().length > 0) && (
            <div className="absolute bottom-full left-0 z-30 mb-1 w-full max-w-sm overflow-hidden rounded-lg border bg-popover shadow-lg">
              <p className="border-b px-3 py-1.5 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
                {t("Mention a teammate or agent")}
              </p>
              <div className="flex items-center gap-1.5 border-b px-3 py-1.5">
                <Search className="size-3.5 shrink-0 text-muted-foreground" />
                <input
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setHighlight(0);
                  }}
                  onKeyDown={onSearchKeyDown}
                  placeholder={t("Search")}
                  aria-label={t("Search")}
                  className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
              </div>
              {suggestions.length === 0 ? (
                <p className="px-3 py-2 text-sm text-muted-foreground">
                  {t("No matches.")}
                </p>
              ) : (
                <ul ref={listRef} className="max-h-80 overflow-y-auto py-1">
                  {suggestions.map((suggestion, index) => {
                    // Section header wherever the group changes — the roster ships
                    // whole, so the seam between agents and people needs labeling.
                    const group = suggestionGroup(suggestion.kind, t);
                    const previousGroup =
                      index > 0
                        ? suggestionGroup(suggestions[index - 1].kind, t)
                        : null;
                    return (
                      <React.Fragment key={suggestion.key}>
                        {group !== null && group !== previousGroup && (
                          <li
                            aria-hidden
                            className="px-3 pb-0.5 pt-1.5 text-[10px] font-medium tracking-wide text-muted-foreground/70 uppercase"
                          >
                            {group}
                          </li>
                        )}
                        <li>
                          <button
                            type="button"
                            data-suggestion-index={index}
                            // `onMouseDown` (not click): the editor must not blur first,
                            // or the caret we're about to edit around is already gone.
                            onMouseDown={(event) => {
                              event.preventDefault();
                              applySuggestion(suggestion);
                            }}
                            onMouseEnter={() => setHighlight(index)}
                            className={cn(
                              "flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm",
                              index === highlight &&
                                "bg-accent text-accent-foreground",
                            )}
                          >
                            {suggestion.kind === "agent" ? (
                              <span className="flex size-5 shrink-0 items-center justify-center overflow-hidden rounded border bg-muted/40">
                                <AgentAvatar
                                  slug={suggestion.agentSlug}
                                  name={suggestion.label}
                                />
                              </span>
                            ) : suggestion.kind === "everyone" ? (
                              <span className="flex size-5 shrink-0 items-center justify-center rounded border bg-muted/40">
                                <Megaphone className="size-3 text-muted-foreground" />
                              </span>
                            ) : (
                              <Avatar className="size-5 shrink-0 rounded">
                                {suggestion.avatarUrl ? (
                                  <AvatarImage
                                    src={suggestion.avatarUrl}
                                    alt={suggestion.label}
                                  />
                                ) : null}
                                <AvatarFallback className="rounded text-[9px]">
                                  {suggestion.label.slice(0, 1).toUpperCase()}
                                </AvatarFallback>
                              </Avatar>
                            )}
                            <span className="min-w-0 flex-1 truncate">
                              {suggestion.label}
                            </span>
                            {suggestion.hint && (
                              <span className="shrink-0 truncate text-[11px] text-muted-foreground">
                                {suggestion.hint}
                              </span>
                            )}
                          </button>
                        </li>
                      </React.Fragment>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

        <ComposerCard
          compact={false}
          className={cn(
            fileDragOver && "border-foreground ring-2 ring-ring/40",
          )}
          tools={
            <>
              {uploadAttachment && (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept={CHAT_ATTACHMENT_ACCEPT}
                    className="hidden"
                    onChange={(event) => {
                      addFiles(event.target.files);
                      event.target.value = "";
                    }}
                  />
                  <AgentOsAddMenuButton
                    attachContext={attachmentContext}
                    onAddFile={() => fileInputRef.current?.click()}
                    selectedDriveIds={selectedDriveIds}
                    onSelectAttachment={addReadyAttachment}
                    disabled={disabled || sending}
                  />
                </>
              )}
              {!agentPicker && (
                <DiscussionRecipientMenu
                  directory={directory}
                  recipient={recipient}
                  onChange={setRecipient}
                  disabled={disabled || sending}
                />
              )}
              <span className="relative">
                <button
                  type="button"
                  disabled={disabled}
                  ref={setEmojiAnchor}
                  aria-label={t("Add emoji")}
                  title={t("Add emoji")}
                  aria-expanded={emojiOpen}
                  onClick={() => setEmojiOpen((value) => !value)}
                  className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <Smile className="size-4" />
                </button>
                {emojiOpen && (
                  <EmojiPicker
                    anchor={emojiAnchor}
                    onClose={() => setEmojiOpen(false)}
                    onSelect={(emoji) => {
                      const root = editorRef.current;
                      if (root) root.insertText(emoji);
                      setEmojiOpen(false);
                    }}
                  />
                )}
              </span>
              <button
                type="button"
                disabled={disabled}
                aria-label={t("Formatting")}
                title={t("Formatting")}
                aria-pressed={formatOpen}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setFormatOpen((value) => !value)}
                className={cn(
                  "rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground",
                  formatOpen && "bg-muted text-foreground",
                )}
              >
                <span className="text-sm font-semibold underline">Aa</span>
              </button>
            </>
          }
          actions={
            <>
              {showLength && (
                <span
                  title={
                    overLimit
                      ? t(
                          "Too long to send. Shorten it, or attach the text as a file.",
                        )
                      : undefined
                  }
                  className={cn(
                    "shrink-0 text-[11px] tabular-nums text-muted-foreground",
                    overLimit && "font-medium text-destructive",
                  )}
                >
                  {t("{count} / {limit} characters", {
                    count: outgoingLength.toLocaleString(locale),
                    limit: MAX_DISCUSSION_MESSAGE_CHARS.toLocaleString(locale),
                  })}
                </span>
              )}
              {onCancel && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onCancel}
                >
                  {t("Cancel")}
                </Button>
              )}
              <AudioInputControls input={audioInput} disabled={disabled || sending} />
              {!audioInput.busy && <Tooltip>
                {/* Keep the hint hoverable even while the send button is disabled. */}
                <TooltipTrigger render={<span className="inline-flex" />}>
                  <ComposerSendButton
                    aria-label={t("Send")}
                    disabled={
                      disabled ||
                      sending ||
                      uploading ||
                      overLimit ||
                      audioInput.busy ||
                      (retryFailedSend &&
                        (!!failedSend ||
                          attachments.some((a) => a.status === "failed"))) ||
                      (!body.trim() &&
                        readyAttachments.length === 0 &&
                        !attachedPrompt &&
                        selectionQuotes.length === 0)
                    }
                    onClick={() => void submit()}
                  />
                </TooltipTrigger>
                <TooltipContent side="top" align="end">
                  {t("Enter to send · Shift+Enter for a new line")}
                </TooltipContent>
              </Tooltip>}
            </>
          }
        >
          {formatOpen && (
            <div className="flex items-center gap-1 border-b px-2 py-1 text-muted-foreground">
              {[
                { label: "Bold", Icon: Bold, prefix: "**", suffix: "**" },
                { label: "Italic", Icon: Italic, prefix: "_", suffix: "_" },
                { label: "Code", Icon: Code, prefix: "`", suffix: "`" },
                { label: "List", Icon: List, prefix: "\n- ", suffix: "" },
                {
                  label: "Link",
                  Icon: Link,
                  prefix: "[",
                  suffix: "](https://)",
                },
              ].map(({ label, Icon, prefix, suffix }) => (
                <button
                  key={label}
                  type="button"
                  title={t(label)}
                  aria-label={t(label)}
                  className="rounded p-1.5 hover:bg-muted hover:text-foreground"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() =>
                    editorRef.current?.formatSelection(prefix, suffix)
                  }
                >
                  <Icon className="size-4" />
                </button>
              ))}
            </div>
          )}
          {selectionQuotes.length > 0 && (
            <div className="max-h-48 space-y-2 overflow-y-auto px-3 pt-3 pb-1">
              {selectionQuotes.map((quote) => (
                <SelectionQuoteCard
                  key={quote.id}
                  quote={quote}
                  onRemove={() => {
                    setSelectionQuotes((current) =>
                      current.filter((item) => item.id !== quote.id),
                    );
                    editorRef.current?.focus();
                  }}
                />
              ))}
            </div>
          )}
          {attachedPrompt && promptPreview && (
            <ComposerPromptCard
              preview={{ ...promptPreview, prompt: attachedPrompt }}
              expanded={promptExpanded}
              onToggle={() =>
                setPromptState({
                  scope: promptScope,
                  text: attachedPrompt,
                  expanded: !promptExpanded,
                })
              }
              onRemove={() => {
                setPromptState({
                  scope: promptScope,
                  text: null,
                  expanded: false,
                });
                editorRef.current?.focus();
              }}
            />
          )}
          <ComposerImageTray images={attachments.filter(isComposerImage)} />
          <AudioInputStatus input={audioInput} />
          <AgentOsComposerEditor
            ref={editorRef}
            discussion
            value={body}
            onChange={onInput}
            placeholder={
              attachedPrompt ? t("Add details or instructions…")
                : addressees.length > 0
                  ? t("Message {agent}…", { agent: new Intl.ListFormat(locale, { style: "short", type: "conjunction" }).format(addressees) })
                : placeholder
            }
            agents={[]}
            commands={[]}
            disabled={disabled}
            autoFocus={autoFocus}
            onReady={() => setEditorReady(true)}
            onMentionQueryChange={onMentionQueryChange}
            onKeyDown={onKeyDown}
            onPasteText={onPasteText}
            onFiles={addFiles}
            onStage={() => {}}
            onEnter={(event) => (event.shiftKey ? "newline" : "send")}
            onSend={() => void submit()}
            onQueue={() => {}}
            onSteer={() => {}}
          />
          {attachmentsApi.error && (
            <p role="alert" className="px-3 pb-2 text-xs text-destructive">
              {attachmentsApi.error}
            </p>
          )}
          {attachments.some((a) => a.status === "failed") && (
            <p role="status" className="px-3 pb-2 text-xs text-destructive">
              {t("Retry or remove failed uploads before sending.")}
            </p>
          )}
        </ComposerCard>
        {audience && <p className="mt-2 text-center text-[11px] text-muted-foreground">{audience}</p>}
        {typeof starters === "function" ? (
          starters(insertStarter, Boolean(disabled || sending || !editorReady))
        ) : starters && starters.length > 0 && (
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            {starters.map((suggestion) => <button key={suggestion} type="button" disabled={disabled || sending}
              className="rounded-full border px-3 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
              onClick={() => insertStarter(suggestion)}>{suggestion}</button>)}
          </div>
        )}
        <AttachmentPreviewDialog
          preview={attachmentPreview}
          onOpenChange={(open) => {
            if (!open) setAttachmentPreview(null);
          }}
        />
      </div>
    </ComposerAttachmentContext.Provider>
  );
}
