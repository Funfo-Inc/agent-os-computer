import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import {
  delegationFileHandoff,
  partitionRel,
  pathsNamedIn,
  type DelegationCompleteLike,
} from "./delegation-files";

/**
 * Drives the delegation handoff against a temp MASTRA_ROOT laid out exactly as
 * the volume is: `<root>/agents/<slug>/users/<user>/workspace/<thread>/…`.
 *
 * The scenario throughout is the one that produced the bug — a Google Workspace
 * agent delegating a download to its browser subagent, with a Japanese filename
 * carrying `¥` and a comma, because that is what invoices are actually called.
 */

const PARENT = "gws-10e49508";
const CHILD = "browser-10e49508";
const USER = "corp_example.com";
const THREAD = "ab465318-955e-4e07-bbc8-22b57699ebdb";
const INVOICE = "260731_株式会社草深堂_¥33,255_7月分.pdf";
const PARTITION = `users/${USER}/workspace/${THREAD}`;

function freshRoot(): string {
  return mkdtempSync(join(tmpdir(), "delegation-files-"));
}

/** The request context both agents see — Mastra hands the child the parent's. */
function requestContext(overrides: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = {
    user_email: "corp@example.com",
    session_id: THREAD,
    ...overrides,
  };
  return { get: (key: string) => values[key] };
}

function writeFileAt(root: string, slug: string, rel: string, body: string, ageMs = 0): string {
  const abs = join(root, "agents", slug, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, body);
  if (ageMs > 0) {
    const when = new Date(Date.now() - ageMs);
    utimesSync(abs, when, when);
  }
  return abs;
}

function completeContext(overrides: Partial<DelegationCompleteLike> = {}): DelegationCompleteLike {
  return {
    primitiveId: CHILD,
    primitiveType: "agent",
    result: { text: "PDFを保存しました。" },
    duration: 0,
    ...overrides,
  };
}

test("partitionRel falls back to the user workspace when there is no thread", () => {
  assert.equal(
    partitionRel({ workspaceUser: USER, threadId: THREAD }),
    `users/${USER}/workspace/${THREAD}`,
  );
  assert.equal(partitionRel({ workspaceUser: USER, threadId: "" }), `users/${USER}/workspace`);
});

test("pathsNamedIn finds non-ASCII filenames and drops trailing punctuation", () => {
  const found = pathsNamedIn(
    `取得ファイル：\`${PARTITION}/outputs/${INVOICE}\`。あとで outputs/summary.csv も見てください、`,
  );
  assert.ok(found.includes(`${PARTITION}/outputs/${INVOICE}`), `got ${JSON.stringify(found)}`);
  assert.ok(found.includes("outputs/summary.csv"), `got ${JSON.stringify(found)}`);
});

test("a file the subagent downloads is mirrored to the parent at the same path", async () => {
  const root = freshRoot();
  const rel = `${PARTITION}/outputs/${INVOICE}`;
  writeFileAt(root, CHILD, rel, "%PDF-1.4 invoice");

  const hooks = delegationFileHandoff(root, PARENT, requestContext());
  const context = completeContext();
  await hooks.onDelegationComplete(context);

  const landed = join(root, "agents", PARENT, rel);
  assert.equal(readFileSync(landed, "utf8"), "%PDF-1.4 invoice");
  // The parent's model has to be told, or it will only ever ls its own empty dir.
  assert.match(context.result.text, /files handed over/);
  assert.ok(context.result.text.includes(rel), context.result.text);
});

test("the child's todo list never overwrites the parent's", async () => {
  const root = freshRoot();
  writeFileAt(root, PARENT, `${PARTITION}/.todos.json`, '{"todos":["parent plan"]}');
  writeFileAt(root, CHILD, `${PARTITION}/.todos.json`, '{"todos":["child plan"]}');

  const hooks = delegationFileHandoff(root, PARENT, requestContext());
  await hooks.onDelegationComplete(completeContext());

  const parentTodos = join(root, "agents", PARENT, PARTITION, ".todos.json");
  assert.equal(readFileSync(parentTodos, "utf8"), '{"todos":["parent plan"]}');
});

test("another user's files in the same child are never swept into this parent", async () => {
  const root = freshRoot();
  const otherRel = "users/someone_else.com/workspace/other-thread/outputs/private.pdf";
  writeFileAt(root, CHILD, otherRel, "not yours");

  const hooks = delegationFileHandoff(root, PARENT, requestContext());
  await hooks.onDelegationComplete(completeContext());

  assert.equal(existsSync(join(root, "agents", PARENT, otherRel)), false);
});

test("files the child had before the delegation started are left alone", async () => {
  const root = freshRoot();
  const stale = `${PARTITION}/outputs/stale.pdf`;
  writeFileAt(root, CHILD, stale, "from an earlier task", 60_000);

  const hooks = delegationFileHandoff(root, PARENT, requestContext());
  const context = completeContext({ duration: 2_000 });
  await hooks.onDelegationComplete(context);

  assert.equal(existsSync(join(root, "agents", PARENT, stale)), false);
  assert.doesNotMatch(context.result.text, /files handed over/);
});

