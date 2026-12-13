"use client";

import * as React from "react";
import { Block } from "streamdown";
import { MarkdownFigure } from "@/components/markdown-figures/markdown-figure";
import { parseClosedFigureFence } from "@/components/markdown-figures/parse-figure";

/** Intercept only complete, valid figures. Every other block goes through
 * Streamdown unchanged, including our file links and inline-code overrides. */
export function ChatMarkdownFigureBlock(props: React.ComponentProps<typeof Block>) {
  const figure = React.useMemo(() => parseClosedFigureFence(props.content), [props.content]);
  return figure ? <MarkdownFigure figure={figure} /> : <Block {...props} />;
}
