import { Hono } from "hono";
import { stream } from "hono/streaming";
import { randomUUID } from "node:crypto";
import { CodingActivity, type CodingCli } from "./coding-activity.js";

// The live steps of a coding CLI run (coding-activity.ts), read by the chat that
// started it. A reconnect gets the latest snapshot. Keep completed runs briefly
// for a returning reader, bounded independently of how often the tenant runs a
// coding agent.
const recent = new Map<string, { sessionId: string; activity: CodingActivity }>();
const finished = new Map<string, ReturnType<typeof setTimeout>>();
const RETAIN_MS = 60 * 60 * 1000;
const MAX_FINISHED = 64;

function forget(id: string) {
  clearTimeout(finished.get(id));
  finished.delete(id);
  recent.delete(id);
}

/** `cli` null: the first line of the log says which CLI wrote it. */
export function openCodingActivity(sessionId: string, cli?: CodingCli | null) {
  const id = randomUUID();
  const activity = new CodingActivity(cli);
  recent.set(id, { sessionId, activity });
  return {
    id,
    activity,
    finish(exitCode: number | null, stopped: boolean) {
      activity.finish(exitCode, stopped);
      finished.set(id, setTimeout(forget, RETAIN_MS, id).unref());
      if (finished.size > MAX_FINISHED) forget(finished.keys().next().value!);
    },
  };
}

export function getCodingActivity(sessionId: string, id: string) {
  const item = recent.get(id);
  return item?.sessionId === sessionId ? item.activity : undefined;
}

// Mounted at /admin/claude-activity: the path the web app has called since Claude Code was the only CLI shown.
export const codingActivityRoutes = new Hono().get("/:sessionId/:id", (c) => {
  const activity = getCodingActivity(c.req.param("sessionId"), c.req.param("id"));
  if (!activity) return c.notFound();
  c.header("Content-Type", "application/x-ndjson");
  c.header("Cache-Control", "no-store, no-transform");
  return stream(c, async (out) => {
    let sent = -1;
    let lastWrite = 0;
    // Bound the lifetime of a single authorized connection. Reopening it
    // checks thread access again and immediately sends the latest snapshot.
    const until = Date.now() + 45_000;
    while (!out.aborted && !c.req.raw.signal.aborted && Date.now() < until) {
      if (sent !== activity.revision) {
        sent = activity.revision;
        const terminal = activity.snapshot.status !== "running";
        await out.writeln(JSON.stringify(activity.snapshot));
        if (terminal) break;
        lastWrite = Date.now();
      } else if (Date.now() - lastWrite >= 10_000) {
        await out.writeln("");
        lastWrite = Date.now();
      }
      await out.sleep(400);
    }
  });
});
