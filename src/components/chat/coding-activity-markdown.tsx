"use client";

// What a coding CLI (Claude Code, Codex) writes, drawn as the markdown it is:
// headings, lists, code, and tables that scroll sideways, the same way the
// agent's own replies are drawn. Its links name files on another machine more
// often than not, so only absolute http(s) links stay links; any other link,
// and every image, keeps its text.

import * as React from "react";
import { harden } from "rehype-harden";
import { defaultRehypePlugins, Streamdown, type StreamdownProps } from "streamdown";

import { frontDoorLink } from "@/lib/local-edition";
import { cn } from "@/lib/utils";

/** Module-level: streamdown memoizes each block on the array's identity. */
const REHYPE_PLUGINS = Object.values({
  ...defaultRehypePlugins,
  harden: [
    harden,
    {
      // A list of specific prefixes would need a base address, and a relative
      // path resolved against it would pass as a link: the anchor below decides.
      allowedLinkPrefixes: ["*"],
      allowedImagePrefixes: [],
      allowDataImages: false,
      linkBlockPolicy: "text-only",
      imageBlockPolicy: "text-only",
    },
  ] satisfies [typeof harden, Parameters<typeof harden>[0]],
});

type HeadingTag = "h1" | "h2" | "h3" | "h4" | "h5" | "h6";

/** Headings at the card's scale: a report's "## Summary" is a label here, not a page title. */
function heading(Tag: HeadingTag, className: string) {
  function Heading({ node: _node, className: _className, ...props }: React.ComponentProps<HeadingTag> & { node?: unknown }) {
    return <Tag {...props} className={cn("font-semibold text-foreground first:mt-0", className)} />;
  }
  Heading.displayName = `CodingMarkdown.${Tag}`;
  return Heading;
}

function Anchor({ node: _node, href, children, className: _className, ...props }: React.ComponentProps<"a"> & { node?: unknown }) {
  if (!href || !/^https?:\/\//i.test(href)) return <span>{children}</span>;
  return (
    <a {...props} href={frontDoorLink(href)} target="_blank" rel="noopener noreferrer nofollow" className="font-medium text-primary underline underline-offset-2 [overflow-wrap:anywhere]">
      {children}
    </a>
  );
}

const COMPONENTS: StreamdownProps["components"] = {
  a: Anchor,
  h1: heading("h1", "mt-5 mb-2 text-base"),
  h2: heading("h2", "mt-5 mb-2 text-[0.9375rem]"),
  h3: heading("h3", "mt-4 mb-1.5 text-sm"),
  h4: heading("h4", "mt-4 mb-1.5 text-sm"),
  h5: heading("h5", "mt-3 mb-1 text-sm"),
  h6: heading("h6", "mt-3 mb-1 text-sm"),
};

export function CodingActivityMarkdown({ text, className }: { text: string; className?: string }) {
  return (
    <Streamdown
      // The assistant body's type and table styles (globals.css, markdown-tables.css).
      className={cn("agent-os-copilot-assistant-body min-w-0", className)}
      rehypePlugins={REHYPE_PLUGINS}
      components={COMPONENTS}
      controls={{ table: true, code: true, mermaid: false }}
    >
      {text}
    </Streamdown>
  );
}
