"use client";

import * as React from "react";
import { createReactBlockSpec } from "@blocknote/react";
import { MarkdownFigure } from "@/components/markdown-figures/markdown-figure";
import { parseMarkdownFigure } from "@/components/markdown-figures/parse-figure";
import { useT } from "@/lib/i18n";

export const createPageFigureBlock = createReactBlockSpec({
  type: "pageFigure",
  propSchema: { language: { default: "" }, source: { default: "" } },
  content: "none",
}, {
  meta: { isolating: true },
  render: function FigureBlock({ block, editor }) {
    const t = useT();
    const { language, source } = block.props;
    const [editing, setEditing] = React.useState(false);
    const [draft, setDraft] = React.useState(source);
    const button = React.useRef<HTMLButtonElement>(null);
    const figure = React.useMemo(() => parseMarkdownFigure(language, source), [language, source]);
    const finish = () => { setEditing(false); button.current?.focus(); };
    return <div className="w-full min-w-0" contentEditable={false}>
      {figure ? <MarkdownFigure figure={figure} /> : <pre className="overflow-auto rounded bg-muted p-3 text-xs"><code>{source}</code></pre>}
      {editor.isEditable && <div className="mb-3">
        <button type="button" ref={button} className="text-xs text-muted-foreground underline underline-offset-4" aria-expanded={editing}
          onClick={() => { if (editing) finish(); else { setDraft(source); setEditing(true); } }}>{t("Edit figure")}</button>
        {editing && <div className="mt-3 space-y-3 rounded-md border p-3" onKeyDown={event => {
          if (event.key === "Escape") { event.stopPropagation(); finish(); }
        }}>
          <label className="block text-xs font-medium">{t("Figure Markdown")}
            <textarea className="mt-2 block min-h-48 w-full resize-y rounded border bg-background p-3 font-mono text-xs leading-relaxed"
              value={draft} onChange={event => setDraft(event.target.value)} spellCheck={false} />
          </label>
          {!parseMarkdownFigure(language, draft) && <p className="text-xs text-muted-foreground">{t("This figure will appear as code until its Markdown is valid.")}</p>}
          <div className="flex gap-3">
            <button type="button" className="rounded bg-primary px-3 py-1.5 text-xs text-primary-foreground" onClick={() => {
              editor.updateBlock(block, { props: { source: draft } }); finish();
            }}>{t("Apply")}</button>
            <button type="button" className="px-3 py-1.5 text-xs" onClick={finish}>{t("Cancel")}</button>
          </div>
        </div>}
      </div>}
    </div>;
  },
  toExternalHTML: ({ block }) => <pre><code className={`language-${block.props.language}`}>{block.props.source}</code></pre>,
});
