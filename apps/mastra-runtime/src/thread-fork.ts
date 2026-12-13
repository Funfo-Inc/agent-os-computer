/**
 * Forking a chat: a new conversation that starts as a copy of another one, up
 * to the reply the person picked (docs/chat-fork.md).
 *
 *   POST /admin/memory/threads/fork
 *   { sourceThreadId, resourceId, newThreadId, throughMessageId, title }
 *
 * **What is copied.** Every stored message of the source conversation from
 * its first one through the end of the turn `throughMessageId` belongs to:
 * the message itself, and what follows it until the next message that
 * started a turn (role `user`). So the agent's remaining steps of that turn
 * and a message steered into it (role `signal`) come along, and the next
 * question does not. Copies keep their text, role and time, and get new ids.
 *
 * **How.** One `INSERT … SELECT` inside the chat database, in the same
 * transaction as the new conversation's own row, so a fork is there whole or
 * not at all. Mastra's own `cloneThread` reads every message into this
 * process first, and one conversation can hold hundreds of megabytes of
 * pictures (screenshots and MCP results are stored with their bytes), which
 * is how one busy computer ran out of heap before. Copied in SQL, the bytes never
 * enter the process. The copy still runs on this one thread, so a
 * conversation that large holds everything else up for the seconds it takes.
 *
 * **What is not copied.** Files. A message that points at a file
 * (file-ref.ts) is copied as that pointer, and the file stays where it is, in
 * the source conversation's folder. Both conversations belong to the same
 * person, whose folders the agent can already read.
 *
 * Mastra has a route for this (`POST /api/memory/threads/:threadId/clone`),
 * but it resolves Memory through the editor-hydrated agent and answers
 * "Memory is not initialized", like its other write handlers (see the
 * `/api/memory/threads` fallback in server.ts).
 */
import { createClient, type Client } from "@libsql/client";
import type { StorageThreadType } from "@mastra/core/memory";
import { Hono } from "hono";

import type { RuntimeState } from "./agents.js";
import type { RuntimeEnv } from "./config.js";

/** `metadata.source` of a conversation made by forking another one. */
export const FORK_THREAD_SOURCE = "agent-os-chat-fork";

const THREADS_TABLE = "mastra_threads";
const MESSAGES_TABLE = "mastra_messages";

/** Longest title stored for a fork, the same cap a rename has. */
const TITLE_MAX_LENGTH = 200;

/** The part of the memory store a fork uses: reading a conversation's own row. */
export type ForkThreadStore = {
  getThreadById(input: { threadId: string }): Promise<StorageThreadType | null>;
};

export type ForkThreadInput = {
  sourceThreadId: string;
  /**
   * The memory resource the source conversation is stored under. The fork is
   * stored under the same one: it is the same person's conversation.
   */
  resourceId: string;
  newThreadId: string;
  /** A stored message of the source conversation; see "What is copied". */
  throughMessageId: string;
  title: string;
};

export type ForkThreadFailure =
  | "source_not_found"
  | "wrong_resource"
  | "message_not_found"
  | "thread_exists";

export type ForkThreadResult =
  | {
      ok: true;
      threadId: string;
      /** How many messages the fork holds. */
      messages: number;
      /** True when this fork had already been made (the call was repeated). */
      existing: boolean;
    }
  | { ok: false; code: ForkThreadFailure; error: string };

type MessageIndexRow = { id: string; role: string; createdAt: string; rowid: number };

/**
 * A new message id, made in SQL so each copied row gets its own: the layout
 * of a version-4 UUID, like the ids Mastra gives its messages.
 */
const NEW_MESSAGE_ID_SQL = `lower(
  hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' ||
  substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))
)`;

function quoted(column: string): string {
  return `"${column.replaceAll('"', '""')}"`;
}

/**
 * The fork a repeated call is asking for again: the same source and the same
 * message, already stored under the same id. Anything else under that id is
 * someone else's conversation.
 */
function isSameFork(thread: StorageThreadType, input: ForkThreadInput): boolean {
  const metadata = thread.metadata ?? {};
  const from = metadata.forkedFrom as { threadId?: unknown; messageId?: unknown } | undefined;
  return (
    metadata.source === FORK_THREAD_SOURCE &&
    thread.resourceId === input.resourceId &&
    from?.threadId === input.sourceThreadId &&
    from?.messageId === input.throughMessageId
  );
}

