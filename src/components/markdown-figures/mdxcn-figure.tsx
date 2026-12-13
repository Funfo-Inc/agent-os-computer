"use client";

import * as React from "react";
import { MDXCN_COMPONENTS } from "./mdxcn-components";
import { GraphBody, GraphProse } from "./vendor/graph-frame/graph-frame";
import { figureText, type FigureNode, type MarkdownFigureData } from "./parse-figure";

/** Real host elements let mdxcn read Markdown as data. No component evaluator,
 * HTML parser, arbitrary attributes, or user-controlled React props. */
function elements(nodes: FigureNode[]): React.ReactNode[] {
  return nodes.map((node, key): React.ReactNode => {
    const children = elements(node.children ?? []);
    switch (node.type) {
      case "text": return node.value;
      case "strong": return <strong key={key}>{children}</strong>;
      case "emphasis": return <em key={key}>{children}</em>;
      case "delete": return <del key={key}>{children}</del>;
      case "inlineCode": return <code key={key}>{node.value}</code>;
      case "code": return <pre key={key}><code className={node.lang ? `language-${node.lang}` : undefined}>{node.value}</code></pre>;
      case "break": return <br key={key} />;
      case "thematicBreak": return <hr key={key} />;
      case "paragraph": return <p key={key}>{children}</p>;
      case "heading": return React.createElement(`h${node.depth}`, { key }, children);
      case "blockquote": return <blockquote key={key}>{children}</blockquote>;
      case "list": return node.ordered ? <ol key={key} start={node.start}>{children}</ol> : <ul key={key}>{children}</ul>;
      case "listItem": return <li key={key}>{typeof node.checked === "boolean" && <input type="checkbox" checked={node.checked} disabled readOnly />}{children}</li>;
      case "link": {
        const href = /^(https?:\/\/|mailto:)[^\s\u0000-\u001f]+$/i.test(node.url ?? "") ? node.url : undefined;
        return href ? <a key={key} href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <React.Fragment key={key}>{children}</React.Fragment>;
      }
      case "table": {
        const rows = node.children ?? [];
        return <table key={key}><thead><tr>{rows[0]?.children?.map((cell, col) => <th key={col} style={{ textAlign: node.align?.[col] ?? undefined }}>{elements(cell.children ?? [])}</th>)}</tr></thead><tbody>{rows.slice(1).map((row, index) => <tr key={index}>{row.children?.map((cell, col) => <td key={col}>{elements(cell.children ?? [])}</td>)}</tr>)}</tbody></table>;
      }
      default: return null;
    }
  });
}

export function MdxcnFigure({ figure }: { figure: MarkdownFigureData }) {
  const Component = MDXCN_COMPONENTS[figure.kind] as React.ComponentType<Record<string, unknown>>;
  const separateNotes = ["check", "table", "compare", "score"].includes(figure.kind);
  const content = elements(separateNotes ? figure.body.slice(0, 1) : figure.body);
  const selectedColumn = figure.kind === "compare" ? figure.body[0]?.children?.[0]?.children?.slice(1).find(cell => cell.children?.[0]?.type === "strong") : undefined;
  return <div className="mdxcn-figure" data-figure={figure.kind}>
    <Component {...(selectedColumn ? { accent: figureText(selectedColumn) } : {})} {...figure.options} title={figure.title || undefined}>
      {figure.kind === "frame" ? <GraphBody><GraphProse>{content}</GraphProse></GraphBody> : content}
    </Component>
    {separateNotes && figure.body.length > 1 && <div className="mdxcn-notes">{elements(figure.body.slice(1))}</div>}
  </div>;
}
