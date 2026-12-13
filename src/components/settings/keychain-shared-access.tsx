"use client";

import { Check, TriangleAlert, Users } from "lucide-react";
import * as React from "react";

import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { Button } from "@/components/ui/button";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import {
  SHARED_KEY_CATALOG,
  type ChatAudience,
  type SharedKeyAccessPayload,
  type SharedKeyAgentRow,
  type SharedKeyId,
  type SharedKeyView,
  type SharedKeyWho,
} from "@/lib/connections/shared-key-catalog";
import { useT } from "@/lib/i18n";
import { settingsKeys } from "@/lib/query/keys";
import { cn } from "@/lib/utils";

type T = ReturnType<typeof useT>;

/**
 * Keychain → Shared: who may use each shared key. Loaded once by the page, so a
 * list row and the detail pane agree. A failed change lands in `error`, and the
 * agent computer's answer replaces the view on success.
 */
export function useSharedKeyAccess({ reloadKey = 0 }: { reloadKey?: number }) {
  const apiFetch = useWorkspaceApi();
  const { data, tenantId, error, refresh, setData } = useRuntimeResource<SharedKeyAccessPayload | null>(
    settingsKeys.runtime("shared-key-access"),
    React.useCallback(
      async (id: string, signal: AbortSignal) => {
        const r = await apiFetch(`/api/admin/tenants/${id}/shared-key-access`, {
          cache: "no-store",
          signal,
        });
        if (!r.ok) {
          const body = (await r.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `HTTP ${r.status}`);
        }
        return (await r.json()) as SharedKeyAccessPayload;
      },
      [apiFetch],
    ),
  );
  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);

  const lastReload = React.useRef(reloadKey);
  React.useEffect(() => {
    if (reloadKey === lastReload.current) return;
    lastReload.current = reloadKey;
    void refresh();
  }, [reloadKey, refresh]);

  const change = React.useCallback(
    async (body: Record<string, unknown>): Promise<boolean> => {
      if (!tenantId) return false;
      setBusy(true);
      setOpError(null);
      try {
        const r = await apiFetch(`/api/admin/tenants/${tenantId}/shared-key-access`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify(body),
        });
        const payload = (await r.json().catch(() => ({}))) as SharedKeyAccessPayload & { error?: string };
        if (!r.ok) {
          setOpError(payload.error ?? `HTTP ${r.status}`);
          return false;
        }
        setData(payload);
        return true;
      } catch (err) {
        setOpError(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [apiFetch, setData, tenantId],
  );

  return {
    payload: data,
    loadError: error,
    canManage: data?.canManage ?? false,
    views: data?.supported ? data.keys : null,
    supported: data ? data.supported : null,
    busy,
    opError,
    clearError: () => setOpError(null),
    change,
  };
}

export type SharedKeyAccess = ReturnType<typeof useSharedKeyAccess>;

export function whoLabel(who: SharedKeyWho, t: T): string {
  return who === "approval" ? t("By approval") : t("All agents");
}

/** How a list row reads while someone's waiting on this key. */
export function askingLabel(view: SharedKeyView, canManage: boolean, t: T): string | null {
  if (view.asking === 0) return null;
  return canManage ? t("{count} asking for access", { count: view.asking }) : t("Waiting for approval");
}

export function chatAudienceLabel(
  audience: ChatAudience,
  ownerName: string | null,
  t: T,
): string {
  if (audience.kind === "everyone") return t("Everyone on this agent computer");
  const owner = ownerName ?? t("Its owner");
  if (audience.kind === "owner") return t("{owner} only", { owner });
  return t("{owner} and {count} more", { owner, count: audience.others });
}

function Callout({
  warn,
  children,
}: {
  warn?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex gap-2 rounded-lg border p-3 text-xs leading-5",
        warn && "border-amber-500/30 bg-amber-500/5",
      )}
    >
      {warn ? (
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-700 dark:text-amber-300" />
      ) : (
        <Users className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      )}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function AgentRow({
  row,
  canManage,
  busy,
  onState,
}: {
  row: SharedKeyAgentRow;
  canManage: boolean;
  busy: boolean;
  onState: (row: SharedKeyAgentRow, state: "approved" | "none" | "asked" | "cancel") => void;
}) {
  const t = useT();
  const owner = row.ownerName ?? t("No owner");
  const action = (label: string, state: "approved" | "none" | "asked" | "cancel", variant: "default" | "outline" | "ghost" = "ghost") => (
    <Button
      size="sm"
      variant={variant}
      className={cn("h-7 text-xs", variant === "ghost" && "text-muted-foreground")}
      disabled={busy}
      aria-label={`${label}: ${row.name}`}
      onClick={() => onState(row, state)}
    >
      {label}
    </Button>
  );

  let right: React.ReactNode;
  if (row.state === "own") {
    right = <span className="text-[11px] text-muted-foreground">{t("Uses its own key")}</span>;
  } else if (row.state === "open") {
    right = <span className="text-[11px] text-muted-foreground">{t("Can use it")}</span>;
  } else if (row.state === "approved") {
    right = (
      <>
        <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
          <Check className="size-3" />
          {t("Approved")}
        </span>
        {canManage ? action(t("Remove"), "none") : null}
      </>
    );
  } else if (row.state === "asked") {
    right = canManage ? (
      <>
        <span className="text-[11px] text-amber-700 dark:text-amber-300">{t("Asking")}</span>
        {action(t("Decline"), "none")}
        {action(t("Approve"), "approved", "default")}
      </>
    ) : (
      <>
        <span className="text-[11px] text-amber-700 dark:text-amber-300">{t("Waiting for approval")}</span>
        {action(t("Cancel"), "cancel")}
      </>
    );
  } else {
    right = canManage
      ? action(t("Approve"), "approved", "outline")
      : action(t("Ask for access"), "asked", "outline");
  }

  return (
    <li className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 border-t py-2.5">
      <span
        aria-hidden
        className="flex size-7 shrink-0 items-center justify-center rounded-full border bg-muted text-[11px] font-semibold"
      >
        {row.name.slice(0, 1).toUpperCase()}
      </span>
      <div className="min-w-0 flex-1 basis-40">
        <p className="truncate text-xs font-medium">{row.name}</p>
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t("{owner}'s agent. Chat: {audience}", {
            owner,
            audience: chatAudienceLabel(row.chat, row.ownerName, t),
          })}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">{right}</div>
    </li>
  );
}

