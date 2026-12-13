"use client";

import { Extension, Node as TiptapNode, type Editor } from "@tiptap/core";
import Document from "@tiptap/extension-document";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import HardBreak from "@tiptap/extension-hard-break";
import { UndoRedo } from "@tiptap/extensions";
import { EditorState, Plugin } from "@tiptap/pm/state";
import { closeHistory } from "@tiptap/pm/history";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import {
  EditorContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditor,
  type NodeViewProps,
} from "@tiptap/react";
import * as React from "react";
import { ChevronDown, Search } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  attachmentToken,
  composerAttachmentIds,
  composerClipboardText,
  composerInlineContent,
  composerMessageText,
  serializeComposerDocument,
  type ComposerFileReference,
} from "@/lib/chat/composer-document";
import {
  filterMentionableAgents,
  findMentionTokenAtCaret,
  formatMentionInsertion,
  matchMentionTokens,
  type MentionableAgent,
} from "./agent-mention";
import { useInlineFileReferenceLookup } from "./agent-os-copilot-user-message";
import {
  filterComposerSkills,
  findSkillTokenAtCaret,
  formatSkillInsertion,
  matchSkillTokens,
  COMPOSER_SKILL_ORIGIN_LABELS,
  type ComposerSkillFilter,
  type ComposerSkill,
} from "./skill-mention";
import {
  ComposerAttachmentChip,
  ComposerAttachmentContext,
} from "./composer-attachment-chips";
import type { AgentOsSlashCommand } from "./slash-command-menu";
import { slashMenuCommands } from "./slash-command-filter";
import type { AttachmentPreview } from "./attachment-preview-dialog";
import { useT } from "@/lib/i18n";
import { restorePastedAttachment } from "@/lib/chat/composer-pasted-text";
import {
  activeMentionQuery,
  formatMention,
  type ParsedMention,
} from "@/lib/projects/mentions";
import { ComposerReferenceIcon, ComposerReferenceLabel, type ComposerReferenceKind } from "./composer-reference-label";
import { composerReferenceContent, completedReferenceTransaction, type ComposerReference } from "./composer-references";
import styles from "./composer-references.module.css";

const ReferenceContext = React.createContext<{ agents: MentionableAgent[]; skills: ComposerSkill[] }>({ agents: [], skills: [] });

function ReferenceNodeView({ node }: NodeViewProps) {
  const reference = node.attrs as ComposerReference;
  const { agents, skills } = React.useContext(ReferenceContext);
  const skill = reference.kind === "skill" ? skills.find((item) => item.id === reference.id) : undefined;
  const description = reference.kind === "skill"
    ? skill?.description
    : agents.find((agent) => agent.slug === reference.id)?.description;
  return (
    <NodeViewWrapper as="span" className={styles.node} contentEditable={false}>
      <ComposerReferenceLabel {...reference} description={description ?? reference.description} skillOrigin={skill?.origin} />
    </NodeViewWrapper>
  );
}

const ReferenceNode = TiptapNode.create({
  name: "composerReference",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => ({
    kind: { default: "skill" }, id: { default: "" }, label: { default: "" },
    token: { default: "" }, description: { default: null },
  }),
  // Only trusted token resolution creates references; pasted HTML stays text.
  parseHTML: () => [],
  renderHTML: ({ node }) => ["span", { "data-composer-reference": node.attrs.kind }, node.attrs.label],
  renderText: ({ node }) => String(node.attrs.token),
  addNodeView: () => ReactNodeViewRenderer(ReferenceNodeView),
});

export type ComposerMentionQuery = { from: number; to: number; query: string };

export type ComposerEditorHandle = {
  focus: () => void;
  focusEnd: () => void;
  scrollIntoView: (options?: ScrollIntoViewOptions) => void;
  insertText: (text: string) => void;
  insertAttachments: (
    files: ComposerFileReference[],
    options?: { pad?: boolean; textIfEmpty?: string },
  ) => void;
  restorePastedText: (id: string, text: string) => boolean;
  removeAttachment: (id: string) => void;
  /**
   * Point every chip of one file at another, where it stands, in a single
   * step. False when the draft holds no such chip. A removal followed by an
   * insert would be two document changes in one tick, and the draft the
   * parent keeps can settle on the one in between.
   */
  replaceAttachment: (id: string, file: ComposerFileReference) => boolean;
  clearHistory: () => void;
  clear: () => void;
  getValue: () => string;
  mentionQuery: () => ComposerMentionQuery | null;
  insertMention: (mention: ParsedMention, range?: ComposerMentionQuery) => void;
  /** Delete every `@` chip for this agent or person, with the space after it. */
  removeMention: (mention: Pick<ParsedMention, "kind" | "ref">) => void;
  formatSelection: (prefix: string, suffix: string) => void;
};

