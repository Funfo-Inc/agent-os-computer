"use client";

import * as React from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

/**
 * What a person wrote in chat, rendered as Markdown inside their bubble: a
 * pasted list, a table, a code block or a link reads the way the agent's
 * replies do. Same rules as a person's post in an HQ group: GitHub-flavored
 * Markdown, and every new line they typed (Shift+Enter) stays a new line.
 * Raw HTML shows as the text it is, and a picture's Markdown becomes a link
 * to it rather than loading it into the bubble.
 *
 * A file chip (a `📎 name` the message box wrote) sits inside the text, so
 * its place goes through the Markdown as a slot: two private-use characters
 * around its index, which nobody types and Markdown leaves alone. A rehype
 * step turns each slot into an element, and the element renders the chip.
 */

export type UserMarkdownSegment =
  | { kind: "text"; text: string }
  | { kind: "chip"; chip: React.ReactNode };

const SLOT_OPEN = String.fromCharCode(0xe000);
const SLOT_CLOSE = String.fromCharCode(0xe001);
const SLOT_PATTERN = new RegExp(`${SLOT_OPEN}(\\d+)${SLOT_CLOSE}`, "g");
const SLOT_PROPERTY = "dataAgentOsChipSlot";
const SLOT_ATTRIBUTE = "data-agent-os-chip-slot";

/** The Markdown source, with each chip replaced by its slot. */
export function userMarkdownSource(segments: readonly UserMarkdownSegment[]): {
  source: string;
  chips: React.ReactNode[];
} {
  let source = "";
  const chips: React.ReactNode[] = [];
  for (const segment of segments) {
    if (segment.kind === "text") {
      source += segment.text;
    } else {
      source += `${SLOT_OPEN}${chips.length}${SLOT_CLOSE}`;
      chips.push(segment.chip);
    }
  }
  return { source, chips };
}

