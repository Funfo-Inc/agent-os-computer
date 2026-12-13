"use client";

import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import * as React from "react";
import toast from "react-hot-toast";

import type { ReplyCardActions } from "@/components/discussion/live-reply-card";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { turnActionMessage, type TurnActionCode } from "@/lib/feed/turns/card-display";
import { useT } from "@/lib/i18n";

/**
 * Stop and Retry on a live card, for any turn-engine conversation. The
 * routes live under each surface (`…/turns/<turnId>/cancel|retry`) and answer
 * `{ error, code }` on refusal; the card's next state arrives through the
 * conversation's live stream, so success only nudges the caches.
 *
 * Who sees Stop is decided here only to keep it off cards the caller couldn't
 * stop — the turn's requester or an owner/admin; the server decides again.
 */

export function useTurnCardActions({
  enabled,
  turnsPath,
  invalidate,
  callerUserId,
  canStopAny,
  canRetry,
}: {
  enabled: boolean;
  /** e.g. `/api/feed/channels/<id>/turns`, `/api/projects/<id>/turns`, `/api/tasks/<id>/turns`. */
  turnsPath: string;
  /** Caches to refresh once the action went through. */
  invalidate: QueryKey[];
  callerUserId: string | null;
  /** The caller is an agent computer owner or admin, who may stop anyone's reply. */
  canStopAny: boolean;
  /** False where nothing can be asked again (an archived group). */
  canRetry: boolean;
}): ReplyCardActions | null {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const keys = React.useRef(invalidate);
  React.useEffect(() => {
    keys.current = invalidate;
  });

  return React.useMemo<ReplyCardActions | null>(() => {
    if (!enabled) return null;
    const call = async (turnId: string, action: "cancel" | "retry") => {
      let res: Response;
      try {
        res = await apiFetch(`${turnsPath}/${encodeURIComponent(turnId)}/${action}`, { method: "POST" });
      } catch {
        res = new Response(null, { status: 0 });
      }
      if (res.ok) {
        for (const key of keys.current) void queryClient.invalidateQueries({ queryKey: key });
        return;
      }
      const body = (await res.json().catch(() => null)) as { code?: unknown } | null;
      const code = typeof body?.code === "string" ? (body.code as TurnActionCode) : null;
      toast.error(turnActionMessage(action, res.status, code, t));
    };
    return {
      canStop: ({ card }) => canStopAny || (!!callerUserId && (card.requestedBy ?? card.mention) === callerUserId),
      canRetry,
      stop: (turnId) => call(turnId, "cancel"),
      retry: (turnId) => call(turnId, "retry"),
    };
  }, [enabled, apiFetch, turnsPath, queryClient, canStopAny, callerUserId, canRetry, t]);
}
