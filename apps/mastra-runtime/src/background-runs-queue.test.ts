import assert from "node:assert/strict";
import { test } from "node:test";

import { queuedRunExpiry } from "./background-runs-util.js";

/**
 * A queued run waits on one of two things, and the scheduler must not
 * confuse them: a follow-up queued behind its own chat's still-running reply
 * is not slot-starved. Before the split, every follow-up on a chat whose
 * reply outlived the 120 s slot timeout was failed — and its text and
 * attachments with it (2026-09-07: five PDFs sent behind a
 * 27-minute OCR run, never seen by the agent).
 */

const SLOT_MS = 120_000;
const THREAD_MS = 60 * 60_000;
const T0 = Date.UTC(2026, 8, 7, 7, 55, 43);

function at(offsetMs: number, overrides: Partial<Parameters<typeof queuedRunExpiry>[0]> = {}) {
  return queuedRunExpiry({
    createdAtMs: T0,
    nowMs: T0 + offsetMs,
    threadLockHeld: false,
    lastThreadBlockedAtMs: null,
    slotTimeoutMs: SLOT_MS,
    threadWaitTimeoutMs: THREAD_MS,
    ...overrides,
  });
}

test("a run waiting for a slot with the lock free fails after the slot timeout", () => {
  assert.equal(at(SLOT_MS), null);
  const expiry = at(SLOT_MS + 1_000);
  assert.equal(expiry?.kind, "slot");
  assert.equal(expiry?.waitedSeconds, 121);
  assert.equal(expiry?.message, "queue_timeout: waited 121s without a runtime slot");
});

test("a run queued behind its chat's running reply outlives the slot timeout", () => {
  // 27 minutes behind the lock — the live case — is nowhere near the ceiling.
  assert.equal(at(27 * 60_000, { threadLockHeld: true }), null);
  assert.equal(at(THREAD_MS, { threadLockHeld: true }), null);
});

test("the thread wait still has a ceiling, worded as a thread wait", () => {
  const expiry = at(THREAD_MS + 1_000, { threadLockHeld: true });
  assert.equal(expiry?.kind, "thread");
  assert.equal(expiry?.waitedSeconds, 3601);
  assert.equal(
    expiry?.message,
    "queue_timeout: waited 3601s for the previous reply on this chat to finish",
  );
});

test("the slot clock restarts when the lock frees, not at createdAt", () => {
  // Queued 27 minutes behind the lock; the lock freed a moment ago. Measured
  // from createdAt this would fail on the very tick the run could finally
  // start — the note of when it was last seen blocked is what prevents that.
  const blockedUntil = T0 + 27 * 60_000;
  assert.equal(
    at(27 * 60_000 + 250, { lastThreadBlockedAtMs: blockedUntil }),
    null,
  );
  // …and once the lock is free it is on the slot clock like any other run.
  const expiry = at(27 * 60_000 + SLOT_MS + 1_000, { lastThreadBlockedAtMs: blockedUntil });
  assert.equal(expiry?.kind, "slot");
  assert.equal(expiry?.waitedSeconds, 121);
});

test("an infinite timeout disables its clock only", () => {
  assert.equal(at(10 * SLOT_MS, { slotTimeoutMs: Number.POSITIVE_INFINITY }), null);
  assert.equal(
    at(10 * THREAD_MS, { threadLockHeld: true, threadWaitTimeoutMs: Number.POSITIVE_INFINITY }),
    null,
  );
  // The other clock keeps ticking.
  assert.equal(at(SLOT_MS + 1_000, { threadWaitTimeoutMs: Number.POSITIVE_INFINITY })?.kind, "slot");
});
