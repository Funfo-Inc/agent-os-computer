import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

import { buildAgentFilesUrl, getDefaultItemKey, legacyDriveListingPath, navModules, parseShellPath } from "./navigation";

// The nav is built once, when the module loads, from `isLocalEdition()`. So the
// local edition's nav is read in a child process started with that setting.
function localEditionNav(): {
  settings: string[];
  inbox: string[];
  inboxSections: Array<string | null>;
  drive: string[];
  storage: string | null;
  savedFiles: string | null;
  driveHome: string | null;
  agentFiles: string | null;
  shared: string | null;
  members: string | null;
  embed: string | null;
  account: string | null;
} {
  const script = `
    import(${JSON.stringify(join(import.meta.dirname, "navigation.tsx"))}).then((loaded) => {
      const nav = loaded.navModules ? loaded : loaded.default;
      const visible = (id) => nav.navModules.find((m) => m.id === id).sections
        .flatMap((s) => s.items).filter((i) => !i.hidden).map((i) => i.label);
      console.log(JSON.stringify({
        settings: visible("settings"),
        inbox: visible("inbox"),
        inboxSections: nav.navModules.find((m) => m.id === "inbox").sections.map((s) => s.title ?? null),
        drive: visible("drive"),
        savedFiles: nav.parseShellPath("/mac/drive/my-drive", "mac").itemLabel,
        storage: nav.parseShellPath("/mac/drive/storage", "mac").itemLabel,
        driveHome: nav.getDefaultItemKey(nav.navModules.find((m) => m.id === "drive")),
        agentFiles: nav.parseShellPath("/mac/drive/agent-files", "mac").itemLabel,
        shared: nav.parseShellPath("/mac/drive/shared-with-me", "mac").itemLabel,
        members: nav.parseShellPath("/mac/settings/members", "mac").itemLabel,
        embed: nav.parseShellPath("/mac/settings/embed", "mac").itemLabel,
        account: nav.parseShellPath("/mac/settings/account", "mac").itemLabel,
      }));
    });
  `;
  const result = spawnSync(process.execPath, ["--import", "tsx", "-e", script], {
    env: { ...process.env, RUNTIME_VM_PROVIDER: "local" },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim().split("\n").at(-1)!);
}

function visibleLabels(moduleId: string): string[] {
  return navModules.find((m) => m.id === moduleId)!.sections
    .flatMap((s) => s.items).filter((i) => !i.hidden).map((i) => i.label);
}

test("a local edition has no Members page and no Embed page; the cloud app keeps them, and both have Providers", () => {
  const local = localEditionNav();
  assert.deepEqual(local.settings, [
    "Overview", "Providers", "Keychain", "CLI", "Data retention", "MCP tools", "Account",
  ]);
  // The old address opens the overview instead of a page with nobody to invite.
  assert.equal(local.members, "Runtime");
  assert.equal(local.embed, "Runtime");
  assert.equal(local.account, "Account");
  assert.deepEqual(local.inbox, ["Notifications"]);
  assert.ok(!local.inboxSections.includes("Shared items"));

  // This process is the cloud app: nothing above applies.
  assert.ok(visibleLabels("settings").includes("Members"));
  assert.ok(visibleLabels("settings").includes("Embed"));
  assert.deepEqual(visibleLabels("settings"), [
    "Overview", "Providers", "Members", "Keychain", "CLI", "Data retention", "MCP tools", "Embed", "Account",
  ]);
  assert.equal(parseShellPath("/ws/settings/members", "ws").itemLabel, "Members");
});

test("the Inbox is just Notifications in both editions; the Shared with you page keeps its old address", () => {
  const local = localEditionNav();
  assert.deepEqual(local.inbox, ["Notifications"]);
  assert.ok(!local.inboxSections.includes("Shared items"));
  // This process is the cloud app.
  assert.deepEqual(visibleLabels("inbox"), ["Notifications"]);
  assert.ok(!navModules.find((m) => m.id === "inbox")!.sections.some((s) => s.title === "Shared items"));
  assert.equal(parseShellPath("/ws/inbox/shared-with-you", "ws").itemLabel, "Shared with you");
  assert.equal(getDefaultItemKey(navModules.find((m) => m.id === "inbox")!), "inbox:Notifications");
});

test("Drive opens on agent files, next to the edition's file store and the trash", () => {
  const local = localEditionNav();
  assert.deepEqual(local.drive, ["Saved files", "Trash", "Agent files"]);
  assert.equal(local.driveHome, "drive:Agent files");
  assert.equal(local.savedFiles, "files");
  assert.equal(local.agentFiles, "Agent files");
  assert.equal(local.shared, "Shared with me");
  assert.equal(local.storage, "Storage");

  assert.deepEqual(visibleLabels("drive"), ["Cloud files", "Trash", "Agent files"]);
  assert.equal(getDefaultItemKey(navModules.find((m) => m.id === "drive")!), "drive:Agent files");
  // The agents are the section's rows, in place of its one static item.
  const agentSection = navModules.find((m) => m.id === "drive")!.sections.find((s) => s.agentFilesList);
  assert.equal(agentSection?.title, "Agent files");
  assert.deepEqual(agentSection?.items.map((i) => i.label), ["Agent files"]);
  assert.equal(parseShellPath("/ws/drive/agent-files", "ws").itemLabel, "Agent files");
  assert.equal(parseShellPath("/ws/drive/shared-with-me", "ws").itemLabel, "Shared with me");
  assert.equal(parseShellPath("/ws/drive/storage", "ws").itemLabel, "Storage");
  assert.equal(parseShellPath("/ws/drive/my-drive", "ws").itemLabel, "files");
  assert.equal(parseShellPath("/ws/drive/files", "ws").itemLabel, "files");
});

test("one agent's files have their own address, and the dropped Recent page lands on agent files", () => {
  assert.equal(buildAgentFilesUrl("ws", null), "/ws/drive/agent-files");
  assert.equal(buildAgentFilesUrl("ws", "claude-code-34fbb13b"), "/ws/drive/agent-files/claude-code-34fbb13b");
  assert.equal(buildAgentFilesUrl(null, "a b"), "/drive/agent-files/a%20b");

  const one = parseShellPath("/ws/drive/agent-files/claude-code-34fbb13b", "ws");
  assert.equal(one.moduleId, "drive");
  assert.equal(one.itemLabel, "Agent files");
  assert.equal(one.fileAgentSlug, "claude-code-34fbb13b");
  assert.equal(parseShellPath("/drive/agent-files/a%20b").fileAgentSlug, "a b");

  const all = parseShellPath("/ws/drive/agent-files", "ws");
  assert.equal(all.itemLabel, "Agent files");
  assert.equal(all.fileAgentSlug ?? null, null);

  // Old links and bookmarks to the Recent page.
  assert.equal(parseShellPath("/ws/drive/recent", "ws").itemLabel, "Agent files");
  assert.equal(parseShellPath("/ws/drive", "ws").itemLabel, null);
});

test("existing Drive notifications and search bookmarks still open the file listing", () => {
  for (const query of ["folder=parent", "object=file", "folder=parent&object=file", "q=invoice"]) {
    assert.equal(legacyDriveListingPath("/ws/drive", "ws", new URLSearchParams(query)), "/ws/drive/files");
  }
  assert.equal(legacyDriveListingPath("/drive/", "", new URLSearchParams("folder=parent")), "/drive/files");
  assert.equal(legacyDriveListingPath("/ws/drive", "ws", new URLSearchParams()), null);
  assert.equal(legacyDriveListingPath("/ws/drive/shared-with-me", "ws", new URLSearchParams("folder=shared")), null);
});
