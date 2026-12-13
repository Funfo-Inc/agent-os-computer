import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { LocaleProvider, type Locale } from "@/lib/i18n";
import { agentOsReleaseHistory } from "@/lib/release-notes";
import { RUNTIME_RELEASE_NOTES, runtimeReleaseNotesFor } from "@/lib/runtime/release-notes";
import { ReleaseHistoryList } from "./release-history";
import { RuntimeReleaseNotes } from "./runtime-release-notes";

function render(locale: Locale, child: ReturnType<typeof createElement>) {
  return renderToStaticMarkup(createElement(LocaleProvider, { initialLocale: locale, children: child }));
}

/** Text as React writes it into markup: a title with an apostrophe ("The agent's …") is escaped there. */
function asMarkup(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

test("release history labels web app and computer changes separately in each language", () => {
  const releases = agentOsReleaseHistory("image:0.196.0");
  for (const locale of ["en", "ja", "zh-CN"] as const) {
    const html = render(locale, createElement(ReleaseHistoryList, { releases }));
    assert.ok(html.includes(asMarkup(releases[0].copy[locale].title)));
    assert.match(html, /0\.196\.0/);
    assert.ok(html.includes(locale === "en" ? "Web app" : locale === "ja" ? "Web アプリ" : "网页应用"));
    if (locale !== "en") assert.ok(!html.includes(asMarkup(releases[0].copy.en.title)));
  }
});

test("the update confirmation shows cumulative computer fixes without implying app changes require installation", () => {
  const notes = runtimeReleaseNotesFor("image:0.194.0", "image:0.196.0");
  const html = render("en", createElement(RuntimeReleaseNotes, { notes, initiallyOpen: true }));
  assert.match(html, /<details[^>]*open/);
  assert.match(html, /Included in this update/);
  assert.match(html, /24 background tasks/);
  assert.match(html, /Lark bot commands/);
  assert.doesNotMatch(html, /Choose when your agent computer updates/);
  assert.doesNotMatch(html, /multiple agents/);
});

test("missing notes are stated explicitly rather than replaced with another version's changes", () => {
  const unnoted = RUNTIME_RELEASE_NOTES.filter((entry) => entry.version !== "0.197.0");
  const notes = runtimeReleaseNotesFor("image:0.196.0", "image:0.197.0", unnoted);
  const html = render("en", createElement(RuntimeReleaseNotes, { notes }));
  assert.match(html, /Release notes for version 0\.197\.0 are not available yet/);
  assert.doesNotMatch(html, /Lark bot commands/);
});
