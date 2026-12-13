import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
  createFileLineGroupLog,
  lineGroupLogDir,
  lineGroupLogFile,
  removeLineGroupLogs,
  type LineGroupLogEntry,
} from "./line-group-log.js";

const GROUP = `C${"a".repeat(32)}`;
const HOUR = 60 * 60 * 1000;

describe("LINE group log", () => {
  let root: string;
  let clock: number;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "line-group-log-"));
    clock = 100 * HOUR;
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const log = (limits = {}) => createFileLineGroupLog({ rootDir: root, agentSlug: "lin", limits, now: () => clock });
  const entry = (id: string, at: number, text = id, senderId: string | null = "U1"): LineGroupLogEntry => ({
    id,
    at,
    senderId,
    text,
  });
  const ids = (entries: LineGroupLogEntry[]) => entries.map((e) => e.id);
  const all = (l: ReturnType<typeof log>) => l.since(GROUP, null, Number.MAX_SAFE_INTEGER, "");

  it("keeps messages in the order they were sent, once each", async () => {
    const l = log();
    await l.append(GROUP, entry("b", clock - 2));
    await l.append(GROUP, entry("a", clock - 3));
    await l.append(GROUP, entry("b", clock - 2)); // LINE redelivered it
    assert.deepEqual(ids(await all(l)), ["a", "b"]);
  });

  it("gives a mention what came after the previous turn and before it, without itself", async () => {
    const l = log();
    for (const [id, at] of [["old", 1], ["x", 5], ["mention", 6], ["later", 9]] as const) {
      await l.append(GROUP, entry(id, clock - 10 + at));
    }
    assert.deepEqual(ids(await l.since(GROUP, clock - 10 + 1, clock - 10 + 6, "mention")), ["x"]);
    assert.deepEqual(ids(await l.since(GROUP, null, clock - 10 + 6, "mention")), ["old", "x"]);
  });

  it("forgets what a saved turn carries, and the file goes when nothing is left", async () => {
    const l = log();
    await l.append(GROUP, entry("a", clock - 3));
    await l.append(GROUP, entry("b", clock - 2));
    await l.consume(GROUP, clock - 3);
    assert.deepEqual(ids(await all(l)), ["b"]);
    await l.consume(GROUP, clock);
    assert.equal(existsSync(lineGroupLogFile(root, "lin", GROUP)!), false);
  });

  it("drops messages older than a day and keeps at most the newest 200", async () => {
    const l = log();
    await l.append(GROUP, entry("stale", clock - 25 * HOUR));
    await l.append(GROUP, entry("fresh", clock - 1));
    assert.deepEqual(ids(await all(l)), ["fresh"]);
    const busy = `C${"c".repeat(32)}`;
    const small = log({ maxEntries: 3 });
    for (let i = 0; i < 5; i += 1) await small.append(busy, entry(`m${i}`, clock - 10 + i));
    assert.deepEqual(ids(await small.since(busy, null, clock, "")), ["m2", "m3", "m4"]);
  });

  it("shortens a very long message", async () => {
    const l = log({ maxTextChars: 5 });
    await l.append(GROUP, entry("a", clock, "abcdefgh"));
    assert.equal((await all(l))[0]!.text, "abcde…");
  });

  it("removes an unsent message, and says whether it was there", async () => {
    const l = log();
    await l.append(GROUP, entry("a", clock - 2));
    await l.append(GROUP, entry("b", clock - 1));
    assert.equal(await l.remove(GROUP, "a"), true);
    assert.equal(await l.remove(GROUP, "a"), false);
    assert.deepEqual(ids(await all(l)), ["b"]);
  });

  it("forgets a group it left, and an agent's every group", async () => {
    const l = log();
    const other = `C${"b".repeat(32)}`;
    await l.append(GROUP, entry("a", clock));
    await l.append(other, entry("b", clock));
    await l.forget(GROUP);
    assert.deepEqual(await all(l), []);
    assert.deepEqual(ids(await l.since(other, null, clock, "")), ["b"]);
    await removeLineGroupLogs(root, "lin");
    assert.equal(existsSync(lineGroupLogDir(root, "lin")), false);
  });

  it("never names a file after an id that isn't one of LINE's", async () => {
    const l = log();
    assert.equal(lineGroupLogFile(root, "lin", "../../etc/passwd"), null);
    await l.append("../escape", entry("a", clock));
    assert.deepEqual(await l.since("../escape", null, clock, ""), []);
    assert.equal(existsSync(join(root, "config", "line-group-log", "escape.json")), false);
  });

  it("serializes writes to one group, so none is lost", async () => {
    const l = log();
    await Promise.all(Array.from({ length: 20 }, (_, i) => l.append(GROUP, entry(`m${i}`, clock - 100 + i))));
    assert.equal((await all(l)).length, 20);
  });
});
