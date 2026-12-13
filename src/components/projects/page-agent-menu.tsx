"use client";

import * as React from "react";
import type { PageEditor } from "./page-embed-block";
import { filterSuggestionItems, type SuggestionMenuOptions } from "@blocknote/core/extensions";
import { SuggestionMenuController, type DefaultReactSuggestionItem, type SuggestionMenuProps } from "@blocknote/react";
import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import type { SelectionAgent, SelectionPosition } from "@/lib/discussion/selection-quotes";
import { useT } from "@/lib/i18n";
import { useProjectMentionables } from "./discussion-hooks";
import { splitDockRoster } from "./discussion-dock-roster";
import type { PageFormat } from "./page-format";
import { readSelectionPosition } from "./selection-position";

export type PageSectionRequest = (text: string, position: SelectionPosition | undefined, agent: SelectionAgent) => void;

// Only an empty paragraph starts a new section. Ordinary @ text (including
// email addresses), code blocks, table cells and existing prose stay literal.
const onEmptyLine: NonNullable<SuggestionMenuOptions["shouldOpen"]> = tr =>
  tr.selection.empty && tr.selection.$from.parent.type.name === "paragraph" && tr.selection.$from.parent.content.size === 0;

/** Shares BlockNote's slash-menu navigation, filtering and positioning while
 * keeping the request itself in the page's existing discussion dock. */
export function PageAgentMenu({ editor, projectId, format, onRequest }: {
  editor: PageEditor;
  projectId: string;
  format: PageFormat;
  onRequest: PageSectionRequest;
}) {
  const t = useT();
  const { mentionables, loading } = useProjectMentionables(projectId);
  const getItems = React.useCallback(async (query: string): Promise<DefaultReactSuggestionItem[]> => {
    const { managers, others } = splitDockRoster(mentionables.agents);
    return filterSuggestionItems([...managers, ...others].map(agent => ({
      title: agent.name || agent.slug,
      aliases: [agent.slug],
      icon: <AgentAvatar slug={agent.slug} name={agent.name} px={24} className="size-6" />,
      onItemClick: () => {
        // The controller removes @ and the search query before calling us.
        // Capture both sides so a blank line between sections is unambiguous.
        const { doc, selection } = editor.prosemirrorState;
        const before = doc.textBetween(Math.max(0, selection.from - 1200), selection.from, "\n").trim();
        const after = doc.textBetween(selection.to, Math.min(doc.content.size, selection.to + 1200), "\n").trim();
        const text = [
          t("Create a new section here."),
          before ? t("Preceding text:\n{content}", { content: before }) : t("At the start of the page."),
          after ? t("Following text:\n{content}", { content: after }) : t("At the end of the page."),
        ].join("\n\n");
        const blockId = editor.getTextCursorPosition().block.id;
        const block = editor.domElement?.querySelector(`[data-id="${CSS.escape(blockId)}"] .bn-block-content`);
        const root = editor.domElement?.closest<HTMLElement>("[data-page-editor-format]");
        let position: SelectionPosition | undefined;
        if (block && root) {
          const range = document.createRange();
          range.selectNode(block);
          position = readSelectionPosition(range, root, format);
        }
        onRequest(text, position, { slug: agent.slug, name: agent.name || agent.slug });
      },
    })), query);
  }, [editor, format, mentionables.agents, onRequest, t]);
  const Menu = React.useCallback((props: SuggestionMenuProps<DefaultReactSuggestionItem>) => (
    <div id="bn-suggestion-menu" role="listbox" aria-label={t("Ask an agent to create a section")}
      className="max-h-[inherit] w-72 max-w-[calc(100vw-24px)] overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md">
      <div className="px-2 py-1.5 text-[11px] text-muted-foreground">{t("Ask an agent to create a section")}</div>
      {props.items.map((item, index) => <button key={item.aliases?.[0] ?? item.title} type="button" role="option"
        id={`bn-suggestion-menu-item-${index}`} aria-selected={index === props.selectedIndex}
        className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-accent aria-selected:bg-accent"
        onClick={() => props.onItemClick?.(item)}>
        {item.icon}<span className="truncate">{item.title}</span>
      </button>)}
      {!props.items.length && <p role="status" className="px-2 py-2 text-xs text-muted-foreground">{loading || props.loadingState !== "loaded" ? t("Loading…") : t("No matching agents")}</p>}
    </div>
  ), [loading, t]);

  return <SuggestionMenuController triggerCharacter="@" shouldOpen={onEmptyLine} getItems={getItems} suggestionMenuComponent={Menu} />;
}
