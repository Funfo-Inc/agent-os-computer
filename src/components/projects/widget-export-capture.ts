import { htmlEmbedQueryFromMessage, type HtmlEmbedTableData } from "./page-embeds";
import { downloadWidgetView, widgetSnapshotScript } from "@/lib/projects/widget-snapshot";
import type { DbQueryResult } from "./types";
import type { WidgetSnapshot } from "./offline-widget";
import { withWidgetHead } from "./offline-widget";

/** Some older widgets query without naming any source Tables. Record the
 * results the widget actually asks for rather than including the Project DB.
 * For a standalone widget that consumes an unspecified fallback feed, capture
 * its displayed view as the toolbar does, without distributing that feed. */
export async function captureWidgetStartup(html: string, feeds: HtmlEmbedTableData[], query: (sql: string, limit: number) => Promise<DbQueryResult>,
  signal: AbortSignal, freeze: boolean, title: string) {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("aria-hidden", "true");
  frame.inert = true;
  frame.style.cssText = "position:fixed;inset:0;width:100%;height:100%;opacity:0;pointer-events:none;border:0;z-index:-1";
  const queries: NonNullable<WidgetSnapshot["queries"]> = [];
  let cleanup = () => {};
  try {
    await new Promise<void>((resolve, reject) => {
      signal.throwIfAborted();
      let loaded = false, pending = 0, quiet: ReturnType<typeof setTimeout>;
      const settle = () => {
        clearTimeout(quiet);
        if (loaded && !pending) quiet = setTimeout(resolve, 300);
      };
      const push = () => { if (feeds.length) frame.contentWindow?.postMessage({ type: "funfo:embed-data", tables: feeds }, "*"); };
      frame.onload = () => { loaded = true; push(); settle(); };
      const handle = async (event: MessageEvent) => {
        if (event.source !== frame.contentWindow) return;
        if (event.data?.type === "funfo:embed-ready") { push(); return; }
        const req = htmlEmbedQueryFromMessage(event.data);
        if (!req) return;
        if (pending >= 4 || queries.length >= 200) {
          reject(Error("Widget requested too many queries during export")); return;
        }
        clearTimeout(quiet);
        pending++;
        const limit = Math.min(req.limit ?? 200, 200);
        try {
          const result = await query(req.sql, limit);
          queries.push({ sql: req.sql, limit, result });
          frame.contentWindow?.postMessage({ type: "funfo:embed-result", id: req.id, ...result }, "*");
        } catch (error) { reject(error); }
        finally { pending--; settle(); }
      };
      const abort = () => reject(signal.reason);
      const deadline = setTimeout(() => reject(Error("Widget did not finish loading")), 30_000);
      cleanup = () => {
        clearTimeout(deadline);
        clearTimeout(quiet);
        window.removeEventListener("message", handle);
        signal.removeEventListener("abort", abort);
        frame.onload = null;
      };
      signal.addEventListener("abort", abort, { once: true });
      window.addEventListener("message", handle);
      frame.srcdoc = freeze ? withWidgetHead(html, widgetSnapshotScript()) : html;
      document.body.append(frame);
    });
    const frozen = freeze ? await (await downloadWidgetView(frame.contentWindow!, title)).text() : undefined;
    return { queries, frozen };
  } finally { cleanup(); frame.remove(); }
}
