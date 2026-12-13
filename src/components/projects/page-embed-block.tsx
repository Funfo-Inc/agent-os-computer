"use client";

import * as React from "react";
import { BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { parseHtmlEmbed, parseVideoEmbed, withHtmlEmbedHeight, withHtmlEmbedTheme } from "./page-embeds";
import { DriveVideoPlayer } from "./page-video-player";
import { projectImageSrc } from "./project-markdown";
import { ProjectDbTableView } from "./project-db-table-view";
import { ProjectHtmlEmbed } from "./project-html-embed";
import { createImageRowBlock } from "./page-image-row-block";
import { createPageFigureBlock } from "./page-figure-block";

export const PageEmbedContext = React.createContext({ projectId: "", editable: false });

const pageEmbed = createReactBlockSpec({
  type: "pageEmbed",
  propSchema: { href: { default: "" }, label: { default: "" } },
  content: "none",
}, {
  meta: { isolating: true },
  render: function Embed({ block, editor }) {
    const { projectId, editable } = React.useContext(PageEmbedContext);
    const { href, label } = block.props;
    const html = parseHtmlEmbed(href);
    const video = parseVideoEmbed(href);
    const workspaceSlug = useWorkspaceSlug();
    return <div contentEditable={false} className="w-full min-w-0 py-2" data-page-embed="">
      {href.startsWith("table:") ? <ProjectDbTableView
        embedded projectId={projectId} tableId={href.slice(6)} canWrite={editable}
      /> : html ? <ProjectHtmlEmbed
        projectId={projectId} label={label} {...html}
        onHeightChange={editable ? height => editor.updateBlock(block, { props: { href: withHtmlEmbedHeight(href, height) } }) : undefined}
        onThemeChange={editable ? theme => editor.updateBlock(block, { props: { href: withHtmlEmbedTheme(href, theme) } }) : undefined}
      /> : video ? <DriveVideoPlayer
        objectId={video.objectId} label={label}
        poster={video.poster ? projectImageSrc(projectId, video.poster, workspaceSlug) : undefined}
      /> : <a href={href}>{label}</a>}
    </div>;
  },
  toExternalHTML: ({ block }) => <p><a href={block.props.href}>{block.props.label}</a></p>,
});

// BlockNote's palette plus project embeds and a row of images side by side
// (page-image-row-block.tsx), which saves as one Markdown line of images.
export const pageEditorSchema = BlockNoteSchema.create({
  blockSpecs: { ...defaultBlockSpecs, pageEmbed: pageEmbed(), imageRow: createImageRowBlock(), pageFigure: createPageFigureBlock() },
});
export type PageEditor = typeof pageEditorSchema.BlockNoteEditor;
export type PageBlock = typeof pageEditorSchema.PartialBlock;