/**
 * The bottom of a shared key's detail pane: who can use it, and for an owner or
 * admin the switch and approvals. Mount with `key={id}` so a half-finished
 * confirmation and the last note don't follow you to another key.
 */
export function SharedKeyAccessPanel({
  id,
  access,
}: {
  id: SharedKeyId;
  access: SharedKeyAccess;
}) {
  const t = useT();
  const [confirm, setConfirm] = React.useState<SharedKeyWho | null>(null);
  const [note, setNote] = React.useState<string | null>(null);

  if (access.supported === false) {
    return (
      <p className="border-t pt-4 text-xs leading-5 text-muted-foreground">
        {t("Update this agent computer to choose who can use this key.")}
      </p>
    );
  }
  const view = access.views?.[id];
  if (!view) {
    return access.loadError ? (
      <p className="border-t pt-4 text-xs text-rose-700 dark:text-rose-300">{access.loadError}</p>
    ) : null;
  }

  const { provider, staged, ownKey } = SHARED_KEY_CATALOG[id];
  const approval = view.who === "approval";
  const canManage = access.canManage;
  const eligible = view.agents.filter((row) => row.state !== "own");
  const gaining = eligible.filter((row) => row.state !== "approved");

  const apply = async (body: Record<string, unknown>, success: string) => {
    setNote(null);
    const ok = await access.change({ key: id, ...body });
    if (ok) setNote(success);
    return ok;
  };

  const chooseWho = (next: SharedKeyWho) => {
    setNote(null);
    access.clearError();
    if (next === view.who) {
      setConfirm(null);
      return;
    }
    const needsConfirm = next === "approval" ? eligible.length > 0 : staged && gaining.length > 0;
    if (needsConfirm) {
      setConfirm(next);
      return;
    }
    void applyWho(next, "none");
  };

  const applyWho = async (next: SharedKeyWho, keep: "keep" | "none") => {
    const success =
      next === "all"
        ? staged
          ? t("Every agent with the tool can use {provider} now.", { provider })
          : t("Every agent can use {provider} now.", { provider })
        : keep === "keep"
          ? t("Only approved agents can use {provider} now. The agents using it stay approved.", { provider })
          : t("Only agents you approve can use {provider} now. None are approved yet.", { provider });
    const ok = await apply({ action: "set-who", who: next, keep }, success);
    if (ok) setConfirm(null);
  };

  const onState = (row: SharedKeyAgentRow, state: "approved" | "none" | "asked" | "cancel") => {
    const agent = row.name;
    let success: string;
    if (state === "approved") success = t("{agent} can use {provider} now.", { agent, provider });
    else if (state === "asked") success = t("Asked. Owners and admins will see {agent}'s request on this key.", { agent });
    else if (state === "cancel") success = t("Request cancelled.");
    else if (row.state === "approved") {
      success = staged
        ? t("{agent}'s copy of the key was deleted. It could read the key while approved, so change the key at {provider} if you're unsure.", { agent, provider })
        : t("{agent} can no longer use {provider}.", { agent, provider });
    } else success = t("Declined. {agent} still has no {provider} key.", { agent, provider });
    void apply({ action: "set-agent", agent: row.slug, state }, success);
  };

  const showList = staged || approval;
  const toolHeading = staged
    ? canManage
      ? t("Agents with the {provider} tool", { provider })
      : t("Your agents with the {provider} tool", { provider })
    : canManage
      ? t("Agents")
      : t("Your agents");
  const ownKeyAgents = view.agents.filter((row) => row.state === "own");

  return (
    <div className="space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium">{t("Who can use it")}</span>
        {canManage ? (
          <div role="group" aria-label={t("Who can use it")} className="inline-flex overflow-hidden rounded-lg border">
            {(["all", "approval"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={view.who === option}
                disabled={access.busy}
                onClick={() => chooseWho(option)}
                className={cn(
                  "px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 [&+button]:border-l",
                  view.who === option
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {whoLabel(option, t)}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">{whoLabel(view.who, t)}</span>
        )}
      </div>

      {confirm === "approval" ? (
        <Callout warn>
          <p>
            {eligible.length === 1
              ? t("1 agent can use this key today. Keep it approved, or start with none?")
              : t("{count} agents can use this key today. Keep them approved, or start with none?", { count: eligible.length })}{" "}
            {staged
              ? t("Any you drop have their copy deleted, but they could read the key until now, so change it at {provider} if you're unsure.", { provider })
              : t("Any you drop stop working wherever they need this key.")}
          </p>
          <div className="mt-2.5 flex flex-wrap justify-end gap-1.5">
            <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={access.busy} onClick={() => setConfirm(null)}>
              {t("Cancel")}
            </Button>
            <Button size="sm" variant="outline" className="h-7 text-xs" disabled={access.busy} onClick={() => void applyWho("approval", "none")}>
              {t("Approve none")}
            </Button>
            <Button size="sm" className="h-7 text-xs" disabled={access.busy} onClick={() => void applyWho("approval", "keep")}>
              {t("Keep them approved")}
            </Button>
          </div>
        </Callout>
      ) : confirm === "all" ? (
        <Callout warn>
          <p>
            {gaining.length === 1
              ? t("1 more agent will get this key, and its commands can read it in plain text. So can anyone who can chat with it.")
              : t("{count} more agents will get this key, and their commands can read it in plain text. So can anyone who can chat with them.", { count: gaining.length })}
          </p>
          <div className="mt-2.5 flex flex-wrap justify-end gap-1.5">
            <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={access.busy} onClick={() => setConfirm(null)}>
              {t("Cancel")}
            </Button>
            <Button size="sm" className="h-7 text-xs" disabled={access.busy} onClick={() => void applyWho("all", "none")}>
              {t("Open to all agents")}
            </Button>
          </div>
        </Callout>
      ) : staged ? (
        <Callout warn>
          {approval
            ? t("An approved agent's commands can read this key in plain text, and so can anyone who can chat with that agent. Only approve agents you'd trust with the key itself.")
            : t("Every agent with the {provider} tool can read this key in plain text, and so can anyone who can chat with those agents.", { provider })}
        </Callout>
      ) : (
        <Callout>
          {approval ? t("Only approved agents can use this key.") : t("Every agent can use this key.")}{" "}
          {t("Agents never see it: their commands don't receive it.")}
        </Callout>
      )}

      {access.opError ? (
        <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{access.opError}</p>
      ) : null}
      {note ? (
        <p role="status" className="rounded-lg bg-muted px-3 py-2 text-xs leading-5">{note}</p>
      ) : null}

      {showList ? (
        <div>
          <h3 className="pb-1.5 text-xs font-medium">{toolHeading}</h3>
          {view.agents.length > 0 ? (
            <ul className="border-b">
              {view.agents.map((row) => (
                <AgentRow
                  key={row.slug}
                  row={row}
                  canManage={canManage}
                  busy={access.busy}
                  onState={onState}
                />
              ))}
            </ul>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              {canManage ? t("No agent has this tool yet.") : t("None of your agents have this tool yet.")}
            </p>
          )}
        </div>
      ) : ownKeyAgents.length > 0 ? (
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t("Using their own {provider} key instead: {agents}", {
            provider,
            agents: ownKeyAgents.map((row) => row.name).join(", "),
          })}
        </p>
      ) : null}

      {showList && ownKey ? (
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t("An agent can also have its own key: add one under Private.")}
        </p>
      ) : null}
    </div>
  );
}