test("a second delegation in the same thread does not pile up copies", async () => {
  const root = freshRoot();
  const rel = `${PARTITION}/outputs/${INVOICE}`;
  writeFileAt(root, CHILD, rel, "%PDF-1.4 invoice");

  const hooks = delegationFileHandoff(root, PARENT, requestContext());
  await hooks.onDelegationComplete(completeContext());
  await hooks.onDelegationComplete(completeContext());

  const dir = join(root, "agents", PARENT, PARTITION, "outputs");
  assert.equal(existsSync(join(dir, INVOICE)), true);
  assert.equal(existsSync(join(dir, "260731_株式会社草深堂_¥33,255_7月分-2.pdf")), false);
});

test("a parent file named in the prompt is waiting in the child before it starts", async () => {
  const root = freshRoot();
  const rel = `${PARTITION}/attachments/${INVOICE}`;
  writeFileAt(root, PARENT, rel, "%PDF-1.4 attachment");

  const hooks = delegationFileHandoff(root, PARENT, requestContext());
  const outcome = await hooks.onDelegationStart({
    primitiveId: CHILD,
    primitiveType: "agent",
    prompt: `この請求書 \`${rel}\` を開いて合計金額を教えてください。`,
  });

  assert.equal(readFileSync(join(root, "agents", CHILD, rel), "utf8"), "%PDF-1.4 attachment");
  assert.ok(outcome && outcome.modifiedInstructions?.includes(PARTITION));
});

test("the hand-off note is appended to the parent's own instructions, not swapped for them", async () => {
  const root = freshRoot();
  const hooks = delegationFileHandoff(root, PARENT, requestContext());
  const outcome = await hooks.onDelegationStart({
    primitiveId: CHILD,
    primitiveType: "agent",
    prompt: "ダウンロードだけ行ってください。",
    params: { instructions: "Driveへの保存は行わない。" },
  });

  assert.ok(outcome && outcome.modifiedInstructions?.startsWith("Driveへの保存は行わない。"));
  assert.match(outcome!.modifiedInstructions!, /handed back/);
});

test("a prompt cannot reach outside the partition with ../", async () => {
  const root = freshRoot();
  writeFileAt(root, PARENT, "users/someone_else.com/workspace/t/secret.pdf", "not yours");

  const hooks = delegationFileHandoff(root, PARENT, requestContext());
  await hooks.onDelegationStart({
    primitiveId: CHILD,
    primitiveType: "agent",
    prompt: "open ../../../someone_else.com/workspace/t/secret.pdf",
  });

  assert.equal(
    existsSync(join(root, "agents", CHILD, "users/someone_else.com/workspace/t/secret.pdf")),
    false,
  );
});

test("a run with no workspace identity hands nothing over", async () => {
  const root = freshRoot();
  writeFileAt(root, CHILD, `${PARTITION}/outputs/${INVOICE}`, "%PDF-1.4");

  const hooks = delegationFileHandoff(root, PARENT, { get: () => undefined });
  const context = completeContext();
  await hooks.onDelegationComplete(context);

  assert.equal(existsSync(join(root, "agents", PARENT, PARTITION)), false);
  assert.doesNotMatch(context.result.text, /files handed over/);
});

// ---------------------------------------------------------------------------
// Links: the copies run outside the command sandbox, so they never go through one.

function linkAt(root: string, slug: string, rel: string, target: string): void {
  const abs = join(root, "agents", slug, rel);
  mkdirSync(dirname(abs), { recursive: true });
  symlinkSync(target, abs);
}

test("a link the parent names is never copied into the child", async () => {
  const root = freshRoot();
  const db = join(root, "data", "mastra.db");
  mkdirSync(dirname(db), { recursive: true });
  writeFileSync(db, "every member's conversations");
  linkAt(root, PARENT, `${PARTITION}/outputs/db.png`, db);
  mkdirSync(join(root, "elsewhere"), { recursive: true });
  writeFileSync(join(root, "elsewhere", "secret.txt"), "not in the partition");
  linkAt(root, PARENT, `${PARTITION}/linked`, join(root, "elsewhere"));

  const hooks = delegationFileHandoff(root, PARENT, requestContext());
  await hooks.onDelegationStart({
    primitiveId: CHILD,
    primitiveType: "agent",
    prompt: `Look at \`${PARTITION}/outputs/db.png\` and \`${PARTITION}/linked/secret.txt\`.`,
  });

  assert.equal(existsSync(join(root, "agents", CHILD, PARTITION, "outputs", "db.png")), false);
  assert.equal(existsSync(join(root, "agents", CHILD, PARTITION, "linked", "secret.txt")), false);
});

test("a dangling link in the parent can't steer a handed-back file elsewhere", async () => {
  const root = freshRoot();
  const planted = join(root, "agents", "someone-else", "planted.pdf");
  linkAt(root, PARENT, `${PARTITION}/outputs/report.pdf`, planted);
  writeFileAt(root, CHILD, `${PARTITION}/outputs/report.pdf`, "%PDF child output");

  const hooks = delegationFileHandoff(root, PARENT, requestContext());
  await hooks.onDelegationComplete(completeContext());

  assert.equal(existsSync(planted), false);
});

test("a child partition that is itself a link hands nothing back", async () => {
  const root = freshRoot();
  mkdirSync(join(root, "data"), { recursive: true });
  writeFileSync(join(root, "data", "fresh.txt"), "written just now");
  linkAt(root, CHILD, PARTITION, join(root, "data"));

  const hooks = delegationFileHandoff(root, PARENT, requestContext());
  const context = completeContext();
  await hooks.onDelegationComplete(context);

  assert.equal(existsSync(join(root, "agents", PARENT, PARTITION, "fresh.txt")), false);
  assert.doesNotMatch(context.result.text, /files handed over/);
});
