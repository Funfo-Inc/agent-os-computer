import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

// The Mac app and the web app agree on four names, written in three places:
// the app's script (Swift), the web app's marks (shell-frame.ts, used by
// mac-window.tsx and the shell) and the styles (globals.css). Nothing else ties them together, so a rename in one
// place would quietly put the window buttons on top of the page.
const root = process.cwd();
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
// The app and its windows: the VM and the menus in one file, a window in the other.
const app = read("local/mac/AgentOS.swift") + read("local/mac/AppWindow.swift");
const marks = read("src/components/shell/shell-frame.ts");
const styles = read("src/app/globals.css");

test("the Mac app marks <html>, and the styles show the Mac-only parts by that mark", () => {
  assert.match(app, /root\.setAttribute\("data-mac-app", ""\)/);
  assert.match(styles, /@custom-variant mac-app \(&:is\(html\[data-mac-app\] \*\)\);/);
});

test("the strip for the window buttons has one name for its height", () => {
  assert.match(app, /root\.style\.setProperty\("--mac-bar-height"/);
  assert.match(app, /setProperty\('--mac-bar-height'/);
  assert.match(read("src/components/shell/mac-window.tsx"), /h-\(--mac-bar-height\)/);
});

test("the shell says it draws the top itself with the mark the app looks for", () => {
  assert.match(app, /querySelector\('\[data-mac-chrome="page"\]'\)/);
  assert.match(marks, /MAC_CHROME_PAGE = \{ "data-mac-chrome": "page" \}/);
  assert.match(read("src/components/shell/application-shell.tsx"), /\{\.\.\.MAC_CHROME_PAGE\}/);
  // The loading screen too: without it the window would put the page under a
  // strip while it loads, and take the strip away again when the shell comes.
  assert.match(read("src/app/[workspaceSlug]/[[...slug]]/loading.tsx"), /\{\.\.\.MAC_CHROME_PAGE\}/);
});

test("the parts that move the window carry the mark the app looks for", () => {
  assert.match(app, /closest\("\[data-mac-drag\]"\)/);
  assert.match(marks, /MAC_DRAG = \{ "data-mac-drag": "" \}/);
});
