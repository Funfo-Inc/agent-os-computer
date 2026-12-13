/**
 * Forking a conversation, on a real LibSQL chat database laid out the way
 * Mastra writes it: what the copy holds, where it stops, and what a repeated
 * or refused fork leaves behind.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { createClient, type Client } from "@libsql/client";
import type { MastraCompositeStore, MemoryStorage } from "@mastra/core/storage";
import { LibSQLStore } from "@mastra/libsql";

import { FORK_THREAD_SOURCE, forkThread, type ForkThreadDeps, type ForkThreadInput } from "./thread-fork.js";

const SOURCE = "thread-source";
const USER = "user-1";
const T0 = Date.parse("2026-11-19T05:00:00.000Z");

type Seed = { id: string; role: "user" | "assistant" | "signal"; text: string };

/** Three turns; the second has two assistant rows and a message steered into it. */
const TURNS: Seed[] = [
  { id: "u1", role: "user", text: "What is on the menu?" },
  { id: "a1", role: "assistant", text: "Ramen and gyoza." },
  { id: "u2", role: "user", text: "Add a dessert." },
  { id: "a2", role: "assistant", text: "Looking at desserts." },
  { id: "s2", role: "signal", text: "Something cold, please." },
  { id: "a2b", role: "assistant", text: "Added matcha ice cream." },
  { id: "u3", role: "user", text: "Now the prices." },
  { id: "a3", role: "assistant", text: "Ramen 900, gyoza 450, ice cream 400." },
];

