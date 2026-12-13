import { Children, type ComponentPropsWithoutRef } from "react";

/** Leave rich cell content intact; only plain numbers (including numeric IDs)
 * get monospace. Authors can use inline code for other identifiers. */
export function MarkdownTableCell({
  children,
  node: _node,
  ...props
}: ComponentPropsWithoutRef<"td"> & { node?: unknown }) {
  void _node; // The Markdown AST node is not a DOM attribute.
  const parts = Children.toArray(children);
  const numeric = parts.every((part) => typeof part === "string" || typeof part === "number")
    && /^[+−-]?(?:[$€£¥￥]\s*)?\d[\d,.\s]*(?:[%％])?$/.test(parts.join("").trim());

  return (
    <td {...props} data-streamdown="table-cell" data-agent-os-numeric={numeric || undefined}>
      {children}
    </td>
  );
}
