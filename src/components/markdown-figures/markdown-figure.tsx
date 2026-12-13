import * as React from "react";
import type { ExtraProps } from "react-markdown";
import { useT } from "@/lib/i18n";
import { MdxcnFigure } from "./mdxcn-figure";

import {
  decisionState, figureText, parseMarkdownFigure,
  type FigureNode, type MarkdownFigureData,
} from "./parse-figure";

/** Figures only link to public web/email targets, including on published Pages. */
function safeFigureHref(href: string): string | undefined {
  return /^(https?:\/\/|mailto:)[^\s\u0000-\u001f]+$/i.test(href) ? href : undefined;
}

function Inline({ nodes = [] }: { nodes?: FigureNode[] }) {
  return <>{nodes.map((node, i) => {
    const children = <Inline nodes={node.children} />;
    switch (node.type) {
      case "strong": return <strong key={i}>{children}</strong>;
      case "emphasis": return <em key={i}>{children}</em>;
      case "delete": return <del key={i}>{children}</del>;
      case "inlineCode": return <code key={i}>{node.value}</code>;
      case "break": return <br key={i} />;
      case "link": {
        const href = safeFigureHref(node.url ?? "");
        return href ? <a key={i} href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <React.Fragment key={i}>{children}</React.Fragment>;
      }
      default: return <React.Fragment key={i}>{node.value}</React.Fragment>;
    }
  })}</>;
}

function FigureList({ node, checklist }: { node: FigureNode; checklist: boolean }) {
  const t = useT();
  return <ul className="md-figure-list">{node.children?.map((item, i) => {
    const state = checklist ? (item.checked ? "done" : "pending") : decisionState(item);
    return <li key={i} data-state={state}>
      {checklist ? <input type="checkbox" checked={Boolean(item.checked)} disabled aria-label={figureText(item.children![0])} /> :
        <span className="md-figure-mark" role="img" aria-label={t(state === "selected" ? "Selected" : state === "rejected" ? "Not selected" : "Undecided")}>{state === "selected" ? "●" : state === "rejected" ? "×" : "○"}</span>}
      <div className="md-figure-item">{item.children?.map((child, j) => child.type === "list" ?
        <FigureList key={j} node={child} checklist /> : <p key={j}><Inline nodes={child.children} /></p>,
      )}</div>
    </li>;
  })}</ul>;
}

function FigureTable({ node, compare }: { node: FigureNode; compare: boolean }) {
  const [header, ...rows] = node.children!;
  const selected = compare ? header.children!.findIndex((cell, i) => i > 0 && cell.children?.[0]?.type === "strong") : -1;
  const align = (cell: FigureNode, i: number) => node.align?.[i] ?? (i > 0 && /^[¥￥$€£+−\-\d.,%/\s]+(?:円|件|人|日)?$/.test(figureText(cell)) ? "right" : "left");
  return <div className="md-figure-table-scroll" tabIndex={0}>
    <table>
      <thead><tr>{header.children!.map((cell, i) => <th scope="col" key={i} data-selected={i === selected || undefined} style={{ textAlign: align(cell, i) }}><Inline nodes={cell.children} /></th>)}</tr></thead>
      <tbody>{rows.map((row, r) => <tr key={r}>{row.children!.map((cell, c) => {
        const raw = figureText(cell).trim();
        const yes = compare && /^(yes|true|はい|支持|対応|✓)$/i.test(raw);
        const no = compare && /^(no|false|いいえ|不支持|非対応|✗)$/i.test(raw);
        const value = yes || no ? <span className={yes ? "md-figure-yes" : "md-figure-no"}><span aria-hidden="true">{yes ? "✓" : "—"}</span><span className="md-figure-sr">{raw}</span></span> : <Inline nodes={cell.children} />;
        return c === 0 ? <th scope="row" key={c}>{value}</th> : <td key={c} data-selected={c === selected || undefined} style={{ textAlign: align(cell, c) }}>{value}</td>;
      })}</tr>)}</tbody>
    </table>
  </div>;
}

export function MarkdownFigure({ figure }: { figure: MarkdownFigureData }) {
  const id = React.useId();
  if (figure.upstream) return <MdxcnFigure figure={figure} />;
  const { kind, title, body, scores } = figure;
  return <figure className="md-figure" data-figure={kind} aria-labelledby={title ? id : undefined}>
    {title && <figcaption id={id}><span>{title}</span></figcaption>}
    {kind === "decision" || kind === "check" ? <FigureList node={body[0]} checklist={kind === "check"} /> :
      kind === "score" ? <ul className="md-figure-scores">{scores!.map((row, i) => <li key={i} data-accent={row.accent || undefined}>
        <span className="md-figure-score-label">{row.label}</span>
        <span className="md-figure-dots" aria-hidden="true">{Array.from({ length: row.max }, (_, dot) => <span key={dot} data-fill={row.value >= dot + 1 ? "full" : row.value > dot ? "half" : "empty"} />)}</span>
        <span className="md-figure-score-value">{row.value}<span>/{row.max}</span></span>
      </li>)}</ul> : <FigureTable node={body[0]} compare={kind === "compare"} />}
    {body.slice(1).map((note, i) => <p className="md-figure-note" key={i}><Inline nodes={note.children} /></p>)}
  </figure>;
}

/** Override the pre, not code, so figures never sit inside a preformatted box. */
export function MarkdownFigurePre({ children, node, ...props }: React.ComponentProps<"pre"> & ExtraProps) {
  // Parser metadata is not a DOM attribute.
  void node;
  const code = React.Children.toArray(children)[0];
  if (React.isValidElement<{ className?: string; children?: React.ReactNode }>(code)) {
    const language = /^language-(\S+)$/.exec(code.props.className ?? "")?.[1];
    const source = code.props.children;
    const figure = language && typeof source === "string" ? parseMarkdownFigure(language, source) : null;
    if (figure) return <MarkdownFigure figure={figure} />;
  }
  return <pre {...props}>{children}</pre>;
}