type HastNode = {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

function splitSlots(node: HastNode): void {
  if (!node.children) return;
  const children: HastNode[] = [];
  for (const child of node.children) {
    const value = child.type === "text" ? child.value ?? "" : "";
    if (!value.includes(SLOT_OPEN)) {
      splitSlots(child);
      children.push(child);
      continue;
    }
    let last = 0;
    for (const match of value.matchAll(SLOT_PATTERN)) {
      const index = match.index ?? 0;
      if (index > last) children.push({ type: "text", value: value.slice(last, index) });
      children.push({
        type: "element",
        tagName: "span",
        properties: { [SLOT_PROPERTY]: match[1] },
        children: [],
      });
      last = index + match[0].length;
    }
    if (last < value.length) children.push({ type: "text", value: value.slice(last) });
  }
  node.children = children;
}

function rehypeChipSlots() {
  return (tree: HastNode) => splitSlots(tree);
}

const ChipSlotsContext = React.createContext<readonly React.ReactNode[]>([]);

function ChipSlot({ index }: { index: number }) {
  const chips = React.useContext(ChipSlotsContext);
  return <>{chips[index] ?? null}</>;
}

const REMARK_PLUGINS = [remarkGfm, remarkBreaks];
const REHYPE_PLUGINS = [rehypeChipSlots];

// Compact, at the bubble's own text size: a message is a few lines, not a
// document, so headings stay close to the body and blocks sit tight.
const COMPONENTS: Components = {
  span: ({ node: _node, ...props }) => {
    const slot = (props as Record<string, unknown>)[SLOT_ATTRIBUTE];
    if (typeof slot === "string") return <ChipSlot index={Number(slot)} />;
    return <span {...props} />;
  },
  p: ({ node: _node, ...props }) => <p {...props} className="my-1.5 first:mt-0 last:mb-0" />,
  h1: ({ node: _node, ...props }) => (
    <h1 {...props} className="mt-3 mb-1 text-[1.0625rem] font-semibold leading-snug first:mt-0" />
  ),
  h2: ({ node: _node, ...props }) => (
    <h2 {...props} className="mt-3 mb-1 text-[1rem] font-semibold leading-snug first:mt-0" />
  ),
  h3: ({ node: _node, ...props }) => <h3 {...props} className="mt-2 mb-1 font-semibold first:mt-0" />,
  h4: ({ node: _node, ...props }) => <h4 {...props} className="mt-2 mb-1 font-semibold first:mt-0" />,
  h5: ({ node: _node, ...props }) => <h5 {...props} className="mt-2 mb-1 font-semibold first:mt-0" />,
  h6: ({ node: _node, ...props }) => <h6 {...props} className="mt-2 mb-1 font-semibold first:mt-0" />,
  ul: ({ node: _node, ...props }) => (
    <ul {...props} className="my-1.5 list-disc space-y-0.5 pl-5 first:mt-0 last:mb-0" />
  ),
  ol: ({ node: _node, ...props }) => (
    <ol {...props} className="my-1.5 list-decimal space-y-0.5 pl-5 first:mt-0 last:mb-0" />
  ),
  li: ({ node: _node, ...props }) => <li {...props} className="pl-0.5" />,
  blockquote: ({ node: _node, ...props }) => (
    <blockquote
      {...props}
      className="my-1.5 border-l-2 border-foreground/20 pl-3 text-muted-foreground first:mt-0 last:mb-0"
    />
  ),
  a: ({ node: _node, href, ...props }) => (
    <a
      {...props}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-primary underline underline-offset-2 hover:opacity-80"
    />
  ),
  // The picture is the sender's to show, not ours to fetch into everyone's
  // view of the chat: a link to it, named by its alt text.
  img: ({ node: _node, src, alt }) =>
    typeof src === "string" && src ? (
      <a
        href={src}
        target="_blank"
        rel="noopener noreferrer"
        className="text-primary underline underline-offset-2 hover:opacity-80"
      >
        {alt || src}
      </a>
    ) : (
      <>{alt ?? ""}</>
    ),
  code: ({ node: _node, className, ...props }) =>
    className?.startsWith("language-") ? (
      <code {...props} className={className} />
    ) : (
      <code
        {...props}
        className="rounded bg-foreground/[0.07] px-1 py-0.5 font-mono text-[0.85em]"
      />
    ),
  pre: ({ node: _node, ...props }) => (
    <pre
      {...props}
      className="my-1.5 overflow-x-auto rounded-lg bg-foreground/[0.06] px-2.5 py-2 font-mono text-[0.8125rem] leading-relaxed whitespace-pre first:mt-0 last:mb-0"
    />
  ),
  table: ({ node: _node, ...props }) => (
    <div className="my-1.5 overflow-x-auto first:mt-0 last:mb-0">
      <table {...props} className="w-full border-collapse text-[0.8125rem]" />
    </div>
  ),
  th: ({ node: _node, ...props }) => (
    <th {...props} className="border-b border-foreground/15 px-2 py-1 text-left font-medium" />
  ),
  td: ({ node: _node, ...props }) => <td {...props} className="border-b border-foreground/10 px-2 py-1" />,
  hr: ({ node: _node, ...props }) => <hr {...props} className="my-2 border-foreground/15" />,
};

export function UserMessageMarkdown({ segments }: { segments: readonly UserMarkdownSegment[] }) {
  const { source, chips } = userMarkdownSource(segments);
  // Parsed again only when the text changes. The chips change identity with
  // every transcript update (the thread's file list is rebuilt), so they
  // reach their slots through context instead of re-parsing the message.
  const tree = React.useMemo(
    () => (
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        components={COMPONENTS}
      >
        {source}
      </ReactMarkdown>
    ),
    [source],
  );
  return (
    <div className="agent-os-user-markdown not-prose">
      <ChipSlotsContext.Provider value={chips}>{tree}</ChipSlotsContext.Provider>
    </div>
  );
}
