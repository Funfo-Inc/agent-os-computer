import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";
import { TOOL_DISPLAY_COPY, toolDisplayCopy } from "./display-copy";
import { isRetiredToolId } from "./retired-tools";

test("every catalog tool has a name and explanation in every supported locale", () => {
  // Inspect source without importing the runtime registry (which boots SDKs).
  // A new runtime tool must also get user-facing copy in the same change.
  const root = path.join(process.cwd(), "apps/mastra-runtime/src");
  const constants = new Map<string, string>();
  for (const file of readdirSync(root, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts"))) {
    const source = readFileSync(path.join(root, file), "utf8");
    for (const match of source.matchAll(/(?:export )?const (\w+_TOOL_ID)\s*=\s*["']([^"']+)["']/g)) {
      constants.set(match[1], match[2]);
    }
  }
  const registry = readFileSync(path.join(root, "tools.ts"), "utf8")
    .split("function listToolCatalogEntries()")[1].split("function normalizeThreadMessages")[0];
  const ids = [...registry.matchAll(/id: (\w+_TOOL_ID),/g)].map((match) => {
    const id = constants.get(match[1]);
    assert.ok(id, `Resolve catalog constant ${match[1]}`);
    return id;
  });
  const browser = readFileSync(path.join(root, "tools/browser.ts"), "utf8")
    .split("export const BROWSER_CATALOG")[1].split("] as const;")[0];
  ids.push(...[...browser.matchAll(/id: "([^"]+)"/g)].map((match) => match[1]));
  assert.ok(ids.length > 100, "Catalog extraction must include the first-party and browser tools");
  for (const id of ids) {
    const entry = TOOL_DISPLAY_COPY[id];
    assert.ok(entry, `Missing display copy for ${id}`);
    for (const locale of SUPPORTED_LOCALES) {
      assert.ok(entry[locale]?.label.trim(), `${id}: ${locale} label`);
      assert.ok(entry[locale]?.description.trim(), `${id}: ${locale} description`);
      if (locale !== "en") assert.notEqual(entry[locale].description, entry.en.description, `${id}: ${locale} must be translated`);
    }
  }
});

test("known tool translations are keyed by ID, independent of runtime wording", () => {
  const fallback = { label: "Line Stats", description: "A changed runtime definition" };
  assert.equal(toolDisplayCopy("line_stats", "ja", fallback).label, "LINE アカウントの統計");
  assert.equal(toolDisplayCopy("line_stats", "zh-CN", fallback).label, "LINE 账号统计");
  assert.equal(toolDisplayCopy("line_stats", "en", fallback).label, "LINE account statistics");
  assert.match(toolDisplayCopy("line_push", "ja").description, /1人・複数人・全員/);
  assert.match(toolDisplayCopy("line_notify", "ja").description, /メンバー/);
});

test("legacy group and task IDs resolve to the same translated explanations", () => {
  const source = readFileSync("apps/mastra-runtime/src/tool-id-aliases.ts", "utf8")
    .split("export const RENAMED_TOOL_IDS")[1].split("};")[0];
  const aliases = [...source.matchAll(/(\w+): "([^"]+)"/g)];
  assert.ok(aliases.length >= 8);
  for (const [, oldId, currentId] of aliases) {
    for (const locale of SUPPORTED_LOCALES) {
      assert.deepEqual(toolDisplayCopy(oldId, locale), toolDisplayCopy(currentId, locale));
    }
  }
});

test("unknown tools keep supplied metadata and have an honest localized fallback", () => {
  const fallback = { label: "Custom integration", description: "Its actual description." };
  assert.deepEqual(toolDisplayCopy("custom_tool", "ja", fallback), fallback);
  assert.equal(toolDisplayCopy("future_tool", "en").label, "Future tool");
  assert.equal(toolDisplayCopy("future_tool", "ja").description, "このツールの説明はまだありません。");
  assert.equal(toolDisplayCopy("future_tool", "zh-CN").description, "此工具暂时没有说明。");
});

test("retired display entries exclude show_html without hiding current, renamed, or unknown tools", () => {
  assert.equal(isRetiredToolId("show_html"), true);
  for (const id of [...Object.keys(TOOL_DISPLAY_COPY), "present_visual", "html_link", "feed_post", "task_list", "future_tool"]) {
    assert.equal(isRetiredToolId(id), false, id);
  }
});
