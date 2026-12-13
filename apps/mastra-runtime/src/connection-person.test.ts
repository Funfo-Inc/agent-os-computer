import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { connectionPersonFromRequestContext } from "./connection-person.js";

function context(values: Record<string, unknown>) {
  return { get: (key: string) => values[key] };
}

test("the person a connection may fall back to is whoever the turn acts for", () => {
  // A viewer's turn in someone else's shared web thread: the viewer, not the thread's creator.
  assert.equal(connectionPersonFromRequestContext(context({ user_id: "viewer", owner_user_id: "creator" })), "viewer");
  // A group, project or ticket turn, a task: both are the same person.
  assert.equal(connectionPersonFromRequestContext(context({ user_id: "mei", owner_user_id: "mei" })), "mei");
  // A run that names only the owner key.
  assert.equal(connectionPersonFromRequestContext(context({ owner_user_id: "mei" })), "mei");
});

test("a turn that names nobody falls back to nobody", () => {
  // A chat-channel, visitor or client API turn.
  assert.equal(connectionPersonFromRequestContext(context({ channel: { platform: "lark" } })), null);
  assert.equal(connectionPersonFromRequestContext(context({ user_id: "  ", owner_user_id: 7 })), null);
  assert.equal(connectionPersonFromRequestContext(undefined), null);
  assert.equal(connectionPersonFromRequestContext({}), null);
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : sourceFiles(path);
    return path.endsWith(".ts") && !path.endsWith(".test.ts") ? [path] : [];
  });
}

test("no lookup puts the thread's creator ahead of the person the turn acts for", () => {
  // `owner_user_id ?? user_id` handed a viewer the creator's older connections
  // (docs/security/connection-fallback.md). Read both keys separately, or use
  // connectionPersonFromRequestContext.
  const creatorFirst = /["']owner_user_id["']\s*\)\s*\)?\s*(as [^?]*)?\?\?/;
  const offenders = sourceFiles(join(import.meta.dirname, "."))
    .filter((path) => !path.endsWith("connection-person.ts"))
    .filter((path) => creatorFirst.test(readFileSync(path, "utf8")));
  assert.deepEqual(offenders, []);
});
