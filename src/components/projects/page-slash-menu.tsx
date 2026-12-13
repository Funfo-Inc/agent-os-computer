"use client";

import * as React from "react";
import type { PageEditor } from "./page-embed-block";
import { filterSuggestionItems, insertOrUpdateBlockForSlashMenu } from "@blocknote/core/extensions";
import {
  getDefaultReactSlashMenuItems,
  SuggestionMenuController,
  type DefaultReactSuggestionItem,
} from "@blocknote/react";

import { AssetsIcon, TablesIcon } from "@/components/icons/emblems";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";

import { appEmbedTarget, embedLabel, inferAppTables } from "./page-embeds";
import { useDbTables, useProjectAssets } from "./project-hooks";
import { imageRowSlashItem } from "./page-image-row-block";
import { assetDisplayName } from "./project-identity";

/** Most recently changed first — what someone just built is what they embed. */
function byRecent<T extends { updated_at?: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""));
}

/** Insert a live embed, then move the cursor to a text block after it. */
function insertEmbedLine(editor: PageEditor, label: string, href: string): string {
  return editor.transact(() => {
    const block = insertOrUpdateBlockForSlashMenu(editor, {
      type: "pageEmbed",
      props: { href, label },
    });
    const next = editor.getNextBlock(block) ?? editor.insertBlocks([{ type: "paragraph" }], block, "after")[0];
    if (next) editor.setTextCursorPosition(next, "start");
    return block.id;
  });
}

/**
 * The page editor's slash menu (also what the side menu's "+" opens): BlockNote's
 * own blocks, plus this Project's Tables and apps, inserted as the same
 * `table:` / `html:` link lines an agent writes (page-embeds.ts). They appear before
 * the standard blocks so existing Project content is easiest to reach.
 */
export function PageSlashMenu({ editor, projectId }: {
  editor: PageEditor;
  projectId: string;
}): React.ReactElement {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const { tables } = useDbTables(projectId);
  const { assets } = useProjectAssets(projectId);

  // A data-fed app shows its loading state until the Page feeds it rows, and
  // the Page only feeds the Tables its embed names. Insert first so the line
  // lands where the slash was, then subscribe it to the Tables its source
  // reads — kept out of the undo history, so one undo removes the whole embed.
  const subscribeApp = React.useCallback(async (blockId: string, path: string, href: string) => {
    if (tables.length === 0) return;
    let source: string;
    try {
      const encoded = path.split("/").map(encodeURIComponent).join("/");
      const res = await apiFetch(`/api/projects/${encodeURIComponent(projectId)}/assets/${encoded}`);
      if (!res.ok) return;
      source = await res.text();
    } catch {
      return; // the embed works unsubscribed; an agent can still add tables
    }
    const subscribed = appEmbedTarget(path, inferAppTables(source, tables.map((table) => table.id)));
    const block = editor.getBlock(blockId);
    if (!subscribed || subscribed === href || block?.type !== "pageEmbed" || block.props.href !== href) return;
    editor.transact((tr) => {
      tr.setMeta("addToHistory", false);
      editor.updateBlock(block, { props: { href: subscribed } });
    });
  }, [apiFetch, editor, projectId, tables]);

  const getItems = React.useCallback(async (query: string): Promise<DefaultReactSuggestionItem[]> => {
    const tableGroup = t("Project tables");
    const appGroup = t("Project dashboards");
    const tableItems = byRecent(tables).map((table): DefaultReactSuggestionItem => {
      const label = embedLabel(table.title) || table.id;
      return {
        title: label,
        subtext: table.row_count === undefined ? undefined : t("{count} rows", { count: table.row_count }),
        aliases: [table.id, "table", "database", t("Table")],
        group: tableGroup,
        icon: <TablesIcon className="size-[18px]" />,
        onItemClick: () => {
          insertEmbedLine(editor, label, `table:${table.id}`);
        },
      };
    });
    const appItems = byRecent(assets).flatMap((asset): DefaultReactSuggestionItem[] => {
      const href = appEmbedTarget(asset.path);
      if (!href) return [];
      const label = embedLabel(assetDisplayName(asset.path)) || asset.path;
      return [{
        title: label,
        subtext: asset.path,
        aliases: [asset.path, "dashboard", "widget", "app", "html", t("Dashboard")],
        group: appGroup,
        icon: <AssetsIcon className="size-[18px]" />,
        onItemClick: () => {
          void subscribeApp(insertEmbedLine(editor, label, href), asset.path, href);
        },
      }];
    });
    const defaults = getDefaultReactSlashMenuItems(editor);
    // "Image row" right after BlockNote's own Image (page-image-row-block.tsx).
    const image = editor.dictionary.slash_menu.image;
    const at = defaults.findIndex((item) => item.title === image.title);
    defaults.splice(at < 0 ? defaults.length : at + 1, 0, imageRowSlashItem(editor, t, image.group));
    return filterSuggestionItems(
      [...tableItems, ...appItems, ...defaults],
      query,
    );
  }, [assets, editor, subscribeApp, t, tables]);

  return <SuggestionMenuController triggerCharacter="/" getItems={getItems} />;
}