async function countMessages(db: Client, threadId: string): Promise<number> {
  const { rows } = await db.execute({
    sql: `SELECT count(*) AS n FROM ${MESSAGES_TABLE} WHERE thread_id = ?`,
    args: [threadId],
  });
  return Number(rows[0]?.n ?? 0);
}

/** How often, and how long apart, a fork waits for a write of the store's own. */
const BUSY_RETRIES = 40;
const BUSY_RETRY_MS = 100;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sqliteCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "";
}

type ForkStatement = { sql: string; args: Array<string | number> };

export type ForkThreadDeps = {
  /**
   * Opens a handle on the chat database with no busy timeout of its own
   * (`PRAGMA busy_timeout = 0`); `forkThread` closes every handle it opens. A
   * busy database is waited for here, between tries, where other work can run.
   */
  connect: () => Promise<Client>;
  store: ForkThreadStore;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
};

export async function forkThread(
  deps: ForkThreadDeps,
  input: ForkThreadInput,
): Promise<ForkThreadResult> {
  const { store } = deps;

  /** What to answer when a conversation is already stored under the new id. */
  const alreadyThere = async (db: Client): Promise<ForkThreadResult | null> => {
    const existing = await store.getThreadById({ threadId: input.newThreadId });
    if (!existing) return null;
    if (!isSameFork(existing, input)) {
      return { ok: false, code: "thread_exists", error: "a conversation with this id already exists" };
    }
    return {
      ok: true,
      threadId: existing.id,
      messages: await countMessages(db, existing.id),
      existing: true,
    };
  };

  /** The fork's two writes, or the answer when there is nothing to write. */
  const plan = async (db: Client): Promise<ForkThreadResult | ForkStatement[]> => {
    const source = await store.getThreadById({ threadId: input.sourceThreadId });
    if (!source) {
      return { ok: false, code: "source_not_found", error: "conversation not found" };
    }
    if (source.resourceId !== input.resourceId) {
      return { ok: false, code: "wrong_resource", error: "conversation belongs to a different resource" };
    }
    const repeated = await alreadyThere(db);
    if (repeated) return repeated;

    // Ids, roles and times only: enough to find where the fork ends without
    // reading a single message's content.
    const index = await db.execute({
      sql: `SELECT id, role, "createdAt", rowid FROM ${MESSAGES_TABLE}
            WHERE thread_id = ? ORDER BY "createdAt" ASC, rowid ASC`,
      args: [input.sourceThreadId],
    });
    const rows: MessageIndexRow[] = index.rows.map((row) => ({
      id: String(row.id),
      role: String(row.role),
      createdAt: String(row.createdAt),
      rowid: Number(row.rowid),
    }));
    const picked = rows.findIndex((row) => row.id === input.throughMessageId);
    if (picked < 0) {
      return { ok: false, code: "message_not_found", error: "message not found in this conversation" };
    }
    // Through the end of that turn: stop before the next message that started one.
    let last = picked;
    let end = rows[picked]!;
    for (let next = rows[last + 1]; next && next.role !== "user"; next = rows[last + 1]) {
      last += 1;
      end = next;
    }

    // Every column the table has, so one added by a later Mastra version is
    // copied too; only the id, the conversation and its resource change.
    const info = await db.execute(`PRAGMA table_info(${MESSAGES_TABLE})`);
    const columns = info.rows.map((row) => String(row.name));
    const copyArgs: Array<string | number> = [];
    const values = columns.map((column) => {
      if (column === "id") return NEW_MESSAGE_ID_SQL;
      if (column === "thread_id") {
        copyArgs.push(input.newThreadId);
        return "?";
      }
      if (column === "resourceId") {
        copyArgs.push(input.resourceId);
        return "?";
      }
      return quoted(column);
    });

    const now = (deps.now ?? (() => new Date()))().toISOString();
    const metadata = {
      source: FORK_THREAD_SOURCE,
      forkedFrom: {
        threadId: input.sourceThreadId,
        messageId: input.throughMessageId,
        messages: last + 1,
      },
    };
    return [
      {
        // The conversation's row as Mastra's own clone writes it.
        sql: `INSERT INTO ${THREADS_TABLE} (id, "resourceId", title, metadata, "createdAt", "updatedAt")
              VALUES (?, ?, ?, jsonb(?), ?, ?)`,
        args: [
          input.newThreadId,
          input.resourceId,
          input.title.slice(0, TITLE_MAX_LENGTH),
          JSON.stringify(metadata),
          now,
          now,
        ],
      },
      {
        // The same order the index above was read in, cut at its last row. A
        // message saved to the source after that is later, so it stays out.
        sql: `INSERT INTO ${MESSAGES_TABLE} (${columns.map(quoted).join(", ")})
              SELECT ${values.join(", ")} FROM ${MESSAGES_TABLE}
              WHERE thread_id = ? AND ("createdAt" < ? OR ("createdAt" = ? AND rowid <= ?))
              ORDER BY "createdAt" ASC, rowid ASC`,
        args: [...copyArgs, input.sourceThreadId, end.createdAt, end.createdAt, end.rowid],
      },
    ];
  };

  const reader = await deps.connect();
  let statements: ForkStatement[];
  try {
    const planned = await plan(reader);
    if (!Array.isArray(planned)) return planned;
    statements = planned;
  } finally {
    reader.close();
  }

  // Both writes go as one batch: the client runs a batch from BEGIN to COMMIT
  // without giving the event loop back, so a fork is there whole or not at
  // all, and it never holds the database's write lock while other work runs.
  // (A transaction held across awaits would: the memory store's own handle
  // waits for the lock by blocking this one thread, which could then never
  // reach the commit that frees it.)
  //
  // Each try gets a handle of its own. A BEGIN that was turned away leaves a
  // statement open on its handle, and every later COMMIT there is refused
  // ("SQL statements in progress"), so a handle that met a busy database is
  // closed, not used again.
  const write = async (): Promise<ForkThreadResult | { busy: unknown }> => {
    const db = await deps.connect();
    try {
      const results = await db.batch(statements, "write");
      return {
        ok: true,
        threadId: input.newThreadId,
        messages: results[1]?.rowsAffected ?? 0,
        existing: false,
      };
    } catch (error) {
      const code = sqliteCode(error);
      if (code === "SQLITE_BUSY" || code === "SQLITE_LOCKED") return { busy: error };
      // The id was taken between the check above and the write: two presses
      // of the same fork. The second finds the first one's conversation.
      if (code.startsWith("SQLITE_CONSTRAINT")) {
        const raced = await alreadyThere(db);
        if (raced) return raced;
      }
      throw error;
    } finally {
      db.close();
    }
  };

  for (let attempt = 0; ; attempt += 1) {
    const outcome = await write();
    if (!("busy" in outcome)) return outcome;
    // The memory store is in the middle of a write of its own. It finishes
    // only once this function stops running, so wait without blocking.
    if (attempt >= BUSY_RETRIES) throw outcome.busy;
    await (deps.sleep ?? sleep)(BUSY_RETRY_MS);
  }
}

