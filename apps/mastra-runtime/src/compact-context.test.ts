import assert from "node:assert/strict";
import { HOSTING_NAMES } from "./hosting-names.js";
import { mkdtemp, mkdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { MessageList } from "@mastra/core/agent";
import type { MastraDBMessage } from "@mastra/core/agent";
import { RequestContext } from "@mastra/core/request-context";

import {
  COMPACT_SUMMARY_FILENAME,
  COMPACT_SUMMARY_MAX_BYTES,
  CompactedHistoryFilter,
  compactContextFragment,
  compactSummaryPathFor,
  readCompactSummary,
} from "./compact-context.js";

const SLUG = "leader";
const THREAD_ID = "thread-1234";
const USER_EMAIL = "user@example.com";

function webContext(): RequestContext {
  const context = new RequestContext();
  context.set("user_email", USER_EMAIL);
  context.set("user_id", "user-1");
  context.set("session_id", THREAD_ID);
  return context;
}

/** users/<sanitized email>/workspace/<thread>/COMPACT.md under the agent root. */
function expectedRelPath(): string {
  const identityPaths = compactSummaryPathFor("/root", SLUG, webContext());
  assert.ok(identityPaths);
  return identityPaths.relPath;
}

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "compact-context-"));
  roots.push(root);
  return root;
}
const roots: string[] = [];
after(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
});

async function writeSummary(
  root: string,
  text: string,
  mtime?: Date,
): Promise<{ absPath: string; relPath: string }> {
  const paths = compactSummaryPathFor(root, SLUG, webContext());
  assert.ok(paths, "web context must resolve a summary path");
  await mkdir(join(paths.absPath, ".."), { recursive: true });
  await writeFile(paths.absPath, text, "utf8");
  if (mtime) await utimes(paths.absPath, mtime, mtime);
  return paths;
}

function dbMessage(
  id: string,
  role: "user" | "assistant",
  createdAt: Date,
  text: string,
): MastraDBMessage {
  return {
    id,
    role,
    createdAt,
    threadId: THREAD_ID,
    resourceId: "user-1",
    content: {
      format: 2,
      parts: [{ type: "text", text }],
      content: text,
    },
  };
}

describe("compactSummaryPathFor", () => {
  it("resolves the per-thread workspace path for a web chat", () => {
    const paths = compactSummaryPathFor("/root", SLUG, webContext());
    assert.ok(paths);
    assert.ok(paths.absPath.startsWith(join("/root", "agents", SLUG, "users")));
    assert.ok(paths.absPath.endsWith(join(THREAD_ID, COMPACT_SUMMARY_FILENAME)));
    assert.equal(paths.absPath, join("/root", "agents", SLUG, paths.relPath));
  });

  it("returns null without a usable identity", () => {
    assert.equal(compactSummaryPathFor("/root", SLUG, new RequestContext()), null);
    assert.equal(compactSummaryPathFor("/root", SLUG, undefined), null);
  });

  it("returns null for identities without a per-thread directory (channel DMs)", () => {
    const context = new RequestContext();
    context.set("channel", {
      platform: "lark",
      userId: "ou_abc",
      channelId: "ou_abc",
      isDM: true,
    });
    assert.equal(compactSummaryPathFor("/root", SLUG, context), null);
  });
});

describe("readCompactSummary", () => {
  it("returns the text and the file mtime as the watermark", async () => {
    const root = await makeRoot();
    const mtime = new Date("2026-08-01T12:00:00Z");
    const paths = await writeSummary(root, "# Summary\n\nWe built a thing.", mtime);
    const summary = await readCompactSummary(paths);
    assert.ok(summary);
    assert.equal(summary.text, "# Summary\n\nWe built a thing.");
    assert.equal(summary.compactedAt.getTime(), mtime.getTime());
    assert.equal(summary.relPath, expectedRelPath());
  });

  it("returns null for a missing or empty file", async () => {
    const root = await makeRoot();
    const paths = compactSummaryPathFor(root, SLUG, webContext());
    assert.ok(paths);
    assert.equal(await readCompactSummary(paths), null);
    const written = await writeSummary(root, "   \n  ");
    assert.equal(await readCompactSummary(written), null);
  });

  it("caps oversized summaries and says where the rest lives", async () => {
    const root = await makeRoot();
    const paths = await writeSummary(root, "x".repeat(COMPACT_SUMMARY_MAX_BYTES + 500));
    const summary = await readCompactSummary(paths);
    assert.ok(summary);
    assert.ok(summary.text.length < COMPACT_SUMMARY_MAX_BYTES + 200);
    assert.ok(summary.text.includes("truncated"));
    assert.ok(summary.text.includes(summary.relPath));
  });
});