function getMentionQuery(editor: Editor): ComposerMentionQuery | null {
  if (!editor.state.selection.empty || editor.view.composing) return null;
  const { $from } = editor.state.selection;
  const before = $from.parent.textBetween(
    0,
    $from.parentOffset,
    "\n",
    "\uFFFC",
  );
  const found = activeMentionQuery(before, before.length);
  return found
    ? { from: $from.start() + found.start, to: $from.pos, query: found.query }
    : null;
}

function clearEditorHistory(editor: Editor) {
  const state = editor.state;
  editor.view.updateState(
    EditorState.create({
      schema: state.schema,
      doc: state.doc,
      selection: state.selection,
      plugins: state.plugins,
    }),
  );
}

function copySelection(view: EditorView, event: ClipboardEvent) {
  if (!event.clipboardData || view.state.selection.empty) return false;
  const slice = view.state.selection.content();
  const raw = slice.content.textBetween(0, slice.content.size, "\n", (node) =>
    node.type.name === "composerAttachment"
      ? attachmentToken({ id: node.attrs.id, filename: node.attrs.filename })
      : node.type.name === "composerReference"
        ? String(node.attrs.token)
        : node.type.name === "discussionMention"
          ? formatMention(node.attrs as ParsedMention)
          : node.type.name === "hardBreak"
            ? "\n"
            : "",
  );
  event.clipboardData.setData(
    "text/plain",
    slice.content.textBetween(0, slice.content.size, "\n", (node) =>
      node.type.name === "composerAttachment"
        ? `📎 ${node.attrs.filename}`
        : node.type.name === "composerReference"
          ? String(node.attrs.token)
          : node.type.name === "discussionMention"
            ? `@${node.attrs.label ?? node.attrs.ref}`
            : node.type.name === "hardBreak"
              ? "\n"
              : "",
    ),
  );
  event.clipboardData.setData("application/x-agent-os-composer", raw);
  event.preventDefault();
  return true;
}

function AttachmentNodeView({ node }: NodeViewProps) {
  return (
    <NodeViewWrapper
      as="span"
      className="agent-os-attachment-node"
      contentEditable={false}
    >
      <ComposerAttachmentChip
        id={String(node.attrs.id)}
        filename={String(node.attrs.filename)}
      />
    </NodeViewWrapper>
  );
}

const AttachmentNode = TiptapNode.create({
  name: "composerAttachment",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => ({ id: { default: "" }, filename: { default: "" } }),
  parseHTML: () => [{ tag: "span[data-composer-attachment]" }],
  renderHTML: ({ HTMLAttributes }) => [
    "span",
    { ...HTMLAttributes, "data-composer-attachment": "" },
    String(HTMLAttributes.filename),
  ],
  renderText: ({ node }) => `📎 ${node.attrs.filename}`,
  addNodeView: () => ReactNodeViewRenderer(AttachmentNodeView),
});

const DiscussionMentionNode = TiptapNode.create({
  name: "discussionMention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => ({
    kind: { default: "agent" },
    ref: { default: "" },
    label: { default: null },
  }),
  parseHTML: () => [{ tag: "span[data-discussion-mention]" }],
  renderHTML: ({ HTMLAttributes }) => [
    "span",
    {
      ...HTMLAttributes,
      "data-discussion-mention": "",
      contenteditable: "false",
      class:
        "rounded bg-primary/10 px-1 py-px text-[13px] font-medium text-primary",
    },
    `@${HTMLAttributes.label ?? HTMLAttributes.ref}`,
  ],
  renderText: ({ node }) => `@${node.attrs.label ?? node.attrs.ref}`,
});

type MenuItem = {
  id: string;
  kind: ComposerReferenceKind;
  label: string;
  description?: string;
  skillOrigin?: ComposerSkill["origin"];
  text?: string;
  command?: AgentOsSlashCommand;
  /** Shown on the row in place of its kind: where a command comes from ("Claude Code"). */
  sourceLabel?: string;
  /** What a command takes after its name, beside it. */
  hint?: string;
  file?: AttachmentPreview;
};
type Menu = { from: number; to: number; query: string; items: MenuItem[]; skillFilter?: ComposerSkillFilter };