describe("forking a conversation", () => {
  let root: string;
  let db: Client;
  let closeStore: () => void;
  let memory: MemoryStorage;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mastra-runtime-fork-"));
    await mkdir(join(root, "data"), { recursive: true });
    const url = `file:${join(root, "data", "mastra.db")}`;
    const store = new LibSQLStore({ id: `fork-${randomUUID()}`, url });
    await store.init();
    closeStore = () => (store as unknown as { client: { close: () => void } }).client.close();
    const resolved = await (store as unknown as MastraCompositeStore).getStore("memory");
    if (!resolved) throw new Error("no memory store");
    memory = resolved;
    db = createClient({ url });
    await seed(SOURCE, USER, TURNS);
  });

  afterEach(async () => {
    db.close();
    closeStore();
    await rm(root, { recursive: true, force: true });
  });

  async function seed(threadId: string, resourceId: string, messages: Seed[]): Promise<void> {
    const at = new Date(T0);
    await memory.saveThread({
      thread: { id: threadId, title: "Menu", resourceId, createdAt: at, updatedAt: at },
    });
    for (const [index, message] of messages.entries()) {
      const createdAt = new Date(T0 + index * 1000);
      const content = { format: 2, parts: [{ type: "text", text: message.text }] };
      if (message.role === "signal") {
        // A steered message, as core stores one: its own role, typed "user".
        await db.execute({
          sql: `INSERT INTO mastra_messages (id, thread_id, content, role, type, "createdAt", "resourceId")
                VALUES (?, ?, ?, 'signal', 'user', ?, ?)`,
          args: [`${threadId}-${message.id}`, threadId, JSON.stringify(content), createdAt.toISOString(), resourceId],
        });
        continue;
      }
      await memory.saveMessages({
        messages: [
          { id: `${threadId}-${message.id}`, role: message.role, threadId, resourceId, createdAt, content },
        ] as never,
      });
    }
  }

  /** A handle of the fork's own, opened the way the route opens one. */
  async function connect(): Promise<Client> {
    const handle = createClient({ url: `file:${join(root, "data", "mastra.db")}` });
    await handle.execute("PRAGMA busy_timeout = 0");
    return handle;
  }

  function deps(overrides: Partial<ForkThreadDeps> = {}): ForkThreadDeps {
    return { connect, store: memory, ...overrides };
  }

  function input(overrides: Partial<ForkThreadInput> = {}): ForkThreadInput {
    return {
      sourceThreadId: SOURCE,
      resourceId: USER,
      newThreadId: "thread-fork",
      throughMessageId: `${SOURCE}-a2`,
      title: "Fork: Menu",
      ...overrides,
    };
  }

  async function stored(threadId: string) {
    const { rows } = await db.execute({
      sql: `SELECT id, role, type, content, "createdAt", "resourceId" FROM mastra_messages
            WHERE thread_id = ? ORDER BY "createdAt" ASC, rowid ASC`,
      args: [threadId],
    });
    return rows.map((row) => ({
      id: String(row.id),
      role: String(row.role),
      type: String(row.type),
      text: (JSON.parse(String(row.content)) as { parts: Array<{ text: string }> }).parts[0]?.text ?? "",
      createdAt: String(row.createdAt),
      resourceId: String(row.resourceId),
    }));
  }

  it("copies everything through the end of the picked reply's turn", async () => {
    const before = await stored(SOURCE);

    const result = await forkThread(deps(), input());

    assert.deepEqual(result, { ok: true, threadId: "thread-fork", messages: 6, existing: false });
    const fork = await stored("thread-fork");
    // The reply was the turn's first assistant row: the steered message and
    // the rest of the turn come along, the next question does not.
    assert.deepEqual(
      fork.map((message) => [message.role, message.text]),
      [
        ["user", "What is on the menu?"],
        ["assistant", "Ramen and gyoza."],
        ["user", "Add a dessert."],
        ["assistant", "Looking at desserts."],
        ["signal", "Something cold, please."],
        ["assistant", "Added matcha ice cream."],
      ],
    );
    assert.deepEqual(
      fork.map((message) => [message.type, message.createdAt, message.resourceId]),
      before.slice(0, 6).map((message) => [message.type, message.createdAt, message.resourceId]),
      "copies keep their type, time and resource",
    );
    const sourceIds = new Set(before.map((message) => message.id));
    assert.equal(new Set(fork.map((message) => message.id)).size, 6, "each copy has its own id");
    for (const message of fork) {
      assert.ok(!sourceIds.has(message.id), "a copy never reuses a source id");
      assert.match(message.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
    assert.deepEqual(await stored(SOURCE), before, "the source conversation is untouched");
  });

  it("stores the fork as a conversation Mastra reads like any other", async () => {
    await forkThread(deps({ now: () => new Date(T0 + 60_000) }), input());

    const thread = await memory.getThreadById({ threadId: "thread-fork" });
    assert.equal(thread?.title, "Fork: Menu");
    assert.equal(thread?.resourceId, USER);
    assert.deepEqual(thread?.metadata, {
      source: FORK_THREAD_SOURCE,
      forkedFrom: { threadId: SOURCE, messageId: `${SOURCE}-a2`, messages: 6 },
    });
    assert.equal(thread?.createdAt.toISOString(), new Date(T0 + 60_000).toISOString());

    const listed = await memory.listMessages({ threadId: "thread-fork", perPage: false });
    assert.equal(listed.messages.length, 6);
    assert.deepEqual(
      listed.messages.map((message) => message.threadId),
      new Array(6).fill("thread-fork"),
    );
  });

  it("forks from the last reply with the whole conversation", async () => {
    const result = await forkThread(
      deps(),
      input({ throughMessageId: `${SOURCE}-a3` }),
    );
    assert.equal(result.ok && result.messages, 8);
  });

  it("forks from the first reply with only the first turn", async () => {
    const result = await forkThread(
      deps(),
      input({ throughMessageId: `${SOURCE}-a1` }),
    );
    assert.equal(result.ok && result.messages, 2);
    assert.deepEqual(
      (await stored("thread-fork")).map((message) => message.text),
      ["What is on the menu?", "Ramen and gyoza."],
    );
  });

  it("keeps messages saved in the same instant in their order", async () => {
    const same = new Date(T0 + 500_000).toISOString();
    await memory.saveThread({
      thread: { id: "thread-tied", title: "Tied", resourceId: USER, createdAt: new Date(T0), updatedAt: new Date(T0) },
    });
    const tied: Array<[id: string, role: string]> = [
      ["q1", "user"],
      ["r1", "assistant"],
      ["q2", "user"],
      ["r2", "assistant"],
    ];
    for (const [id, role] of tied) {
      await db.execute({
        sql: `INSERT INTO mastra_messages (id, thread_id, content, role, type, "createdAt", "resourceId")
              VALUES (?, 'thread-tied', ?, ?, 'v2', ?, ?)`,
        args: [id, JSON.stringify({ format: 2, parts: [{ type: "text", text: id }] }), role, same, USER],
      });
    }

    const result = await forkThread(
      deps(),
      input({ sourceThreadId: "thread-tied", throughMessageId: "r1" }),
    );

    assert.equal(result.ok && result.messages, 2);
    assert.deepEqual((await stored("thread-fork")).map((message) => message.text), ["q1", "r1"]);
  });

  it("refuses a message that is not in the conversation, and leaves nothing behind", async () => {
    await seed("thread-other", USER, [{ id: "x1", role: "user", text: "Elsewhere." }]);

    for (const throughMessageId of ["no-such-message", "thread-other-x1"]) {
      const result = await forkThread(deps(), input({ throughMessageId }));
      assert.deepEqual(result, {
        ok: false,
        code: "message_not_found",
        error: "message not found in this conversation",
      });
    }
    assert.equal(await memory.getThreadById({ threadId: "thread-fork" }), null);
    assert.deepEqual(await stored("thread-fork"), []);
  });

  it("refuses a conversation stored under someone else", async () => {
    const result = await forkThread(deps(), input({ resourceId: "user-2" }));
    assert.equal(!result.ok && result.code, "wrong_resource");
    assert.equal(await memory.getThreadById({ threadId: "thread-fork" }), null);
  });

  it("refuses a conversation that does not exist", async () => {
    const result = await forkThread(deps(), input({ sourceThreadId: "thread-gone" }));
    assert.equal(!result.ok && result.code, "source_not_found");
  });

  it("answers a repeated fork with the one already made, even after it grew", async () => {
    await forkThread(deps(), input());
    // The person has carried on in the fork since.
    await memory.saveMessages({
      messages: [
        {
          id: "later",
          role: "user",
          threadId: "thread-fork",
          resourceId: USER,
          createdAt: new Date(T0 + 900_000),
          content: { format: 2, parts: [{ type: "text", text: "And a drink." }] },
        },
      ] as never,
    });

    const again = await forkThread(deps(), input());

    assert.deepEqual(again, { ok: true, threadId: "thread-fork", messages: 7, existing: true });
    assert.equal((await stored("thread-fork")).length, 7, "nothing was copied twice or removed");
  });

  it("never writes over another conversation that has the new id", async () => {
    await seed("thread-taken", USER, [{ id: "t1", role: "user", text: "Mine." }]);

    const plain = await forkThread(deps(), input({ newThreadId: "thread-taken" }));
    assert.equal(!plain.ok && plain.code, "thread_exists");

    // A fork of a different reply under the same id is a different fork.
    await forkThread(deps(), input());
    const other = await forkThread(
      deps(),
      input({ throughMessageId: `${SOURCE}-a1` }),
    );
    assert.equal(!other.ok && other.code, "thread_exists");

    assert.deepEqual((await stored("thread-taken")).map((message) => message.text), ["Mine."]);
    assert.equal((await stored("thread-fork")).length, 6);
  });

  it("makes one fork when the same one is asked for twice at once", async () => {
    const results = await Promise.all([forkThread(deps(), input()), forkThread(deps(), input())]);

    assert.ok(results.every((result) => result.ok && result.messages === 6));
    assert.equal(results.filter((result) => result.ok && !result.existing).length, 1);
    assert.equal((await stored("thread-fork")).length, 6);
  });

  /** Another handle in the middle of a write, as the memory store's can be. */
  async function heldWrite() {
    const other = createClient({ url: `file:${join(root, "data", "mastra.db")}` });
    const held = await other.transaction("write");
    await held.execute({
      sql: `UPDATE mastra_threads SET title = 'Menu, renamed' WHERE id = ?`,
      args: [SOURCE],
    });
    return { held, close: () => other.close() };
  }

  it("waits for a write the memory store has open, without blocking it", async () => {
    const { held, close } = await heldWrite();
    let waits = 0;
    try {
      const result = await forkThread(
        deps({
          // The other write ends while the fork is waiting, as it would in
          // the agent computer: only then can the fork's own write begin.
          sleep: async () => {
            waits += 1;
            if (waits === 3) await held.commit();
          },
        }),
        input(),
      );
      assert.deepEqual(result, { ok: true, threadId: "thread-fork", messages: 6, existing: false });
      assert.equal(waits, 3);
      assert.equal((await stored("thread-fork")).length, 6);
    } finally {
      held.close();
      close();
    }
  });

  it("gives up on a database that stays busy, and leaves nothing behind", async () => {
    const { held, close } = await heldWrite();
    let waits = 0;
    try {
      await assert.rejects(
        forkThread(deps({ sleep: async () => void (waits += 1) }), input()),
        (error: unknown) => (error as { code?: string }).code === "SQLITE_BUSY",
      );
      assert.equal(waits, 40);
    } finally {
      await held.rollback();
      held.close();
      close();
    }
    assert.equal(await memory.getThreadById({ threadId: "thread-fork" }), null);
    assert.deepEqual(await stored("thread-fork"), []);
  });
});