describe("compactContextFragment", () => {
  it("carries the summary text and its workspace path", async () => {
    const root = await makeRoot();
    const paths = await writeSummary(root, "Decisions so far: ship it.");
    const summary = await readCompactSummary(paths);
    assert.ok(summary);
    const fragment = compactContextFragment(summary);
    assert.ok(fragment.includes("Decisions so far: ship it."));
    assert.ok(fragment.includes(summary.relPath));
  });

  it("never leaks internal provider/framework names into surfaced copy", async () => {
    const root = await makeRoot();
    const paths = await writeSummary(root, "A summary.");
    const summary = await readCompactSummary(paths);
    assert.ok(summary);
    const fragment = compactContextFragment(summary).toLowerCase();
    for (const banned of ["mastra", "runtime", ...HOSTING_NAMES.map((name) => name.toLowerCase())]) {
      assert.ok(!fragment.includes(banned), `surfaced copy must not say "${banned}"`);
    }
  });
});

describe("CompactedHistoryFilter", () => {
  function listWithHistory(watermark: Date): MessageList {
    const list = new MessageList({ threadId: THREAD_ID, resourceId: "user-1" });
    const before = new Date(watermark.getTime() - 60_000);
    const afterMark = new Date(watermark.getTime() + 60_000);
    list.add(dbMessage("old-user", "user", before, "old question"), "memory");
    list.add(dbMessage("old-assistant", "assistant", before, "old answer"), "memory");
    list.add(dbMessage("new-assistant", "assistant", afterMark, "recap"), "memory");
    list.add(dbMessage("turn-input", "user", afterMark, "fresh question"), "input");
    return list;
  }

  function processInputArgs(list: MessageList, context: RequestContext) {
    // Only the fields the filter reads; the full ProcessInputArgs surface
    // (abort/state/tracing) is irrelevant to it by design.
    return {
      messages: list.get.input.db(),
      messageList: list,
      requestContext: context,
    } as unknown as Parameters<CompactedHistoryFilter["processInput"]>[0];
  }

  it("drops recalled messages older than the summary file, keeps the rest", async () => {
    const root = await makeRoot();
    const watermark = new Date("2026-08-10T00:00:00Z");
    await writeSummary(root, "summary", watermark);
    const list = listWithHistory(watermark);
    const filter = new CompactedHistoryFilter({ root, slug: SLUG });

    const result = await filter.processInput(processInputArgs(list, webContext()));

    assert.equal(result, list, "filter mutates and returns the same list");
    const remaining = list.get.all.db().map((message) => message.id);
    assert.deepEqual(remaining.sort(), ["new-assistant", "turn-input"].sort());
  });

  it("leaves the thread untouched when no summary file exists", async () => {
    const root = await makeRoot();
    const list = listWithHistory(new Date());
    const filter = new CompactedHistoryFilter({ root, slug: SLUG });

    await filter.processInput(processInputArgs(list, webContext()));

    assert.equal(list.get.all.db().length, 4);
  });

  it("leaves the thread untouched without a workspace identity", async () => {
    const root = await makeRoot();
    await writeSummary(root, "summary", new Date("2026-08-10T00:00:00Z"));
    const list = listWithHistory(new Date("2026-08-10T00:00:00Z"));
    const filter = new CompactedHistoryFilter({ root, slug: SLUG });

    await filter.processInput(processInputArgs(list, new RequestContext()));

    assert.equal(list.get.all.db().length, 4);
  });
});
