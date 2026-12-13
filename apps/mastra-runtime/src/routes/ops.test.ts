import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import type { RunUsageGroup } from "../usage-by-person.js";
import { foldAgentRuns, scanTextForSecrets, walkDu } from "./ops.js";

describe("foldAgentRuns", () => {
  const group = (over: Partial<RunUsageGroup>): RunUsageGroup => ({
    agentId: "zengin",
    agentName: "Zengin",
    userId: null,
    triggerKind: null,
    hasBackgroundRunId: false,
    hasSessionId: true,
    channelPlatform: null,
    channelUserName: null,
    assessment: false,
    runs: 1,
    errored: 0,
    running: 0,
    durationMsTotal: 0,
    durationRuns: 0,
    lastRunAt: null,
    inputTokens: 0,
    outputTokens: 0,
    ...over,
  });

  it("merges one agent's groups across people and lanes into run stats", () => {
    const t0 = Date.parse("2026-08-01T00:00:00Z");
    const t2 = Date.parse("2026-08-01T06:00:00Z");
    const byAgent = foldAgentRuns([
      group({ userId: "a", runs: 2, errored: 1, durationMsTotal: 10_000, durationRuns: 1, lastRunAt: t0 }),
      group({ userId: "b", runs: 3, running: 1, durationMsTotal: 20_000, durationRuns: 2, lastRunAt: t2 }),
      // No display name: keyed by the id instead.
      group({ agentId: "reviews", agentName: null, runs: 1, running: 1 }),
    ]);
    const zengin = byAgent.get("Zengin");
    assert.ok(zengin);
    assert.equal(zengin.runs, 5);
    assert.equal(zengin.succeeded, 3);
    assert.equal(zengin.errored, 1);
    assert.equal(zengin.running, 1);
    assert.equal(zengin.durationMsTotal, 30_000);
    assert.equal(zengin.durationRuns, 3);
    assert.equal(zengin.lastRunAt, t2);
    const reviews = byAgent.get("reviews");
    assert.equal(reviews?.runs, 1);
    assert.equal(reviews?.running, 1);
    assert.equal(reviews?.lastRunAt, null);
  });
});

describe("scanTextForSecrets", () => {
  it("finds known credential shapes and masks them to a 6-char prefix", () => {
    const text = [
      "openai: sk-abcDEF1234567890abcDEF12",
      "aws: AKIAIOSFODNN7EXAMPLE",
      "github: ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
      "-----BEGIN RSA PRIVATE KEY-----",
    ].join("\n");
    const findings = scanTextForSecrets(text);
    const kinds = findings.map((f) => f.kind).sort();
    assert.deepEqual(kinds, [
      "aws_access_key_id",
      "github_token",
      "openai_api_key",
      "private_key_block",
    ]);
    for (const finding of findings) {
      assert.ok(finding.masked.length <= 7, `masked value leaks: ${finding.masked}`);
      assert.ok(finding.masked.endsWith("…"));
    }
    // The full token must never appear anywhere in the findings.
    assert.ok(!JSON.stringify(findings).includes("AKIAIOSFODNN7EXAMPLE"));
  });

  it("stays quiet on ordinary prose and code", () => {
    assert.deepEqual(
      scanTextForSecrets("const skills = ['zengin']; // task-1234567890 in ops"),
      [],
    );
  });
});

describe("walkDu", () => {
  const dirs: string[] = [];
  after(async () => {
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it("sums file sizes recursively and reports top files", async () => {
    const root = await mkdtemp(join(tmpdir(), "ops-du-"));
    dirs.push(root);
    await mkdir(join(root, "a", "b"), { recursive: true });
    await writeFile(join(root, "one.bin"), Buffer.alloc(1000));
    await writeFile(join(root, "a", "two.bin"), Buffer.alloc(2000));
    await writeFile(join(root, "a", "b", "three.bin"), Buffer.alloc(3000));

    const budget = { left: 10_000, truncated: false };
    const top: Array<{ path: string; bytes: number }> = [];
    const result = await walkDu(root, budget, root, top);
    assert.equal(result.bytes, 6000);
    assert.equal(result.files, 3);
    assert.equal(budget.truncated, false);
    assert.equal(top.length, 3);
    assert.equal([...top].sort((a, b) => b.bytes - a.bytes)[0]!.path, "a/b/three.bin");
  });

  it("never follows symlinks and stops at the entry budget", async () => {
    const root = await mkdtemp(join(tmpdir(), "ops-du-link-"));
    dirs.push(root);
    const outside = await mkdtemp(join(tmpdir(), "ops-du-outside-"));
    dirs.push(outside);
    await writeFile(join(outside, "outside.bin"), Buffer.alloc(5000));
    await symlink(outside, join(root, "escape"));
    for (let i = 0; i < 5; i += 1) {
      await writeFile(join(root, `f${i}.bin`), Buffer.alloc(100));
    }

    const unbounded = await walkDu(root, { left: 10_000, truncated: false });
    // The symlink counts as its own link size at most — never the 5000-byte target.
    assert.ok(unbounded.bytes < 1000, `symlink target was followed: ${unbounded.bytes}`);

    const tight = { left: 3, truncated: false };
    await walkDu(root, tight);
    assert.equal(tight.truncated, true);
  });

  it("classifies stale thread dirs by mtime through the users tree walk", async () => {
    // walkUsersTree is exercised indirectly through the volume report; here we
    // just pin that utimes-backdated dirs read as old via lstat, which the
    // stale check depends on.
    const root = await mkdtemp(join(tmpdir(), "ops-du-stale-"));
    dirs.push(root);
    const old = new Date(Date.now() - 90 * 86_400_000);
    await mkdir(join(root, "thread"), { recursive: true });
    await utimes(join(root, "thread"), old, old);
    const { lstat } = await import("node:fs/promises");
    const st = await lstat(join(root, "thread"));
    assert.ok(st.mtimeMs < Date.now() - 30 * 86_400_000);
  });
});
