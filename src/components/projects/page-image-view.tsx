import * as React from "react";
import type { Components } from "react-markdown";

import { isImageRowNode } from "./page-image-layout";

/**
 * The read-side half of page-image-layout.ts: what every Page renderer (the
 * view, its paper/PDF form, slides, a public link) adds to its Markdown
 * components so a sized image keeps its width and a line of images lays out as
 * a row. The look itself is page-images.css, imported by each renderer — not
 * here, because the node test runner loads this module and cannot parse CSS.
 */

/** Attributes for an `<img>` whose src carried `#width=`. */
export function pageImageWidthProps(width: number | null): {
  "data-page-image-width"?: "";
  style?: React.CSSProperties;
} {
  if (!width) return {};
  return { "data-page-image-width": "", style: { "--page-image-width": `${width}px` } as React.CSSProperties };
}

type ParagraphComponent = NonNullable<Components["p"]>;

/** A `p` override: a paragraph of only images becomes a row; anything else
 * renders through `Base` (the surface's own paragraph) unchanged. */
export function pageParagraph(Base?: Components["p"]): ParagraphComponent {
  return function PageParagraph(props) {
    if (isImageRowNode(props.node)) return <div className="page-image-row">{props.children}</div>;
    if (typeof Base === "function") return <Base {...props} />;
    const { node: _node, ...rest } = props;
    return <p {...rest} />;
  };
}
