// The standalone viewer asks its opaque-origin frame for the data it has
// actually rendered. Only that view travels home, never the fallback feeds
// the viewer offers every widget or the session used to run its queries.
const SNAPSHOT_REQUEST = "funfo:widget-snapshot";

function captureWidgetView(doc: Document): string {
  const copy = doc.documentElement.cloneNode(true) as HTMLElement;
  const original = doc.documentElement.querySelectorAll("*");
  const cloned = copy.querySelectorAll("*");

  original.forEach((element, index) => {
    const target = cloned[index];
    if (element instanceof HTMLCanvasElement && element.width && element.height) {
      const image = doc.createElement("img");
      for (const attr of target.attributes) image.setAttribute(attr.name, attr.value);
      image.src = element.toDataURL();
      target.replaceWith(image);
    } else if (element instanceof HTMLOptionElement) {
      target.toggleAttribute("selected", element.selected);
    } else if (element instanceof HTMLInputElement) {
      target.setAttribute("value", element.type === "password" || element.type === "file" ? "" : element.value);
      target.toggleAttribute("checked", element.checked);
    } else if (element instanceof HTMLTextAreaElement) {
      target.textContent = element.value;
    } else if (element instanceof HTMLStyleElement && element.sheet) {
      // CSS-in-JS and chart libraries may have inserted rules via the CSSOM.
      target.textContent = Array.from(element.sheet.cssRules, (rule) => rule.cssText).join("\n");
    }
  });
  copy.querySelectorAll("script, noscript, iframe, object, embed, base, meta[http-equiv]").forEach((node) => node.remove());
  copy.querySelectorAll("input, textarea, select, button").forEach((node) => node.setAttribute("inert", ""));
  return copy.outerHTML;
}

export function widgetSnapshotScript(): string {
  return `<script data-agent-os-snapshot>(function(__name){
    const capture = ${captureWidgetView.toString()};
    window.addEventListener("message", function(event) {
      const port = event.ports[0];
      if (event.source !== parent || event.data?.type !== "${SNAPSHOT_REQUEST}" || !port) return;
      try { port.postMessage(capture(document)); }
      catch { port.postMessage(null); }
      finally { port.close(); }
    });
  })(function(fn){return fn});</script>`;
}

/** Keep the untrusted HTML in an inert frame, including when someone hosts
 * the downloaded file on a real origin. Setting srcdoc through the DOM also
 * keeps widget text from ending the attribute and becoming outer markup. */
export async function downloadWidgetView(target: Window, title: string): Promise<Blob> {
  const channel = new MessageChannel();
  const html = await new Promise<string>((resolve, reject) => {
    const finish = (value?: unknown) => {
      clearTimeout(timer);
      channel.port1.close();
      if (typeof value === "string" && value) resolve(value);
      else reject(new Error("Widget snapshot unavailable"));
    };
    const timer = setTimeout(finish, 10_000);
    channel.port1.onmessage = (event) => finish(event.data);
    channel.port1.onmessageerror = () => finish();
    target.postMessage({ type: SNAPSHOT_REQUEST }, "*", [channel.port2]);
  });

  const doc = document.implementation.createHTMLDocument(title);
  const encoding = doc.createElement("meta");
  encoding.setAttribute("charset", "utf-8");
  const viewport = doc.createElement("meta");
  viewport.name = "viewport";
  viewport.content = "width=device-width, initial-scale=1";
  const style = doc.createElement("style");
  style.textContent = "html,body,iframe{width:100%;height:100%;margin:0;border:0;display:block}";
  doc.head.prepend(encoding);
  doc.head.append(viewport, style);
  const frame = doc.createElement("iframe");
  frame.title = title;
  frame.setAttribute("sandbox", "");
  // The caller may save arbitrary markup returned by the opaque frame. The
  // file itself imposes the policy before any of those bytes are parsed.
  frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'">` + html;
  doc.body.append(frame);
  return new Blob(["<!doctype html>\n", doc.documentElement.outerHTML], { type: "text/html;charset=utf-8" });
}
