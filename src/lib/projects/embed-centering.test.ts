import assert from "node:assert/strict";
import { test } from "node:test";
import { Script } from "node:vm";

import { embedCenterScript, injectAfterDoctype } from "./embed-centering";

const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
const text = (buffer: ArrayBuffer) => new TextDecoder().decode(buffer);

test("injects right after the doctype, so it runs before the document's own scripts", () => {
  const out = text(injectAfterDoctype(bytes("<!doctype html><html><body>Hi</body></html>"), "<x>"));
  assert.equal(out, "<!doctype html><x><html><body>Hi</body></html>");
  // Leading whitespace and a legacy doctype are still one doctype.
  const legacy = text(injectAfterDoctype(bytes('\n <!DOCTYPE html PUBLIC "-//W3C//DTD">\n<p>'), "<x>"));
  assert.equal(legacy, '\n <!DOCTYPE html PUBLIC "-//W3C//DTD"><x>\n<p>');
});

test("injects at the very start of a document with no doctype", () => {
  assert.equal(text(injectAfterDoctype(bytes("<p>fragment</p>"), "<x>")), "<x><p>fragment</p>");
});

test("keeps non-ASCII documents intact", () => {
  const source = "<!doctype html><title>判断の希少性</title><p>→ Verify & own</p>";
  assert.equal(text(injectAfterDoctype(bytes(source), "")), source);
});

test("the centering script is one self-invoking, parseable inline script", () => {
  const script = embedCenterScript();
  const match = /^<script data-agent-os-center>([\s\S]*)<\/script>$/.exec(script);
  assert.ok(match, script.slice(0, 80));
  const body = match[1]!;
  // A literal `</script` inside would end the element early in the page.
  assert.equal(body.includes("</script"), false);
  assert.doesNotThrow(() => new Script(body));
  assert.match(body, /\(window, document\)/);
});

test("the centering script runs without the toolchain's name helper in scope", () => {
  // Under tsx the serialized function calls `__name`; the script must bring its
  // own. Run it against a document that is still loading, so it only listens.
  const body = /^<script data-agent-os-center>([\s\S]*)<\/script>$/.exec(embedCenterScript())![1]!;
  const listeners: string[] = [];
  const context = {
    window: { addEventListener: () => undefined },
    document: {
      readyState: "loading",
      documentElement: { style: {} },
      addEventListener: (type: string) => listeners.push(type),
    },
  };
  new Script(body).runInNewContext(context);
  assert.deepEqual(listeners, ["DOMContentLoaded"]);
});
