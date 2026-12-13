import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AgentAvatar, BrandMark, SpecialistAvatar, markInstanceId } from "./agent-avatar";

// 2026-11-20: an agent's picture vanished from its group messages. The
// sidebar's Agents tab stays mounted behind the Groups tab (`keepMounted`), so
// a hidden copy of the same picture came first on the page with the same ids,
// and a browser paints nothing from a gradient or clip path inside a
// `display: none` subtree. No two drawn marks may share an id.

function ids(markup: string): string[] {
  return [...markup.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]!);
}

function references(markup: string): string[] {
  return [...markup.matchAll(/url\(#([^)]+)\)/g)].map((match) => match[1]!);
}

test("two pictures of the same agent on one page share no id, and each points at its own definitions", () => {
  const hidden = createElement("div", { hidden: true }, createElement(AgentAvatar, { slug: "google-calendar-docs", name: "Gina", px: 24 }));
  const visible = createElement("div", null, createElement(AgentAvatar, { slug: "google-calendar-docs", name: "Gina", tight: true }));
  const markup = renderToStaticMarkup(createElement("section", null, hidden, visible));
  const [first, second] = markup.split("</div>");
  assert.ok(first && second);

  const all = ids(markup);
  assert.ok(all.length >= 6, "both marks define a gradient, a sheen and a clip path");
  assert.equal(new Set(all).size, all.length, "an id appears once on the page");

  for (const part of [first, second]) {
    const own = new Set(ids(part));
    const used = references(part);
    assert.ok(used.length >= 3);
    for (const id of used) assert.ok(own.has(id), `${id} is defined by the mark that uses it`);
  }
});

test("the same holds for a specialist's mark and the brand mark", () => {
  for (const element of [
    createElement(SpecialistAvatar, { slug: "github", px: 40 }),
    createElement(BrandMark, { px: 34 }),
  ]) {
    const markup = renderToStaticMarkup(createElement("section", null, element, element));
    const all = ids(markup);
    assert.equal(new Set(all).size, all.length);
    assert.ok(references(markup).every((id) => all.includes(id)));
  }
});

test("an id is safe inside url(#…) whatever React writes for useId", () => {
  assert.equal(markInstanceId(undefined, "abc", ":r1:"), "abc-r1");
  assert.equal(markInstanceId("landing-lineup", "abc", "_r_2_"), "landing-lineup-abc-_r_2_");
  assert.equal(markInstanceId(undefined, "abc", "«r3»"), "abc-r3");
});
