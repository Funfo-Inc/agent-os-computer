import { isProjectAssetPath } from "@/lib/projects/project-assets";
import { projectAssetApiPath } from "./project-paths";

export type WidgetFetch = (path: string, options?: RequestInit) => Promise<Response>;

export function blobDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Bundle sibling scripts, styles, fonts and images without ever forwarding
 * the reader's workspace headers to a URL supplied by the document. */
export async function bundleWidgetAssets(source: string, projectId: string, path: string, fetchApi: WidgetFetch, signal: AbortSignal) {
  const root = new URL(projectAssetApiPath(projectId, ""), location.origin);
  const base = new URL(projectAssetApiPath(projectId, path), location.origin);
  const cache = new Map<string, Promise<Blob>>();
  function localUrl(value: string, relativeTo: URL) {
    if (!value || value.startsWith("#") || !URL.canParse(value, relativeTo)) return null;
    const url = new URL(value, relativeTo);
    if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname) || !isProjectAssetPath(url.pathname)) return null;
    return url;
  }
  function load(url: URL) {
    let result = cache.get(url.pathname);
    if (!result) {
      result = fetchApi(url.pathname, { signal }).then((res) => {
        if (!res.ok) throw Error("Widget asset unavailable");
        return res.blob();
      });
      cache.set(url.pathname, result);
    }
    return result;
  }
  async function inlineCss(css: string, relativeTo: URL, ancestors: URL[] = []): Promise<string> {
    const imports = /@import\s+(?:url\(\s*(?:"([^"]+)"|'([^']+)'|([^\s)]+))\s*\)|"([^"]+)"|'([^']+)')\s*([^;]*);/gi;
    for (const match of css.matchAll(imports)) {
      const url = localUrl(match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5], relativeTo);
      if (!url) continue;
      const cycle = [...ancestors, relativeTo].some((ancestor) => ancestor.href === url.href);
      const nested = cycle ? "" : await inlineCss(await (await load(url)).text(), url, [...ancestors, relativeTo]);
      css = css.replace(match[0], () => match[6] ? "@media " + match[6] + "{" + nested + "}" : nested);
    }
    for (const match of css.matchAll(/url\(\s*(["']?)([^)'"]+)\1\s*\)/gi)) {
      const url = localUrl(match[2].trim(), relativeTo);
      if (!url) continue;
      const data = await blobDataUrl(await load(url));
      css = css.replace(match[0], () => 'url("' + data + url.hash + '")');
    }
    return css;
  }
  const doc = new DOMParser().parseFromString(source, "text/html");
  const scripts: string[] = [source];
  // A data-URL module has no directory to resolve imports against. Preserve
  // module identity (including cycles) with one import map for the file.
  const modules = new Map<string, string>();
  const moduleKey = (url: URL) => "widget-asset:" + encodeURIComponent(url.href).replaceAll("'", "%27");
  async function inlineModule(code: string, url: URL) {
    const { init, parse } = await import("es-module-lexer");
    await init;
    const [imports] = parse(code);
    let result = code;
    for (const entry of [...imports].reverse()) {
      if (!entry.n || !/^(?:[./]|https?:)/.test(entry.n)) continue;
      const child = localUrl(entry.n, url);
      if (!child) continue;
      const key = moduleKey(child);
      if (!modules.has(key)) {
        modules.set(key, "");
        const original = await (await load(child)).text();
        scripts.push(original);
        const bundled = await inlineModule(original, child);
        modules.set(key, await blobDataUrl(new Blob([bundled], { type: "text/javascript" })));
      }
      result = result.slice(0, entry.s) + (entry.d < 0 ? key : JSON.stringify(key)) + result.slice(entry.e);
    }
    return result;
  }
  for (const script of doc.querySelectorAll<HTMLScriptElement>("script")) {
    const url = localUrl(script.getAttribute("src") ?? "", base);
    if (url) {
      const original = await (await load(url)).text();
      scripts.push(original);
      const code = script.type === "module" ? await inlineModule(original, url) : original;
      script.src = await blobDataUrl(new Blob([code], { type: "text/javascript" }));
      script.removeAttribute("integrity");
    } else if (!script.src && script.type === "module") {
      script.textContent = await inlineModule(script.textContent ?? "", base);
    }
  }
  if (modules.size) {
    const map = doc.createElement("script");
    map.type = "importmap";
    map.textContent = JSON.stringify({ imports: Object.fromEntries(modules) }).replace(/</g, "\\u003c");
    doc.head.prepend(map);
  }
  for (const style of doc.querySelectorAll<HTMLStyleElement>("style")) style.textContent = await inlineCss(style.textContent ?? "", base);
  for (const el of doc.querySelectorAll<HTMLElement>("[style]")) el.setAttribute("style", await inlineCss(el.getAttribute("style")!, base));
  for (const link of doc.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"][href]')) {
    const url = localUrl(link.getAttribute("href")!, base);
    if (!url) continue;
    const css = await inlineCss(await (await load(url)).text(), url);
    link.href = await blobDataUrl(new Blob([css], { type: "text/css" }));
    link.removeAttribute("integrity");
  }
  for (const el of doc.querySelectorAll("img[src], input[type=image][src], image[href], link[rel~=icon][href]")) {
    const attr = el.hasAttribute("src") ? "src" : "href";
    const url = localUrl(el.getAttribute(attr)!, base);
    if (url) el.setAttribute(attr, await blobDataUrl(await load(url)) + url.hash);
  }
  for (const el of doc.querySelectorAll("img[srcset], source[srcset]")) {
    const value = el.getAttribute("srcset")!;
    // A candidate URL can contain commas (especially a data URI). Treat
    // whitespace as the end of its URL, as the browser's srcset parser does.
    const output: string[] = [];
    let remaining = value.trim();
    while (remaining) {
      const token = /^\S+/.exec(remaining)![0];
      const candidate = token.replace(/,+$/, "");
      remaining = remaining.slice(token.length).trimStart();
      let descriptor = "";
      if (!token.endsWith(",")) {
        const comma = remaining.indexOf(",");
        descriptor = (comma < 0 ? remaining : remaining.slice(0, comma)).trim();
        remaining = comma < 0 ? "" : remaining.slice(comma + 1).trimStart();
      }
      const url = localUrl(candidate, base);
      const target = url ? await blobDataUrl(await load(url)) + url.hash : candidate;
      if (target) output.push(descriptor ? target + " " + descriptor : target);
    }
    el.setAttribute("srcset", output.join(", "));
  }
  return {
    html: cache.size ? "<!doctype html>\n" + doc.documentElement.outerHTML : source,
    scripts: scripts.join("\n"),
  };
}