const FAILURE_STATUS: Record<ForkThreadFailure, 403 | 404 | 409> = {
  source_not_found: 404,
  wrong_resource: 403,
  message_not_found: 404,
  thread_exists: 409,
};

function textFrom(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function threadForkRoutes(input: { env: RuntimeEnv; state: RuntimeState }) {
  const { env, state } = input;
  const app = new Hono();

  // A handle of the fork's own on the chat database, for the statements the
  // memory store has no call for. No busy timeout: `forkThread` does the
  // waiting, and closes the handle when it is done with it.
  const connect = async (): Promise<Client> => {
    const db = createClient({ url: `file:${env.root}/data/mastra.db` });
    try {
      await db.execute("PRAGMA busy_timeout = 0");
      return db;
    } catch (error) {
      db.close();
      throw error;
    }
  };

  app.post("/", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const fork: ForkThreadInput = {
      sourceThreadId: textFrom(body?.sourceThreadId),
      resourceId: textFrom(body?.resourceId),
      newThreadId: textFrom(body?.newThreadId),
      throughMessageId: textFrom(body?.throughMessageId),
      title: textFrom(body?.title),
    };
    for (const [name, value] of Object.entries(fork)) {
      if (!value) return c.json({ error: `${name} is required` }, 400);
    }
    if (fork.newThreadId === fork.sourceThreadId) {
      return c.json({ error: "newThreadId must differ from sourceThreadId" }, 400);
    }

    const store = await state.storage.getStore("memory");
    if (!store) return c.json({ error: "Memory storage is not initialized" }, 400);

    try {
      const result = await forkThread({ connect, store }, fork);
      if (!result.ok) {
        return c.json({ error: result.error, code: result.code }, FAILURE_STATUS[result.code]);
      }
      return c.json(result, result.existing ? 200 : 201);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[thread-fork] failed:", error);
      return c.json({ error: message }, 500);
    }
  });

  return app;
}
