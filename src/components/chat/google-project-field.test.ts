import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { LocaleProvider } from "@/lib/i18n/context";
import type { Locale } from "@/lib/i18n";

import { GoogleProjectField } from "./google-project-field";

// The Google Cloud project on a Google card's sign-in form
// (docs/integrations/google-own-app.md, "In Settings → Keychain"): one box of
// the form, which names the project, or shows a picker while several are
// saved, and links to Keychain.

const CLIENT_ID = "123456789012-a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6.apps.googleusercontent.com";
const KEYCHAIN = "/acme/settings/keychain?item=google-app";

function render(props: Partial<Parameters<typeof GoogleProjectField>[0]> = {}, locale: Locale = "en") {
  const localeProps = {
    initialLocale: locale,
    children: createElement(GoogleProjectField, {
      name: "Acme Workspace",
      clientId: CLIENT_ID,
      manageHref: KEYCHAIN,
      ...props,
    }),
  };
  return renderToStaticMarkup(createElement(LocaleProvider, localeProps));
}

test("a named project is one bordered box: its label, its name, and the way to Keychain", () => {
  const html = render();
  // Drawn like the form's other box (the personal-plan confirmation above it).
  assert.match(html, /^<div role="group"[^>]*class="[^"]*rounded-xl border border-border bg-background\/60 px-3 py-2 text-xs/);
  assert.match(html, /Google Cloud project/);
  assert.match(html, /<p class="[^"]*font-medium[^"]*">Acme Workspace<\/p>/);
  assert.doesNotMatch(html, /Client ID|<code/);
  assert.ok(html.includes(`<a href="${KEYCHAIN.replace("&", "&amp;")}" title="Manage in Keychain"`));
  assert.match(html, />Manage<\/a>/);
});

test("the box is a group named by its label, so the link and the value are read with it", () => {
  const html = render();
  const labelledBy = /aria-labelledby="([^"]+)"/.exec(html)?.[1];
  assert.ok(labelledBy);
  assert.ok(html.includes(`<span id="${labelledBy}"`));
});

test("a project with no name is told by its project number, never by its client id", () => {
  // The server answers the client id as the name of a project that has none.
  const html = render({ name: CLIENT_ID });
  assert.match(html, /<span class="font-medium">Project number<\/span>/);
  // The number alone is on the card; the whole id is only its tooltip (and Keychain's).
  assert.match(html, new RegExp(`<span title="${CLIENT_ID}" class="[^"]*select-all[^"]*">123456789012</span>`));
  const seen = html.replace(/ title="[^"]*"/g, "");
  assert.doesNotMatch(seen, /googleusercontent|a1b2c3d4|Client ID|<code/);
});

test("an id that carries no project number is still shown as a Client ID on one line", () => {
  // Nothing saves such an id today; the box must not go empty if one ever is.
  const html = render({ name: "odd-client-id", clientId: "odd-client-id" });
  assert.match(html, /Client ID/);
  assert.match(html, /<code title="odd-client-id" class="[^"]*truncate[^"]*">odd-client-id<\/code>/);
  assert.doesNotMatch(html, /Project number|wrap-anywhere/);
});

test("with several projects the label names the picker, and the picker takes the value's place", () => {
  const html = render({ picker: createElement("button", { id: "pick" }, "Acme Workspace ▾"), pickerId: "pick" });
  assert.match(html, /<label id="[^"]+" for="pick"[^>]*>Google Cloud project<\/label>/);
  assert.match(html, /<button id="pick">/);
  assert.doesNotMatch(html, /Client ID|<p /);
  assert.match(html, />Manage<\/a>/);
});

test("the composer's chip keeps only the label over the picker", () => {
  const html = render({
    chip: true,
    manageHref: null,
    picker: createElement("button", { id: "pick" }, "Acme Workspace ▾"),
    pickerId: "pick",
  });
  assert.match(html, /<label for="pick" class="text-xs font-medium">Google Cloud project<\/label><button id="pick">/);
  assert.doesNotMatch(html, /role="group"|border|<a /);
});

test("the label, the link and the project number's label are translated; the number is not touched", () => {
  const ja = render({ name: CLIENT_ID }, "ja");
  assert.match(ja, /Google Cloud プロジェクト/);
  assert.match(ja, />管理<\/a>/);
  assert.match(ja, />プロジェクト番号<\/span>/);
  const zh = render({ name: CLIENT_ID }, "zh-CN");
  assert.match(zh, /Google Cloud 项目/);
  assert.match(zh, />管理<\/a>/);
  assert.match(zh, />项目编号<\/span>/);
  for (const html of [ja, zh]) {
    assert.doesNotMatch(html, /Google Cloud project<|title="Manage in Keychain"|>Project number</);
    assert.ok(html.includes(">123456789012</span>"));
  }
  // The odd-id fallback's label too.
  assert.match(render({ name: "odd", clientId: "odd" }, "ja"), />クライアント ID<\/span>/);
  assert.match(render({ name: "odd", clientId: "odd" }, "zh-CN"), />客户端 ID<\/span>/);
});
