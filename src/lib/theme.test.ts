import assert from "node:assert/strict";
import { test } from "node:test";
import { Script, createContext } from "node:vm";
import { JSDOM } from "jsdom";

import {
  DEFAULT_THEME_PREFERENCE,
  FONT_SIZES,
  FONT_SIZE_STORAGE_KEY,
  applyFontSizeToDocument,
  parseFontSize,
  THEME_PREFERENCES,
  THEME_STORAGE_KEY,
  isLightOnlyPath,
  parseThemePreference,
  resolvesDark,
  themeScript,
  type ThemePreference,
} from "./theme";

test("a device that never chose follows its own setting", () => {
  assert.equal(DEFAULT_THEME_PREFERENCE, "system");
  for (const junk of [null, undefined, "", "auto", "DARK", 1]) assert.equal(parseThemePreference(junk), "system");
  for (const choice of THEME_PREFERENCES) assert.equal(parseThemePreference(choice), choice);
});

test("pages for people outside the app stay light", () => {
  for (const path of ["/", "/privacy", "/terms", "/embed/team/acme", "/p/abc123", "/p/chat-visuals-preview", "/app/files/x", "/app/tiktok/posts/1"]) {
    assert.equal(isLightOnlyPath(path), true, path);
  }
  for (const path of ["/app", "/login", "/auth/agreement", "/invitations/tok", "/acme-dev", "/acme-dev/hq", "/privacy-team/hq", "/pricing", "/apple", "/embedded/hq"]) {
    assert.equal(isLightOnlyPath(path), false, path);
  }
});

test("dark follows the choice, and System follows the device", () => {
  assert.equal(resolvesDark("dark", false, "/acme-dev"), true);
  assert.equal(resolvesDark("light", true, "/acme-dev"), false);
  assert.equal(resolvesDark("system", true, "/acme-dev"), true);
  assert.equal(resolvesDark("system", false, "/acme-dev"), false);
  assert.equal(resolvesDark("dark", true, "/"), false);
});

/** Runs the inline script against a stand-in document and says what it set. */
function runScript(options: { stored: string | null; systemDark: boolean; path: string; fontSize?: string | null; storageThrows?: boolean }) {
  const classes = new Set<string>();
  const properties = new Map<string, string>();
  const style = { colorScheme: "", setProperty: (key: string, value: string) => properties.set(key, value) };
  const context = createContext({
    location: { pathname: options.path },
    localStorage: {
      getItem: (key: string) => {
        if (options.storageThrows) throw new Error("blocked");
        if (key === FONT_SIZE_STORAGE_KEY) return options.fontSize ?? null;
        return key === THEME_STORAGE_KEY ? options.stored : null;
      },
    },
    window: { matchMedia: (query: string) => ({ matches: options.systemDark && query === "(prefers-color-scheme: dark)" }) },
    document: { documentElement: { classList: { add: (name: string) => classes.add(name) }, style } },
  });
  new Script(themeScript()).runInContext(context);
  return { dark: classes.has("dark"), colorScheme: style.colorScheme, fontScale: properties.get("--agent-os-font-scale") ?? "" };
}

test("the inline script decides exactly as the app does", () => {
  const paths = ["/", "/privacy", "/embed/team/acme", "/p/abc", "/app", "/app/files/x", "/login", "/acme-dev/hq"];
  const stored: Array<string | null> = [null, "system", "light", "dark", "junk"];
  for (const path of paths) {
    for (const value of stored) {
      for (const systemDark of [false, true]) {
        const expected = resolvesDark(parseThemePreference(value) as ThemePreference, systemDark, path);
        const got = runScript({ stored: value, systemDark, path });
        assert.equal(got.dark, expected, `${path} ${value} ${systemDark}`);
        assert.equal(got.colorScheme, expected ? "dark" : "light");
      }
    }
  }
});

test("stored font sizes agree before paint and after navigation, including a return to default", () => {
  const root = new JSDOM().window.document.documentElement;
  for (const fontSize of [...FONT_SIZES.map(String), null, "0", "200", "invalid"]) {
    for (const path of ["/team/settings/account", "/p/shared", "/team/hq", "/", "/embed/acme"]) {
      const size = parseFontSize(fontSize);
      const expected = !isLightOnlyPath(path) && size !== 100 ? String(size / 100) : "";
      applyFontSizeToDocument(size, path, root);
      assert.equal(root.style.getPropertyValue("--agent-os-font-scale"), expected);
      assert.equal(runScript({ stored: "dark", systemDark: false, path, fontSize }).fontScale, expected);
    }
  }
  assert.equal(parseFontSize(null), 100);
  assert.equal(parseFontSize("invalid"), 100);
  for (const size of FONT_SIZES) assert.equal(parseFontSize(String(size)), size);
  // Sizes saved by the four-stop slider must still be read back, not reset to 100%.
  for (const saved of ["90", "115", "130"]) assert.equal(parseFontSize(saved), Number(saved));
  assert.deepEqual(FONT_SIZES.slice(1).map((size, index) => size - FONT_SIZES[index]), Array(FONT_SIZES.length - 1).fill(5));
  assert.equal(runScript({ stored: null, systemDark: false, path: "/team", fontSize: "130", storageThrows: true }).fontScale, "");
});

test("blocked storage falls back to the device's setting", () => {
  assert.equal(runScript({ stored: "light", systemDark: true, path: "/acme-dev", storageThrows: true }).dark, true);
});

test("the inline script is safe to put inside a <script> element", () => {
  const source = themeScript();
  assert.equal(source.includes("</"), false);
  assert.doesNotThrow(() => new Script(source));
});
