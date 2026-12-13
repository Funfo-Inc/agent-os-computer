import { searchTextMatches } from "./search-text";

export type FindState = { total: number; active: number };
/** Also serialized into an opaque-origin app frame; keep all helpers inside. */
export function createTextFinder(
  root: HTMLElement,
  query: string,
  matchText: typeof searchTextMatches,
  report: (state: FindState) => void,
  includeControls = false,
) {
  const doc = root.ownerDocument;
  const win = doc.defaultView!;
  const api = win as unknown as {
    CSS?: { highlights?: Map<string, unknown> };
    Highlight?: new (...ranges: Range[]) => unknown;
  };
  const registry = api.CSS?.highlights;
  const style = doc.createElement("style");
  // Inject at runtime: Lightning CSS doesn't support parsing ::highlight yet.
  style.textContent =
    "::highlight(agent-os-find){background:#fde68a;color:#1c1917}::highlight(agent-os-find-active){background:#fb923c;color:#1c1917}@media print{::highlight(agent-os-find),::highlight(agent-os-find-active){background:transparent;color:inherit}}";
  doc.head.append(style);
  let ranges: Range[] = [];
  let active = 0;
  let revealed = false;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout>;
  const skip =
    "script,style,noscript,template,textarea,input,select,[contenteditable=true],[hidden],[aria-hidden=true],[data-search-ignore],.pagedjs_margin,.pagedjs_page_template" +
    (includeControls ? "" : ",button");
  const visible = (element: Element) => {
    const css = win.getComputedStyle(element);
    return (
      element.getClientRects().length > 0 &&
      css.visibility !== "hidden" &&
      css.display !== "none" &&
      css.opacity !== "0"
    );
  };
  const paint = (scroll: boolean) => {
    if (registry && api.Highlight) {
      registry.set("agent-os-find", new api.Highlight(...ranges));
      registry.set(
        "agent-os-find-active",
        new api.Highlight(...(ranges[active] ? [ranges[active]] : [])),
      );
    }
    const range = ranges[active];
    if (scroll && range) {
      const element = range.startContainer.parentElement;
      element?.scrollIntoView({
        block: "center",
        inline: "nearest",
        behavior: "instant",
      });
    }
    report({ total: ranges.length, active: ranges.length ? active + 1 : 0 });
  };
  const scan = () => {
    if (disposed) return;
    const groups = new Map<Element, Text[]>();
    const walker = doc.createTreeWalker(root, win.NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const element = node.parentElement;
      if (
        !element ||
        element.closest(skip) ||
        !visible(element) ||
        !node.textContent
      )
        continue;
      // Inline emphasis/links belong to the same run. Blocks never match across paragraphs.
      let block = element;
      while (
        block.parentElement &&
        block !== root &&
        ["inline", "contents"].includes(win.getComputedStyle(block).display)
      )
        block = block.parentElement;
      const list = groups.get(block) ?? [];
      list.push(node as Text);
      groups.set(block, list);
    }
    const next: Range[] = [];
    for (const nodes of groups.values()) {
      const text = nodes.map((node) => node.data).join("");
      for (const match of matchText(text, query)) {
        let offset = 0;
        const range = doc.createRange();
        let started = false;
        for (const node of nodes) {
          const end = offset + node.length;
          if (!started && match.start < end) {
            range.setStart(node, match.start - offset);
            started = true;
          }
          if (started && match.end <= end) {
            range.setEnd(node, match.end - offset);
            break;
          }
          offset = end;
        }
        if (started && range.getClientRects().length) next.push(range);
      }
    }
    ranges = next;
    active = Math.min(active, Math.max(0, ranges.length - 1));
    paint(!revealed && ranges.length > 0);
    if (ranges.length) revealed = true;
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(scan, 180);
  };
  const observer = new win.MutationObserver(schedule);
  observer.observe(root, {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "style", "hidden", "aria-hidden"],
  });
  root.addEventListener("load", schedule, true);
  scan();
  return {
    step(delta: number) {
      if (ranges.length)
        active = (active + delta + ranges.length) % ranges.length;
      paint(true);
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      observer.disconnect();
      root.removeEventListener("load", schedule, true);
      registry?.delete("agent-os-find");
      registry?.delete("agent-os-find-active");
      style.remove();
    },
  };
}

/** Only listens to its own parent. No DOM access or sandbox relaxation is required. */
export function projectAppSearchScript(): string {
  return `<script data-agent-os-search>(function(){
    const createFinder = ${createTextFinder.toString()};
    const matchText = ${searchTextMatches.toString()};
    let finder, query = '', requestId = '';
    window.addEventListener('message', function(event) {
      if (event.source !== parent || !event.data || event.data.type !== 'funfo:find') return;
      const data = event.data;
      if (typeof data.query !== 'string' || data.query.length > 500 || typeof data.id !== 'string') return;
      requestId = data.id;
      if (data.query !== query || !finder) {
        if(finder) finder.dispose();
        query = data.query;
        finder = query ? createFinder(document.body, query, matchText, function(state) {
          parent.postMessage({ type:'funfo:find-result', id: requestId, ...state }, '*');
        }, true) : null;
      }
      if(finder) finder.step(data.delta === -1 ? -1 : data.delta === 1 ? 1 : 0);
    });
  })();</script>`;
}
