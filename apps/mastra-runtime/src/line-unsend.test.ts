import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { forgetUnsentLineMessage, messagesForLineId, rememberDriveCopy } from "./line-unsend";

const AGENT = "lin";
const LINE_USER = "U123";
const MESSAGE = "468789577898262530";

let root: string;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "line-unsend-"));
  for (const key of ["MASTRA_ROOT", "TENANT_ID", "FUNFO_GATEWAY_SECRET"]) saved[key] = process.env[key];
  process.env.MASTRA_ROOT = root;
  process.env.TENANT_ID ??= "test-tenant";
  process.env.FUNFO_GATEWAY_SECRET ??= "test-secret";
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

/** A memory store holding one LINE thread, recording what it was asked. */
function fakeStorage(messages: Array<{ id: string; role: string; content: unknown }>) {
  const deleted: string[][] = [];
  const store = {
    listThreads: async (args: { filter: { metadata?: Record<string, unknown> } }) => {
      const meta = args.filter.metadata ?? {};
      const matches =
        meta.channel_platform === "line" &&
        meta.channel_externalThreadId === `line:${LINE_USER}` &&
        meta.channel_ownerId === AGENT;
      return {
        threads: matches
          ? [{ id: "thread-1", resourceId: "line:U123", metadata: { ...meta } }]
          : [],
      };
    },
    listMessages: async () => ({ messages }),
    deleteMessages: async (ids: string[]) => void deleted.push(ids),
  };
  return { storage: { getStore: async () => store } as never, deleted };
}

function savedFile(withDriveCopy: string | null): string {
  const dir = join(root, "agents", AGENT, "line-inbound", MESSAGE);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "image.jpg"), "jpeg");
  if (withDriveCopy) rememberDriveCopy(AGENT, MESSAGE, withDriveCopy);
  return dir;
}

describe("messagesForLineId", () => {
  it("finds the user message core stored the LINE id with, and nothing else", () => {
    const ids = messagesForLineId(
      [
        {
          id: "a",
          role: "user",
          content: { parts: [{ type: "text", text: "hi" }], providerOptions: { mastra: { channels: { line: { messageId: MESSAGE } } } } },
        },
        { id: "b", role: "user", content: { parts: [{ type: "text", text: "another" }] } },
        // The agent quoting the saved path is its own record, not the message.
        { id: "c", role: "assistant", content: { parts: [{ type: "text", text: `line-inbound/${MESSAGE}/image.jpg` }] } },
      ],
      MESSAGE,
    );
    assert.deepEqual(ids, ["a"]);
  });
});

describe("forgetUnsentLineMessage", () => {
  it("deletes the saved file, its Drive copy and the memory message", async () => {
    const dir = savedFile("2f1f5a4e-0000-4000-8000-000000000001");
    const { storage, deleted } = fakeStorage([
      { id: "m1", role: "user", content: { metadata: { line: MESSAGE } } },
      { id: "m2", role: "assistant", content: { parts: [{ type: "text", text: "Nice photo" }] } },
    ]);
    const driveCalls: string[] = [];
    const result = await forgetUnsentLineMessage(
      { storage, agentSlug: AGENT, chatId: LINE_USER, messageId: MESSAGE, unsentAt: Date.now() },
      { deleteDriveCopy: async ({ objectId }) => (driveCalls.push(objectId), true) },
    );
    assert.deepEqual(result, { file: true, drive: true, memory: 1 });
    assert.equal(existsSync(dir), false);
    assert.deepEqual(driveCalls, ["2f1f5a4e-0000-4000-8000-000000000001"]);
    assert.deepEqual(deleted, [["m1"]]);
  });

  it("handles a text message: no file, no Drive copy, just memory", async () => {
    const { storage, deleted } = fakeStorage([{ id: "m1", role: "user", content: `messageId ${MESSAGE}` }]);
    const result = await forgetUnsentLineMessage(
      { storage, agentSlug: AGENT, chatId: LINE_USER, messageId: MESSAGE, unsentAt: Date.now() },
      { deleteDriveCopy: async () => assert.fail("no Drive copy to delete") },
    );
    assert.deepEqual(result, { file: false, drive: false, memory: 1 });
    assert.deepEqual(deleted, [["m1"]]);
  });

  it("still forgets the rest when the Drive delete fails", async () => {
    savedFile("2f1f5a4e-0000-4000-8000-000000000002");
    const { storage, deleted } = fakeStorage([{ id: "m1", role: "user", content: MESSAGE }]);
    const result = await forgetUnsentLineMessage(
      { storage, agentSlug: AGENT, chatId: LINE_USER, messageId: MESSAGE, unsentAt: Date.now() },
      {
        deleteDriveCopy: async () => {
          throw new Error("control plane down");
        },
      },
    );
    assert.deepEqual(result, { file: true, drive: false, memory: 1 });
    assert.deepEqual(deleted, [["m1"]]);
  });

  it("never touches a path outside line-inbound", async () => {
    const outside = join(root, "agents", AGENT, "secret.txt");
    mkdirSync(join(root, "agents", AGENT), { recursive: true });
    writeFileSync(outside, "keep");
    const { storage, deleted } = fakeStorage([]);
    const result = await forgetUnsentLineMessage({
      storage,
      agentSlug: AGENT,
      chatId: LINE_USER,
      messageId: "../secret.txt",
      unsentAt: Date.now(),
    });
    assert.deepEqual(result, { file: false, drive: false, memory: 0 });
    assert.equal(existsSync(outside), true);
    assert.deepEqual(deleted, []);
  });

  it("does nothing to memory when there's no thread for that person", async () => {
    const { storage, deleted } = fakeStorage([{ id: "m1", role: "user", content: MESSAGE }]);
    const result = await forgetUnsentLineMessage({
      storage,
      agentSlug: AGENT,
      chatId: "U-someone-else",
      messageId: MESSAGE,
      unsentAt: Date.now(),
    });
    assert.equal(result.memory, 0);
    assert.deepEqual(deleted, []);
  });
});