function skillMenuItems(skills: readonly ComposerSkill[], filter: ComposerSkillFilter): MenuItem[] {
  return filterComposerSkills(skills, filter.search, filter.origin).map((skill) => ({
    id: `skill:${skill.id}`,
    kind: "skill",
    label: skill.id,
    description: skill.description,
    skillOrigin: skill.origin ?? "unknown",
    text: formatSkillInsertion(skill),
  }));
}

type Props = {
  discussion?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  onReady?: () => void;
  onMentionQueryChange?: (query: ComposerMentionQuery | null) => void;
  onKeyDown?: (event: KeyboardEvent) => boolean;
  onPasteText?: (text: string) => boolean;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  descriptionId?: string;
  agents: MentionableAgent[];
  /** The skills `$` offers. Left out where there is no single agent to carry them. */
  skills?: ComposerSkill[];
  commands: AgentOsSlashCommand[];
  onFiles: (files: File[]) => void;
  onStage: (file: AttachmentPreview) => void;
  onEnter: (
    event: KeyboardEvent,
  ) => "native" | "newline" | "ignore" | "send" | "queue" | "steer";
  onSend: () => void;
  /** A reply is running: the draft waits behind it. */
  onQueue: () => void;
  /** …or goes into it (docs/chat-follow-up-steer.md). */
  onSteer: () => void;
  onFocus?: () => void;
  onEmptyBackspace?: () => void;
};

export const AgentOsComposerEditor = React.forwardRef<
  ComposerEditorHandle,
  Props
