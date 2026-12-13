import { NextResponse, type NextRequest } from "next/server";

import {
  checkMacCodingWorktree,
  macCodingSecret,
  readMacCodingRun,
  startMacCodingRun,
  stopMacCodingRun,
} from "@/lib/local/coding-folder";
import { codingRunKey, codingRunKeyMatches, readCodingGrant } from "@/lib/local/coding-folder-grant";
import { isLocalEdition } from "@/lib/local-edition";

/**
 * POST /api/runtime/mac-folder/run
 *
 * The Mac app only. The far end of a coding agent's `claude` / `codex`
 * command when its chat works in a folder on the person's Mac
 * (apps/mastra-runtime/shims/mac-folder-relay.mjs): start the tool on the
 * Mac, read what it writes, stop it.
 *
 * The caller is a command inside the agent computer, which holds no secret
 * of ours, so it presents the signed pass its turn was given
 * (`/api/runtime/mac-folder/grant`). The folder and the agent come from the
 * pass. The command line comes from the caller and is rewritten by the Mac
 * app before anything starts (Claude Code on auto, Codex in its sandbox).
 * A pass that names a worktree starts every run there: the Mac app is asked
 * first whether it can, and a run it did not say started there is stopped,
 * so a run never falls back to the folder itself.
 *
 * Authorization: Bearer <pass>
 * Body: { action: "start", tool, args, stdin, claudeApiKey? } → { ok, id, key }
 *       { action: "read", id, key, offset, errOffset, waitMs } → { ok, out, err, … }
 *       { action: "stop", id, key }                         → { ok }
 * A refusal is `{ ok: false, code, message }` with status 200.
 *
 * `claudeApiKey`: the message was sent with API key on in the model picker,
 * and its command was given a relay key for the agent computer's Anthropic
 * key (apps/mastra-runtime/src/claude-api-turn.ts). Only for Claude Code, and
 * only a key made for the agent the pass names; the agent computer checks it
 * again on every request.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;
/** The task a run reads. A task file is a page or two; this is far above that. */
const MAX_STDIN_BASE64 = 6 * 1024 * 1024;
const MAX_ARGS = 64;
const RUN_ID_RE = /^[0-9a-f-]{36}$/;
/** A relay key's shape (apps/mastra-runtime/src/claude-api-relay.ts `CLAUDE_API_RELAY_TOKEN_RE`). */
const RELAY_KEY_RE = /^agentos-claude\.([a-z0-9-]{1,65})\.\d{10}\.[A-Za-z0-9_-]{43}$/;

function answer(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

export async function POST(request: NextRequest): Promise<Response> {
  const secret = isLocalEdition() ? macCodingSecret() : null;
  if (!secret) return answer({ error: "not found" }, 404);

  const header = request.headers.get("authorization") ?? "";
  const pass = header.startsWith("Bearer ") ? readCodingGrant(header.slice("Bearer ".length), secret) : null;
  if (!pass) return answer({ error: "unauthorized" }, 401);
  const { grant, expired } = pass;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const action = body?.action;

  if (action === "start") {
    if (expired) {
      return answer({
        ok: false,
        code: "expired",
        message: "This folder's pass has run out. Call mac_folder_open again, then run the command again.",
      });
    }
    const tool = body?.tool;
    const args = body?.args;
    const stdin = typeof body?.stdin === "string" ? body.stdin : "";
    if (
      (tool !== "claude" && tool !== "codex") ||
      !Array.isArray(args) ||
      args.length > MAX_ARGS ||
      !args.every((arg): arg is string => typeof arg === "string") ||
      stdin.length > MAX_STDIN_BASE64
    ) {
      return answer({ error: "tool, args and stdin are required" }, 400);
    }
    let claudeApiKey: string | undefined;
    if (body?.claudeApiKey !== undefined) {
      const key = typeof body.claudeApiKey === "string" ? body.claudeApiKey : "";
      if (tool !== "claude" || RELAY_KEY_RE.exec(key)?.[1] !== grant.agentSlug) {
        return answer({ error: "claudeApiKey is a relay key for this agent's Claude Code" }, 400);
      }
      claudeApiKey = key;
    }
    if (grant.worktree) {
      const checked = await checkMacCodingWorktree({ agentSlug: grant.agentSlug, folder: grant.folder, worktree: grant.worktree });
      if (!checked.ok) return answer(checked);
    }
    const started = await startMacCodingRun({
      tool, args, folder: grant.folder, agentSlug: grant.agentSlug, threadId: grant.threadId, stdin, claudeApiKey,
      ...(grant.worktree ? { worktree: grant.worktree } : {}),
    });
    if (!started.ok) return answer(started);
    return answer({ ok: true, id: started.id, key: codingRunKey(started.id, grant, secret) });
  }

  // A run that has started is read and stopped to its end, pass run out or not.
  const id = typeof body?.id === "string" && RUN_ID_RE.test(body.id) ? body.id : null;
  const key = typeof body?.key === "string" ? body.key : "";
  if (!id || !codingRunKeyMatches(key, id, grant, secret)) return answer({ error: "unauthorized" }, 401);

  if (action === "read") {
    return answer(
      await readMacCodingRun({
        id,
        offset: count(body?.offset),
        errOffset: count(body?.errOffset),
        waitMs: Math.min(count(body?.waitMs), 15_000),
      }),
    );
  }
  if (action === "stop") return answer(await stopMacCodingRun(id));
  return answer({ error: "unknown action" }, 400);
}
