"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { AtSign } from "lucide-react";
import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { useT } from "@/lib/i18n";
import type { SelectionAgent, SelectionPosition } from "@/lib/discussion/selection-quotes";
import type { PageFormat } from "./page-format";
import { readSelectionPosition } from "./selection-position";
import { useProjectMentionables } from "./discussion-hooks";
import { splitDockRoster } from "./discussion-dock-roster";

const CONTENT = ".paper-pages, [data-page-content], .bn-editor";
const elementFor = (node: Node | null) => node instanceof Element ? node : node?.parentElement;

/** The selection belongs to this page, excluding dock messages, controls and
 * Paged.js's inert measurement copy. The portal stays outside scroll clipping. */
export function PageSelectionAction({ children, projectId, onAdd, format }: {
  children: React.ReactNode;
  projectId: string;
  onAdd: ((text: string, position?: SelectionPosition, agent?: SelectionAgent) => void) | null;
  format: PageFormat;
}) {
  const t = useT();
  const root = React.useRef<HTMLDivElement>(null);
  const action = React.useRef<HTMLDivElement>(null);
  const engaged = React.useRef(false);
  const { mentionables, loading } = useProjectMentionables(onAdd ? projectId : null);
  const agents = React.useMemo(() => {
    const { managers, others } = splitDockRoster(mentionables.agents);
    return [...managers, ...others];
  }, [mentionables.agents]);
  const [selection, setSelection] = React.useState<{ text: string; position?: SelectionPosition; left: number; top: number } | null>(null);
  React.useLayoutEffect(() => {
    if (!selection || !action.current) return;
    const bounds = action.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(selection.left, window.innerWidth - bounds.width - 8));
    const top = Math.max(8, Math.min(selection.top, window.innerHeight - bounds.height - 8));
    if (left !== selection.left || top !== selection.top) setSelection({ ...selection, left, top });
  }, [selection, agents.length, loading]);

  React.useEffect(() => {
    setSelection(null);
    engaged.current = false;
    if (!onAdd) return;
    let frame = 0;
    let dragging = false;
    let dismissed: string | null = null;
    const update = () => {
      if (engaged.current) return;
      const selected = window.getSelection();
      const container = root.current;
      const start = elementFor(selected?.anchorNode ?? null);
      const end = elementFor(selected?.focusNode ?? null);
      const text = selected?.toString().trim();
      if (dragging || !selected || selected.isCollapsed || !text || !container ||
          !start || !end || !container.contains(start) || !container.contains(end) ||
          !start.closest(CONTENT) || !end.closest(CONTENT) ||
          document.activeElement?.matches("input, textarea")) {
        if (!text) dismissed = null;
        setSelection(null);
        return;
      }
      if (dismissed === text || selected.rangeCount !== 1) { setSelection(null); return; }
      const bounds = container.getBoundingClientRect();
      let top = 8;
      let bottom = window.innerHeight - 8;
      for (let parent = container.parentElement; parent; parent = parent.parentElement) {
        if (!/(auto|scroll|hidden|clip)/.test(getComputedStyle(parent).overflowY)) continue;
        const viewport = parent.getBoundingClientRect();
        top = Math.max(top, viewport.top);
        bottom = Math.min(bottom, viewport.bottom);
      }
      const rects = Array.from(selected.getRangeAt(0).getClientRects());
      const rect = rects.filter(rect => rect.width > 0 && rect.height > 0 && rect.top < bottom && rect.bottom > top).at(-1);
      if (!rect) { setSelection(null); return; }
      const width = action.current?.offsetWidth ?? 256;
      const height = action.current?.offsetHeight ?? 120;
      setSelection({ text, position: readSelectionPosition(selected.getRangeAt(0), container, format),
        left: Math.max(8, Math.min(rect.left, bounds.right - width - 8, window.innerWidth - width - 8)),
        top: rect.bottom + height + 8 < bottom ? rect.bottom + 8 : Math.max(top, rect.top - height - 8),
      });
    };
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); };
    const down = (event: PointerEvent) => {
      if (action.current?.contains(event.target as Node)) return;
      engaged.current = false;
      dragging = Boolean(root.current?.contains(event.target as Node));
      dismissed = null;
      setSelection(null);
    };
    const up = () => { dragging = false; schedule(); };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") { dismissed = window.getSelection()?.toString().trim() ?? null; engaged.current = false; setSelection(null); }
    };
    document.addEventListener("selectionchange", schedule);
    document.addEventListener("pointerdown", down);
    document.addEventListener("pointerup", up);
    document.addEventListener("keydown", key);
    document.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("selectionchange", schedule);
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("keydown", key);
      document.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
    };
  }, [onAdd, format]);

  return <div ref={root}>
    {children}
    {selection && onAdd && createPortal(
      <div ref={action} data-page-selection-action="" role="group" aria-label={t("Ask an agent to edit")}
        className="fixed z-[60] w-64 max-w-[calc(100vw-16px)] rounded-lg border bg-popover p-1 text-popover-foreground shadow-md print:hidden"
        style={{ left: selection.left, top: selection.top }}
        onPointerDown={event => event.preventDefault()}
        onFocusCapture={() => { engaged.current = true; }}
        onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) { engaged.current = false; setSelection(null); } }}
        onKeyDown={event => {
          if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
          if (!buttons.length) return;
          event.preventDefault();
          const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
          const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (current + (event.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length;
          buttons[next]?.focus();
        }}>
        <div className="flex items-center gap-1.5 px-2 py-1.5 text-[11px] text-muted-foreground"><AtSign className="size-3.5" />{t("Ask an agent to edit")}</div>
        <div className="max-h-[min(18rem,50dvh)] overflow-y-auto">
        {agents.map(agent => <button type="button" key={agent.slug} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:outline-ring" onClick={() => {
          engaged.current = false;
          window.getSelection()?.removeAllRanges();
          setSelection(null);
          onAdd(selection.text, selection.position, { slug: agent.slug, name: agent.name || agent.slug });
        }}>
          <AgentAvatar slug={agent.slug} name={agent.name} px={22} className="size-5.5 shrink-0" />
          <span className="truncate">{agent.name || agent.slug}</span>
        </button>)}
        {!agents.length && <p className="px-2 py-2 text-xs text-muted-foreground">{loading ? t("Loading…") : t("No agents available to delegate to.")}</p>}
        </div>
      </div>, document.body,
    )}
  </div>;
}