>(function AgentOsComposerEditor(props, ref) {
  const t = useT();
  const current = React.useRef(props);
  React.useLayoutEffect(() => {
    current.current = props;
  }, [props]);
  const lookup = useInlineFileReferenceLookup();
  const attachmentContext = React.useContext(ComposerAttachmentContext);
  const filesRef = React.useRef(attachmentContext.items);
  React.useLayoutEffect(() => {
    filesRef.current = attachmentContext.items;
  }, [attachmentContext.items]);
  const lookupRef = React.useRef(lookup);
  React.useLayoutEffect(() => {
    lookupRef.current = lookup;
  }, [lookup]);
  const [menu, setMenu] = React.useState<Menu | null>(null);
  const menuRef = React.useRef<Menu | null>(null);
  const [index, setIndex] = React.useState(0);
  const indexRef = React.useRef(0);
  const dismissed = React.useRef<string | null>(null);
  const pickerRoot = React.useRef<HTMLDivElement>(null);
  const sourceFilterTrigger = React.useRef<HTMLButtonElement>(null);
  const sourceFilterPopup = React.useRef<HTMLDivElement>(null);
  const restoreSourceFilterFocus = React.useRef(false);
  const isPickerTarget = React.useCallback((target: Node | null) => Boolean(
    pickerRoot.current?.contains(target) || sourceFilterPopup.current?.contains(target),
  ), []);
  const menuId = React.useId();
  const hideMenu = React.useCallback(() => {
    menuRef.current = null;
    setMenu(null);
  }, []);

  const refreshMenu = React.useCallback((editor: Editor) => {
    if (current.current.discussion) {
      current.current.onMentionQueryChange?.(getMentionQuery(editor));
      return;
    }
    if (
      (!editor.isFocused && !isPickerTarget(document.activeElement)) ||
      editor.view.composing ||
      !editor.state.selection.empty
    ) {
      hideMenu();
      return;
    }
    const { $from } = editor.state.selection;
    const before = $from.parent.textBetween(
      0,
      $from.parentOffset,
      "\n",
      "\uFFFC",
    );
    // `@`, `$` and `/` share one menu. An `@` query may hold a space, so in
    // `@Lark $xl` the caret is inside both an `@` and a `$` token: the one that
    // starts nearest the caret is the one being typed.
    const mentionToken = findMentionTokenAtCaret(before, before.length);
    const skillToken = findSkillTokenAtCaret(before, before.length);
    const slashMatch = /(?:^|\s)\/([^\s/]*)$/.exec(before);
    const slashStart = slashMatch
      ? before.length - slashMatch[1].length - 1
      : -1;
    const nearest = Math.max(
      mentionToken?.start ?? -1,
      skillToken?.start ?? -1,
      slashStart,
    );
    const mention = mentionToken?.start === nearest ? mentionToken : null;
    const skill = skillToken?.start === nearest ? skillToken : null;
    const slash = slashMatch && slashStart === nearest ? slashMatch : null;
    let next: Menu | null = null;
    if (mention) {
      next = {
        from: $from.start() + mention.start,
        to: $from.pos,
        query: before.slice(mention.start),
        items: filterMentionableAgents(
          current.current.agents,
          mention.query,
        ).map((agent) => ({
          id: agent.slug,
          kind: "agent",
          label: agent.name,
          description: agent.description || `@${agent.slug}`,
          text: formatMentionInsertion(agent, current.current.agents),
        })),
      };
    } else if (skill && current.current.skills?.length && !/^\d/.test(skill.query)) {
      const previous = menuRef.current;
      const from = $from.start() + skill.start;
      const query = before.slice(skill.start);
      const previousFilter = previous?.from === from ? previous.skillFilter : undefined;
      // A separate search field can contain spaces and never edits the draft.
      // Retain it on focus/metadata updates; typing a new token updates it.
      const skillFilter: ComposerSkillFilter = previousFilter && previous?.query === query
        ? previousFilter
        : { search: skill.query, origin: previousFilter?.origin ?? "all" };
      next = {
        from,
        to: $from.pos,
        query,
        skillFilter,
        items: skillMenuItems(current.current.skills, skillFilter),
      };
    } else if (slash) {
      const query = slash[1].toLowerCase();
      const from = $from.pos - slash[1].length - 1;
      // Nothing but whitespace (or an attached file) before the `/`: the
      // message would start with the command.
      const atStart = editor.state.doc.textBetween(0, from, "\n", "").trim() === "";
      next = {
        from,
        to: $from.pos,
        query: `/${query}`,
        items: [
          ...slashMenuCommands(current.current.commands, query, atStart)
            .map((command) => ({
              id: `command:${command.source ?? "agent-os"}:${command.id}`,
              kind: "command" as const,
              label: command.id,
              description: command.description,
              ...(command.insertText ? { text: command.insertText } : {}),
              ...(command.source === "claude-code" ? { sourceLabel: "Claude Code" } : {}),
              ...(command.argumentHint ? { hint: command.argumentHint } : {}),
              command,
            })),
          ...Array.from(lookupRef.current.byFilename.values())
            .filter((file) => file.filename.toLowerCase().includes(query))
            .map((file) => ({
              id: `file:${file.driveObjectId ?? file.filename}`,
              kind: "file" as const,
              label: file.filename,
              file,
            })),
        ],
      };
    }
    const key = next ? `${next.from}:${next.query}` : null;
    if (!next || (!next.items.length && !next.skillFilter) || key === dismissed.current) {
      hideMenu();
      return;
    }
    dismissed.current = null;
    if (
      menuRef.current?.query !== next.query ||
      menuRef.current?.from !== next.from ||
      menuRef.current?.items[indexRef.current]?.id !== next.items[indexRef.current]?.id
    ) {
      indexRef.current = 0;
      setIndex(0);
    }
    menuRef.current = next;
    setMenu(next);
  }, [hideMenu, isPickerTarget]);

  const filterSkills = (skillFilter: ComposerSkillFilter) => {
    const active = menuRef.current;
    if (!active?.skillFilter) return;
    const next = { ...active, skillFilter, items: skillMenuItems(current.current.skills ?? [], skillFilter) };
    indexRef.current = 0;
    setIndex(0);
    menuRef.current = next;
    setMenu(next);
  };

  const choose = (editor: Editor, item: MenuItem) => {
    const active = menuRef.current;
    if (!active) return;
    hideMenu();
    const chain = editor.chain().focus().deleteRange({ from: active.from, to: active.to });
    if (item.text) {
      chain.insertContent(composerReferenceContent(
        item.text, current.current.discussion, current.current.agents, current.current.skills ?? [],
      )).run();
      dismissed.current = `${active.from}:${item.text}`;
    } else {
      chain.run();
      if (item.command) item.command.run?.();
      else if (item.file) current.current.onStage(item.file);
    }
    hideMenu();
  };

  const handleMenuKeyDown = (instance: Editor, event: KeyboardEvent, selectOnTab = true) => {
    const active = menuRef.current;
    if (!active || event.isComposing || event.keyCode === 229) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (active.items.length) {
        indexRef.current =
          (indexRef.current + (event.key === "ArrowDown" ? 1 : -1) + active.items.length) % active.items.length;
        setIndex(indexRef.current);
      }
      return true;
    }
    if ((event.key === "Enter" && !event.shiftKey) || (selectOnTab && event.key === "Tab" && active.items.length)) {
      event.preventDefault();
      const item = active.items[indexRef.current] ?? active.items[0];
      if (item) choose(instance, item);
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      dismissed.current = `${active.from}:${active.query}`;
      hideMenu();
      instance.commands.focus();
      return true;
    }
    return false;
  };

  const editor = useEditor({
    extensions: [
      Document,
      Paragraph,
      Text,
      HardBreak,
      UndoRedo,
      AttachmentNode,
      DiscussionMentionNode,
      ReferenceNode,
      Extension.create({
        name: "completedComposerReferences",
        addProseMirrorPlugins: () => [new Plugin({
          appendTransaction(transactions, _old, state) {
            if (current.current.discussion || !transactions.some((tr) => tr.docChanged) ||
              transactions.some((tr) => tr.getMeta("composition") !== undefined)) return null;
            return completedReferenceTransaction(state, current.current.agents, current.current.skills ?? []);
          },
        })],
      }),
    ],
    immediatelyRender: false,
    content: { type: "doc", content: [{ type: "paragraph", content: composerReferenceContent(props.value, props.discussion, props.agents, props.skills ?? []) }] },
    autofocus: props.autoFocus,
    editable: !props.disabled,
    editorProps: {
      decorations: (state) => {
        if (current.current.discussion) return null;
        const highlights: Decoration[] = [];
        state.doc.descendants((node, position) => {
          if (!node.isTextblock) return;
          const text = node.textBetween(0, node.content.size, "\n", "\uFFFC");
          for (const match of matchMentionTokens(text, current.current.agents)) {
            highlights.push(
              Decoration.inline(
                position + 1 + match.start,
                position + 1 + match.end,
                { class: styles.pendingAgent },
              ),
            );
          }
          // While a token is still being typed, keep its letters editable.
          // Completed tokens use the same accent in their reference label.
          for (const match of matchSkillTokens(text, current.current.skills ?? [])) {
            highlights.push(
              Decoration.inline(
                position + 1 + match.start,
                position + 1 + match.end,
                { class: styles.pendingSkill },
              ),
            );
          }
          return false;
        });
        return DecorationSet.create(state.doc, highlights);
      },
      handleDOMEvents: {
        copy: copySelection,
        cut: (view, event) => {
          if (!copySelection(view, event)) return false;
          view.dispatch(view.state.tr.deleteSelection().scrollIntoView());
          return true;
        },
      },
      attributes: {
        class: "agent-os-composer-editor",
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": props.placeholder,
        "data-placeholder": props.placeholder,
        "data-testid": "agent-os-composer-editor",
      },
      clipboardTextSerializer: (slice) =>
        slice.content.textBetween(0, slice.content.size, "\n", (node) =>
          node.type.name === "composerAttachment"
            ? `📎 ${node.attrs.filename}`
            : node.type.name === "composerReference"
              ? String(node.attrs.token)
              : node.type.name === "discussionMention"
                ? `@${node.attrs.label ?? node.attrs.ref}`
                : node.type.name === "hardBreak"
                  ? "\n"
                  : "",
        ),
      handlePaste(_view, event) {
        const files = Array.from(event.clipboardData?.files ?? []);
        if (files.length) {
          event.preventDefault();
          current.current.onFiles(files);
          return true;
        }
        const internal = event.clipboardData?.getData(
          "application/x-agent-os-composer",
        );
        if (
          (!internal || composerAttachmentIds(internal).size === 0) &&
          current.current.onPasteText?.(
            event.clipboardData?.getData("text/plain") ?? "",
          )
        ) {
          event.preventDefault();
          return true;
        }
        const text = internal
          ? composerClipboardText(internal, filesRef.current)
          : composerMessageText(
              event.clipboardData?.getData("text/plain") ?? "",
            );
        event.preventDefault();
        // Paste as text; arbitrary clipboard HTML cannot forge attachment nodes.
        const nodes = composerReferenceContent(text, current.current.discussion, current.current.agents, current.current.skills ?? []);
        editorRef.current?.commands.insertContent(nodes);
        return true;
      },
      handleDrop(view, event) {
        const files = Array.from(event.dataTransfer?.files ?? []);
        if (!files.length) return false;
        event.preventDefault();
        event.stopPropagation();
        const position = view.posAtCoords({
          left: event.clientX,
          top: event.clientY,
        });
        if (position)
          editorRef.current?.commands.setTextSelection(position.pos);
        current.current.onFiles(files);
        return true;
      },
      handleKeyDown(view, event) {
        const instance = editorRef.current;
        if (
          !instance ||
          event.isComposing ||
          event.keyCode === 229 ||
          view.composing
        )
          return false;
        if (current.current.onKeyDown?.(event)) return true;
        if (handleMenuKeyDown(instance, event)) return true;
        if (
          event.key === "Backspace" &&
          instance.isEmpty &&
          current.current.onEmptyBackspace
        ) {
          current.current.onEmptyBackspace();
          return true;
        }
        if (event.key !== "Enter") return false;
        const action = current.current.onEnter(event);
        if (action === "native") return false;
        event.preventDefault();
        if (action === "newline") instance.commands.setHardBreak();
        else if (action === "send") current.current.onSend();
        else if (action === "queue") current.current.onQueue();
        else if (action === "steer") current.current.onSteer();
        return true;
      },
    },
    onUpdate: ({ editor: instance }) => {
      current.current.onChange(serializeComposerDocument(instance.getJSON()));
      refreshMenu(instance);
    },
    onSelectionUpdate: ({ editor: instance }) => refreshMenu(instance),
    onFocus: ({ editor: instance }) => {
      current.current.onFocus?.();
      refreshMenu(instance);
    },
  });
  const editorRef = React.useRef(editor);
  React.useLayoutEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  React.useImperativeHandle(
    ref,
    () => ({
      focus: () => {
        editor?.commands.focus();
      },
      clearHistory: () => {
        if (editor) clearEditorHistory(editor);
      },
      clear: () => {
        if (!editor) return;
        editor.commands.clearContent();
        clearEditorHistory(editor);
        hideMenu();
      },
      getValue: () =>
        editor
          ? serializeComposerDocument(editor.getJSON())
          : current.current.value,
      mentionQuery: () => (editor ? getMentionQuery(editor) : null),
      insertMention: (mention, range) => {
        if (!editor) return;
        const chain = editor.chain().focus();
        if (range) chain.deleteRange(range);
        else chain.setTextSelection(editor.state.doc.content.size - 1);
        chain
          .insertContent(
            composerInlineContent(`${formatMention(mention)} `, true),
          )
          .run();
      },
      removeMention: (mention) => {
        if (!editor) return;
        const ranges: [number, number][] = [];
        editor.state.doc.descendants((node, position) => {
          if (node.type.name !== "discussionMention" || node.attrs.kind !== mention.kind || node.attrs.ref !== mention.ref) return;
          const after = editor.state.doc.textBetween(position + 1, Math.min(position + 2, editor.state.doc.content.size), "", "\uFFFC");
          ranges.push([position, position + (after === " " ? 2 : 1)]);
        });
        if (!ranges.length) return;
        const transaction = editor.state.tr;
        for (const [from, to] of ranges.reverse()) transaction.delete(from, to);
        editor.view.dispatch(transaction);
      },
      formatSelection: (prefix, suffix) => {
        if (!editor) return;
        const content = editor.state.selection.content().content;
        const selected = content.textBetween(0, content.size, "\n", (node) =>
          serializeComposerDocument(node.toJSON()),
        );
        editor
          .chain()
          .focus()
          .insertContent(
            composerReferenceContent(
              `${prefix}${selected}${suffix}`,
              current.current.discussion,
              current.current.agents,
              current.current.skills ?? [],
            ),
          )
          .run();
      },
      focusEnd: () => {
        editor?.commands.focus("end");
      },
      scrollIntoView: (options) => {
        editor?.view.dom.scrollIntoView(options);
      },
      insertText: (text) => {
        editor
          ?.chain()
          .focus()
          .insertContent(
            composerReferenceContent(text, current.current.discussion, current.current.agents, current.current.skills ?? []),
          )
          .run();
      },
      insertAttachments: (files, options) => {
        if (!editor) return;
        const value = serializeComposerDocument(editor.getJSON());
        const ids = composerAttachmentIds(value);
        const newFiles = files.filter((file) => !ids.has(file.id));
        if (!newFiles.length) return;
        const at = editor.state.selection.from;
        const before = editor.state.doc.textBetween(
          Math.max(0, at - 1),
          at,
          "",
          "\uFFFC",
        );
        const references = newFiles.map(attachmentToken).join(" ");
        const tokens =
          options?.pad === false
            ? references
            : `${before && !/\s/.test(before) ? " " : ""}${references} `;
        // The auto-prompt and its recording must reach the controlled draft
        // together. Separate updates can leave React holding only the prompt.
        const prefix = !value.trim() && options?.textIfEmpty
          ? `${options.textIfEmpty} `
          : "";
        editor.view.dispatch(closeHistory(editor.state.tr));
        editor
          .chain()
          .focus()
          .insertContent(composerInlineContent(`${prefix}${tokens}`))
          .run();
        editor.view.dispatch(closeHistory(editor.state.tr));
      },
      restorePastedText: (id, text) => {
        if (!editor || editor.isDestroyed) return false;
        const transaction = restorePastedAttachment(editor.state, id, text);
        if (!transaction) return false;
        editor.view.dispatch(transaction);
        editor.view.dispatch(closeHistory(editor.state.tr));
        editor.commands.focus();
        return true;
      },
      removeAttachment: (id) => {
        if (!editor) return;
        const positions: number[] = [];
        editor.state.doc.descendants((node, position) => {
          if (node.type.name === "composerAttachment" && node.attrs.id === id)
            positions.push(position);
        });
        const transaction = editor.state.tr;
        for (const position of positions.reverse())
          transaction.delete(position, position + 1);
        editor.view.dispatch(transaction);
        editor.commands.focus();
      },
      replaceAttachment: (id, file) => {
        if (!editor) return false;
        const transaction = editor.state.tr;
        let found = false;
        editor.state.doc.descendants((node, position) => {
          if (node.type.name !== "composerAttachment" || node.attrs.id !== id) return;
          transaction.setNodeMarkup(position, undefined, {
            ...node.attrs,
            id: file.id,
            filename: file.filename,
          });
          found = true;
        });
        if (!found) return false;
        editor.view.dispatch(transaction);
        editor.view.dispatch(closeHistory(editor.state.tr));
        return true;
      },
    }),
    [editor],
  );

  React.useEffect(() => {
    if (!editor) return;
    // A value set from outside the editor (a restored draft, a queued message
    // put back, a send clearing it) is copied in a microtask, after React's
    // commit: file chips and references are React node views, which the
    // editor renders with `flushSync`, and React refuses that inside an
    // effect. A newer value cancels the pending copy, so the last one wins.
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || editor.isDestroyed) return;
      if (serializeComposerDocument(editor.getJSON()) === props.value) return;
      editor.commands.setContent(
        { type: "doc", content: [{ type: "paragraph", content: composerReferenceContent(props.value, props.discussion, props.agents, props.skills ?? []) }] },
        {
          emitUpdate: false,
        },
      );
      if (props.value === "") {
        // A submitted message starts a new draft. Undo must not resurrect sent files.
        clearEditorHistory(editor);
      }
      hideMenu();
    });
    return () => {
      cancelled = true;
    };
  }, [editor, props.value, props.discussion, props.agents, props.skills]);
  React.useEffect(() => {
    // The skill index can finish loading while its menu is already open.
    // Refresh its summaries without requiring another keystroke.
    if (editor && !props.discussion) refreshMenu(editor);
  }, [editor, props.discussion, props.agents, props.skills, props.commands, refreshMenu]);
  React.useEffect(() => {
    if (!editor) return;
    editor.setEditable(!props.disabled, false);
  }, [editor, props.disabled]);
  React.useEffect(() => {
    if (!editor) return;
    current.current.onReady?.();
    const mention = () =>
      editor
        .chain()
        .focus("end")
        .insertContent({ type: "text", text: "@" })
        .run();
    const dom = editor.view.dom;
    dom.addEventListener("agent-os:insert-mention", mention);
    return () => dom.removeEventListener("agent-os:insert-mention", mention);
  }, [editor]);
  React.useEffect(() => {
    if (!editor) return;
    editor.view.dom.setAttribute("aria-label", props.placeholder);
    editor.view.dom.setAttribute("data-placeholder", props.placeholder);
    if (props.descriptionId) {
      editor.view.dom.setAttribute("aria-describedby", props.descriptionId);
    } else {
      editor.view.dom.removeAttribute("aria-describedby");
    }
    editor.view.dom.setAttribute("aria-expanded", String(Boolean(menu)));
    if (menu) {
      editor.view.dom.setAttribute("aria-controls", menuId);
      if (menu.items[index]) editor.view.dom.setAttribute("aria-activedescendant", `${menuId}-${index}`);
      else editor.view.dom.removeAttribute("aria-activedescendant");
    } else {
      editor.view.dom.removeAttribute("aria-controls");
      editor.view.dom.removeAttribute("aria-activedescendant");
    }
  }, [editor, props.placeholder, props.descriptionId, menu, menuId, index]);
  React.useEffect(() => {
    document
      .getElementById(`${menuId}-${index}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [index, menuId, menu]);

  const skillFilter = menu?.skillFilter;
  const skillSourceLabel = t(!skillFilter || skillFilter.origin === "all"
    ? "All skills"
    : COMPOSER_SKILL_ORIGIN_LABELS[skillFilter.origin]);
  return (
    <div
      ref={pickerRoot}
      className="relative"
      onBlurCapture={(event) => {
        if (isPickerTarget(event.relatedTarget)) return;
        // The source menu is portaled. Let its focus guards finish moving focus
        // before deciding whether the user has left the whole picker.
        requestAnimationFrame(() => {
          if (pickerRoot.current && !isPickerTarget(document.activeElement)) hideMenu();
        });
      }}
    >
      <ReferenceContext.Provider value={{ agents: props.agents, skills: props.skills ?? [] }}>
        <EditorContent editor={editor} />
      </ReferenceContext.Provider>
      {menu ? (
        <div
          className={styles.menu}
          data-composer-picker
        >
          {skillFilter ? (
            <div className={styles.filters}>
              <label className={styles.search}>
                <Search aria-hidden width={14} height={14} className={styles.icon} />
                <input
                  type="text"
                  role="combobox"
                  aria-label={t("Search skills")}
                  aria-autocomplete="list"
                  aria-expanded="true"
                  aria-controls={menuId}
                  aria-activedescendant={menu.items[index] ? `${menuId}-${index}` : undefined}
                  placeholder={t("Search skills")}
                  value={skillFilter.search}
                  onChange={(event) => filterSkills({ ...skillFilter, search: event.target.value })}
                  onKeyDown={(event) => {
                    if (editor && handleMenuKeyDown(editor, event.nativeEvent, false)) event.stopPropagation();
                  }}
                />
              </label>
              <DropdownMenu
                modal={false}
                onOpenChange={(open, details) => {
                  if (open) restoreSourceFilterFocus.current = false;
                  else if (details.reason === "escape-key" || details.reason === "item-press") {
                    restoreSourceFilterFocus.current = true;
                  }
                }}
                onOpenChangeComplete={(open) => {
                  if (!open && restoreSourceFilterFocus.current) {
                    sourceFilterTrigger.current?.focus({ preventScroll: true });
                    restoreSourceFilterFocus.current = false;
                  }
                }}
              >
                <DropdownMenuTrigger
                  ref={sourceFilterTrigger}
                  className={styles.sourceFilter}
                  aria-label={`${t("Skill source")}: ${skillSourceLabel}`}
                  onKeyDown={(event) => {
                    if (editor && event.key === "Escape" && event.currentTarget.getAttribute("aria-expanded") !== "true"
                      && handleMenuKeyDown(editor, event.nativeEvent)) event.stopPropagation();
                  }}
                >
                  <span>{skillSourceLabel}</span>
                  <ChevronDown aria-hidden width={14} height={14} className={styles.icon} />
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  ref={sourceFilterPopup}
                  align="end"
                  aria-label={t("Skill source")}
                  className="min-w-40 max-w-[calc(100vw-2rem)]"
                >
                  <DropdownMenuRadioGroup
                    value={skillFilter.origin}
                    onValueChange={(origin: ComposerSkillFilter["origin"]) => filterSkills({ ...skillFilter, origin })}
                  >
                    <DropdownMenuRadioItem value="all" closeOnClick className="py-2">
                      {t("All skills")}
                    </DropdownMenuRadioItem>
                    {Object.entries(COMPOSER_SKILL_ORIGIN_LABELS).map(([origin, label]) => (
                      <DropdownMenuRadioItem key={origin} value={origin} closeOnClick className="py-2">
                        {t(label)}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ) : null}
          <div id={menuId} className={styles.menuList} role="listbox" aria-label={t("Suggestions")}>
            {menu.items.map((item, i) => (
              <button
                key={item.id}
                id={`${menuId}-${i}`}
                type="button"
                role="option"
                aria-selected={i === index}
                data-active={i === index}
                className={styles.row}
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => {
                  if (editor) choose(editor, item);
                }}
                tabIndex={-1}
                onMouseEnter={() => {
                  indexRef.current = i;
                  setIndex(i);
                }}
              >
                <ComposerReferenceIcon kind={item.kind} className={styles.icon} />
                <span className={styles.rowText} title={item.sourceLabel ? item.description : undefined}>
                  <span className={styles.rowName}>
                    {item.label}
                    {item.hint ? <span className={styles.hint}> {item.hint}</span> : null}
                  </span>
                  {item.description ? <span className={styles.description}>{item.description}</span> : null}
                </span>
                <span className={styles.kind} data-skill-origin={item.skillOrigin}>
                  {item.sourceLabel ?? t(item.kind === "skill" ? COMPOSER_SKILL_ORIGIN_LABELS[item.skillOrigin ?? "unknown"] : item.kind === "agent" ? "Agent" : item.kind === "command" ? "Command" : "File")}
                </span>
              </button>
            ))}
          </div>
          {menu.items.length === 0 ? <p className={styles.empty} role="status">{t("No skills match your search.")}</p> : null}
        </div>
      ) : null}
    </div>
  );
});
