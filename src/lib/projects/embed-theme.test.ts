import assert from "node:assert/strict";
import { test } from "node:test";
import { Script } from "node:vm";

import { embedThemeScript, parseEmbedScheme } from "./embed-theme";

test("only light and dark are schemes", () => {
  assert.equal(parseEmbedScheme("dark"), "dark");
  assert.equal(parseEmbedScheme(" Light "), "light");
  for (const junk of ["", "auto", "sepia", null, undefined, 1]) assert.equal(parseEmbedScheme(junk), null);
});

test("the theme script is one parseable inline script that names its scheme", () => {
  for (const scheme of ["light", "dark"] as const) {
    const script = embedThemeScript(scheme);
    const match = /^<script data-agent-os-theme>([\s\S]*)<\/script>$/.exec(script);
    assert.ok(match, script.slice(0, 80));
    const body = match[1]!;
    assert.equal(body.includes("</script"), false);
    assert.doesNotThrow(() => new Script(body));
    assert.match(body, new RegExp(`\\(window, document, "${scheme}"\\)`));
  }
});

test("matchMedia answers with the page's scheme from the first line of the document", () => {
  // Stand-in browser: the real matchMedia reports the SYSTEM is dark.
  const asked: string[] = [];
  const window = {
    matchMedia: (query: string) => {
      asked.push(query);
      return { matches: query.includes("min-width: 0px") };
    },
  };
  const document = { readyState: "loading", addEventListener: () => undefined };
  const body = /^<script data-agent-os-theme>([\s\S]*)<\/script>$/.exec(embedThemeScript("light"))![1]!;
  new Script(body).runInNewContext({ window, document });
  const patched = window.matchMedia as (query: string) => { matches: boolean };
  assert.equal(patched("(prefers-color-scheme: dark)").matches, false);
  assert.equal(patched("(prefers-color-scheme: light)").matches, true);
  // The other half of a compound query still reaches the browser.
  patched("(prefers-color-scheme: dark) and (min-width: 600px)");
  assert.equal(asked.at(-1), "(max-width: -1px) and (min-width: 600px)");
});

test("standalone theme changes keep CSS widgets mounted and restore the original media rules", async () => {
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM('<style>@media (prefers-color-scheme: dark){p{color:white}}</style><select><option>A</option><option>B</option></select>', { runScripts: "outside-only" });
  const win = dom.window;
  try {
    Object.defineProperty(win, "matchMedia", { writable: true, value: () => ({ matches: false }) });
    win.eval(embedThemeScript("light", true).replace(/^<script[^>]*>|<\/script>$/g, ""));
    await new Promise<void>((resolve) => win.addEventListener("load", () => resolve(), { once: true }));
    const select = win.document.querySelector("select")!;
    select.value = "B";
    const media = (win.document.styleSheets[0].cssRules[0] as CSSMediaRule).media;
    const change = (scheme: string, source: MessageEventSource | null) =>
      win.dispatchEvent(new win.MessageEvent("message", { source, data: { type: "funfo:widget-theme", scheme } }));
    change("dark", null);
    assert.equal(win.document.documentElement.className, "light");
    change("dark", win.parent);
    assert.equal(win.document.documentElement.className, "dark");
    assert.equal(media.mediaText, "(min-width: 0px)");
    change("light", win.parent);
    assert.equal(media.mediaText, "(max-width: -1px)");
    assert.equal(select.value, "B");
    const reply = new Promise<MessageEvent>((resolve) => win.addEventListener("message", function listener(e) {
      if (e.data?.type === "funfo:widget-theme-reload") {
        win.removeEventListener("message", listener);
        resolve(e);
      }
    }));
    win.matchMedia("(prefers-color-scheme: dark)");
    change("dark", win.parent);
    assert.equal((await reply).data.scheme, "dark");
  } finally { win.close(); }
});
