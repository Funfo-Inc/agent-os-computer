import "server-only";

import { loadWorkspaceDirectory } from "@/lib/feed/directory";
import { directoryNameMap, type ProjectDirectory } from "@/lib/projects/directory";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

import { TURN_DELIVERY_TIMEOUT_MS, TURN_DISPATCH_BATCH, TURN_PROBE_BATCH, TURN_PROBE_TIMEOUT_MS } from "./config";
import { turnFailureBody, turnFailureKind } from "./copy";
import { agentosTurnProbePath, agentosWebhookPath, classifyDeliveryResponse, turnDeliveryBody } from "./delivery";
import { buildTurnPrompt } from "./discussion-prompt";
import { afterTurnReply } from "./reply-effects";
import { loadRuntimeTurn } from "./runtime-auth";
import {
  dispatchTurns,
  sweepExpiredTurns,
  type DeliveryResult,
  type DispatchSummary,
  type LeaseSummary,
  type ProbeResult,
} from "./dispatch";
import {
  cancelTurn,
  claimExpiredTurns,
  completeTurn,
  claimTurnDeliveries,
  extendTurnLease,
  markTurnDelivered,
  markTurnDeliveryFailed,
  redeliverTurn,
} from "./store";
import type { TurnDelivery, TurnSnapshot } from "./types";

/**
 * The dispatcher and lease sweep with their real dependencies: Postgres for
 * every state change, the tenant's agent computer for delivery and probes.
 * Called from the post route's `after()` kick (one tenant) and from the
 * one-minute cron (everyone).
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

function log(message: string, detail?: unknown): void {
  console.error(message, detail instanceof Error ? detail.message : detail);
}

type Directory = { directory: ProjectDirectory; names: Map<string, string> };

/** Each tenant's directory and display names, loaded once per pass. */
function directoryCache(admin: SupabaseAdmin) {
  const cache = new Map<string, Promise<Directory>>();
  return (tenantId: string): Promise<Directory> => {
    let entry = cache.get(tenantId);
    if (!entry) {
      entry = loadWorkspaceDirectory(admin, tenantId)
        .catch((): ProjectDirectory => ({ people: [], agents: [] }))
        .then((directory) => ({ directory, names: directoryNameMap(directory) }));
      cache.set(tenantId, entry);
    }
    return entry;
  };
}

function agentName(names: ReadonlyMap<string, string>, slug: string): string {
  return names.get(`agent:${slug}`) ?? slug;
}

async function deliverTurn(admin: SupabaseAdmin, delivery: TurnDelivery, { directory, names }: Directory): Promise<DeliveryResult> {
  const prompt = await buildTurnPrompt(admin, delivery, directory, names);
  if (!prompt.ok) {
    log(`[feed turns] turn ${delivery.turn.id} not delivered: ${prompt.error}`);
    // A follow-up from someone who lost access stays in the group as
    // context; the running turn carries on without it.
    return prompt.skip ? { ok: true } : { ok: false, error: prompt.error, retryable: false };
  }
  try {
    const { response } = await tenantRuntimeFetch(delivery.turn.tenant_id, agentosWebhookPath(delivery.turn.agent_slug), {
      method: "POST",
      body: JSON.stringify(turnDeliveryBody(delivery, names, prompt.prompt)),
      signal: AbortSignal.timeout(TURN_DELIVERY_TIMEOUT_MS),
    });
    // Drained either way: the agent computer's activity lease ends with the body.
    const detail = await response.text().catch(() => "");
    return classifyDeliveryResponse(response.status, response.ok ? "" : detail);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error), retryable: true };
  }
}

/** A passive read: a sleeping agent computer answers "asleep", and a sleeping one runs nothing. */
async function probeTurn(turn: TurnSnapshot): Promise<ProbeResult> {
  try {
    const { response } = await tenantRuntimeFetch(turn.tenant_id, agentosTurnProbePath(turn.id), {
      signal: AbortSignal.timeout(TURN_PROBE_TIMEOUT_MS),
    });
    const body = (await response.json().catch(() => null)) as { alive?: unknown; outcome?: unknown; error?: unknown } | null;
    if (!response.ok) return "gone";
    if (body?.alive === true) return "alive";
    const outcome = body?.outcome;
    if (outcome === "done" || outcome === "failed" || outcome === "stopped") {
      return { ended: outcome, error: typeof body?.error === "string" ? body.error : null };
    }
    return "gone";
  } catch {
    return "gone";
  }
}

export async function runTurnDispatch(opts: { tenantId?: string | null } = {}): Promise<DispatchSummary> {
  const admin = supabaseAdmin();
  const directoryFor = directoryCache(admin);
  return dispatchTurns({
    claim: () => claimTurnDeliveries(admin, { limit: TURN_DISPATCH_BATCH, tenantId: opts.tenantId }),
    deliver: async (delivery) => deliverTurn(admin, delivery, await directoryFor(delivery.turn.tenant_id)),
    markDelivered: (turnId, messageIds) => markTurnDelivered(admin, turnId, messageIds),
    markFailed: async (delivery, failure) => {
      const { names } = await directoryFor(delivery.turn.tenant_id);
      const failureBody = turnFailureBody(
        turnFailureKind(failure.error),
        delivery.turn.locale,
        agentName(names, delivery.turn.agent_slug),
      );
      return markTurnDeliveryFailed(admin, delivery.turn.id, { ...failure, failureBody });
    },
    cancel: (turnId) => cancelTurn(admin, turnId),
    log,
  });
}

export async function runLeaseSweep(): Promise<LeaseSummary> {
  const admin = supabaseAdmin();
  const directoryFor = directoryCache(admin);
  return sweepExpiredTurns({
    claimExpired: () => claimExpiredTurns(admin, TURN_PROBE_BATCH),
    probe: probeTurn,
    extend: (turnId) => extendTurnLease(admin, turnId),
    // The agent computer finished this turn but couldn't report it. Whoever
    // was waiting behind it is delivered by the dispatch pass that follows
    // the sweep (cron/group-turns).
    complete: async (turn, ended) => {
      const { names } = await directoryFor(turn.tenant_id);
      const finish = await completeTurn(admin, {
        turnId: turn.id,
        outcome: ended.ended,
        error: ended.error,
        failureBody:
          ended.ended === "failed" ? turnFailureBody("lost", turn.locale, agentName(names, turn.agent_slug)) : null,
      });
      if (finish.changed && ended.ended === "done") {
        const closed = await loadRuntimeTurn(admin, turn.id);
        if (closed) await afterTurnReply(admin, closed);
      }
    },
    redeliver: async (turn) => {
      const { names } = await directoryFor(turn.tenant_id);
      return redeliverTurn(admin, turn.id, {
        error: "the agent computer stopped reporting progress",
        failureBody: turnFailureBody("lost", turn.locale, agentName(names, turn.agent_slug)),
      });
    },
    log,
  });
}
