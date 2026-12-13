import assert from "node:assert/strict";
import test from "node:test";

import { collapseTemplateBlocks, TEMPLATE_BLOCK_TAGS } from "@/components/chat/slash-command-templates";
import { userMessageCopyText } from "@/components/chat/user-message-copy";
import {
  appendCodingRepository,
  canPickCodingRepository,
  isCodingTarget,
  isGithubRepository,
  isMacFolder,
  macFolderName,
  messageCodingRepository,
  threadCodingRepository,
} from "./coding-repository";

test("coding agents and their clones get the picker when they have GitHub", () => {
  for (const tool of ["claude_code_pull_token", "codex_pull_token"]) {
    assert.equal(canPickCodingRepository({ tool_names: [tool, "github_pull_token"] }), true);
    assert.equal(canPickCodingRepository({ tool_names: [tool] }), false);
  }
  assert.equal(canPickCodingRepository({ tool_names: ["github_pull_token"] }), false);
});

test("a composed or queued message carries its repository without changing its title or copy text", () => {
  const first = appendCodingRepository("fix the tests", "Acme/.github", false);
  const second = appendCodingRepository("read the docs", "Acme/docs", false);
  assert.equal(messageCodingRepository(first), "Acme/.github");
  assert.equal(messageCodingRepository(second), "Acme/docs");
  assert.equal(collapseTemplateBlocks(first, TEMPLATE_BLOCK_TAGS), "fix the tests");
  assert.equal(userMessageCopyText(first), "fix the tests");
  assert.equal(messageCodingRepository(appendCodingRepository("", "Acme/docs", true)), "Acme/docs");
  assert.equal(appendCodingRepository("", "Acme/docs", false), "");
  for (const value of [null, "bad/repo/path", "Acme/..", "Acme/repo extra", "Acme/foo\nmore"]) {
    assert.equal(isGithubRepository(value), false);
    assert.equal(appendCodingRepository("hi", value, false), "hi");
  }
});

test("only a new, empty thread inherits the agent's remembered repository", () => {
  const empty = { messages: [], persisted: false };
  assert.equal(threadCodingRepository(empty), undefined);
  assert.equal(threadCodingRepository({ ...empty, fromDeepLink: true }), null);
  assert.equal(threadCodingRepository({ ...empty, persisted: true }), null);
  const picked = { role: "human", body: appendCodingRepository("fix", "Acme/one", false) };
  assert.equal(threadCodingRepository({ messages: [picked, { role: "human", body: "<run-finished>ok" }] }), "Acme/one");
  assert.equal(threadCodingRepository({ messages: [picked, { role: "human", body: "no selection" }] }), null);
});

test("a folder on the Mac is a full path, and never something a GitHub name could be", () => {
  for (const folder of ["/Users/me/Dev/site", "/Users/me/My Projects/site v2", "/Volumes/Work/日本語"]) {
    assert.equal(isMacFolder(folder), true, folder);
    assert.equal(isGithubRepository(folder), false, folder);
    assert.equal(isCodingTarget(folder), true, folder);
  }
  // Not a path, a path with an open end, or text that could close its block in a message.
  for (const folder of ["", "/", "site", "Acme/site", "~/Dev/site", "/Users/me/site/", "/Users/me/a<b", "/Users/me/a>b", "/Users/me/a\nb", "/" + "a".repeat(1024), null, 7]) {
    assert.equal(isMacFolder(folder), false, String(folder));
  }
  assert.equal(isMacFolder("Acme/site"), false);
  assert.equal(macFolderName("/Users/me/Dev/site"), "site");
});

test("a message carries its Mac folder, tells the agent to open it, and keeps its title and copy text", () => {
  const folder = "/Users/me/My Projects/site";
  const sent = appendCodingRepository("fix the tests", folder, false);
  assert.equal(messageCodingRepository(sent), folder);
  assert.match(sent, /<mac-folder>\n\/Users\/me\/My Projects\/site\n[^<]*mac_folder_open[^<]*\n<\/mac-folder>$/);
  // The agent computer opens it as the turn starts (agent computer 0.348.0);
  // the tool is for when it did not.
  assert.match(sent, /Run the coding CLI from the directory this turn's context names for it/);
  assert.match(sent, /If the context names no directory for this folder, call mac_folder_open/);
  // The one thing that must not happen to a folder on the Mac.
  assert.match(sent, /Do not clone the repository into this agent computer/);
  assert.doesNotMatch(sent, /make a worktree/);
  assert.match(sent, /follow the repository's own instructions/);
  assert.match(sent, /a git worktree of this folder .* counts as this folder/);
  assert.equal(collapseTemplateBlocks(sent, TEMPLATE_BLOCK_TAGS), "fix the tests");
  assert.equal(userMessageCopyText(sent), "fix the tests");
  assert.equal(messageCodingRepository(appendCodingRepository("", folder, true)), folder);
  // The next message in the same chat starts from the same folder.
  assert.equal(threadCodingRepository({ messages: [{ role: "human", body: sent }] }), folder);
  // A GitHub choice after it wins: only the final block counts.
  assert.equal(messageCodingRepository(appendCodingRepository(sent, "Acme/site", false)), "Acme/site");
});
