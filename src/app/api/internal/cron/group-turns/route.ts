import { timingSafeEqual } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import { settleWaitingCards } from "@/lib/client-api/cards";
import { failStaleClientComputers } from "@/lib/client-api/computers";
import { deliverClientEvents, pruneClientEvents } from "@/lib/client-api/events";
import { CLIENT_FILE_SWEEP_MINUTE } from "@/lib/client-api/file-rules";
import { sweepClientFiles } from "@/lib/client-api/files";
import { FEED_EVENT_RETENTION_DAYS } from "@/lib/feed/turns/config";
import { runLeaseSweep, runTurnDispatch } from "@/lib/feed/turns/run";
import { pruneDiscussionEvents, pruneFeedEvents } from "@/lib/feed/turns/store";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 300;

const NO_STORE = { "Cache-Control": "no-store" } as const;

function timingSafeBearerMatch(secret: string, header: string | null): boolean {
  const token = typeof header === "string" ? header.replace(/^Bearer\s+/i, "").trim() : "";
  try {
    const a = Buffer.from(secret, "utf8");
    const b = Buffer.from(token, "utf8");
    if (a.length === 0 || a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function isAuthorized(request: NextRequest): boolean {
  const env = serverEnv();
  const authHeader = request.headers.get("authorization");
  const cronSecret = env.cronSecret;
  if (cronSecret && cronSecret.length >= 16 && timingSafeBearerMatch(cronSecret, authHeader)) {
    return true;
  }
  const gateway = env.runtimeGatewaySecret;
  if (gateway && gateway.length >= 16 && timingSafeBearerMatch(gateway, authHeader)) {
    return true;
  }
  return false;
}

/**
 * The durable half of the group turn dispatcher
 * (docs/plans/robust-group-chat.md). Every minute: probe turns whose agent
 * computer went quiet and restart the lost ones, deliver every turn with
 * something to deliver (the post route's kick is only the fast path), and
 * prune the catch-up logs. Covers every surface: groups, project and ticket
 * discussions, and client conversations, whose events it also sends. A no-op
 * until a conversation opts into the turn engine.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  // Decided before the work below, which can run past the minute.
  const sweepsClientFiles = new Date().getUTCMinutes() === CLIENT_FILE_SWEEP_MINUTE;
  const errors: string[] = [];
  const settle = async <T,>(label: string, work: () => Promise<T>): Promise<T | null> => {
    try {
      return await work();
    } catch (error) {
      errors.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  };
  // Sweep first, so a restarted turn is delivered in this same pass.
  const leases = await settle("leases", runLeaseSweep);
  const dispatch = await settle("dispatch", () => runTurnDispatch());
  const before = new Date(Date.now() - FEED_EVENT_RETENTION_DAYS * 86_400_000);
  const pruned = await settle("prune", () => pruneFeedEvents(supabaseAdmin(), before));
  const prunedDiscussions = await settle("prune discussions", () => pruneDiscussionEvents(supabaseAdmin(), before));
  // Client conversations (docs/client-api.md): after the dispatch, so a turn
  // that failed in this pass tells its client now, and every event that
  // waits for a retry gets its try.
  // A computer creation whose function died is failed here, before the send, so its client hears of it now.
  const staleComputers = await settle("stale client computers", () => failStaleClientComputers(supabaseAdmin()));
  // A connect card whose person finished signing in after closing our page: its client and its agent hear of it here.
  const clientCards = await settle("client cards", () => settleWaitingCards(supabaseAdmin()));
  const clientEvents = await settle("client events", () => deliverClientEvents());
  const prunedClientEvents = await settle("prune client events", () => pruneClientEvents(supabaseAdmin()));
  // Our copies of files sent with a message are kept a week. Listing storage for every agent computer a
  // client reaches is not a once-a-minute job: one pass an hour, and a missed one waits for the next.
  const sweptClientFiles = sweepsClientFiles ? await settle("sweep client files", () => sweepClientFiles(supabaseAdmin())) : null;
  return NextResponse.json(
    {
      ok: errors.length === 0, leases, dispatch, pruned, prunedDiscussions, staleComputers, clientCards, clientEvents,
      prunedClientEvents, sweptClientFiles, errors,
    },
    { headers: NO_STORE },
  );
}
