"use client";

import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import * as React from "react";
import toast from "react-hot-toast";

import { useAgentRowPatch } from "@/components/chat/hooks";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import { formatModelDisplayName } from "@/lib/models/display-name";
import { isOpenAiApiGroup, MODEL_GROUPS, type ModelGroup } from "@/lib/models/model-catalog";
import { settingsKeys } from "@/lib/query/keys";
import { cn } from "@/lib/utils";

/**
 * The model an agent runs on, shown and (where the caller may edit the agent)
 * changed in place.
 *
 * Two jobs, one component, because they belong to the same line of UI:
 *
 *   - **Reading it.** `formatModelDisplayName` strips the provider prefix for
 *     API-key lanes but keeps `codex/*` whole — `codex/gpt-5.6-sol` runs on
 *     the workspace's ChatGPT subscription while `openai/gpt-5.6-sol` bills
 *     its OpenAI API key, and the prefix is what tells them apart.
 *   - **Changing it.** The full picker (agent detail → Model tab) is a page of
 *     cards; the surfaces that only show a model — the chat panel, the
 *     organization list — get this dropdown instead, saving through the same
 *     `PATCH /api/agents/<slug>` the tab uses.
 */

/** Everything a save needs, normalized across `Agent` and `RuntimeAgentRow`. */
export type AgentModelTarget = {
  slug: string;
  model: string | null;
  /**
   * Server-computed right to change the model — the caller's edit right, or
   * an agent computer owner/admin on any agent. False renders the label
   * alone, no dropdown.
   */
  canChangeModel: boolean;
};

export function ModelLabel({
  model,
  className,
  /** Rendered when the agent has no model recorded. */
  fallback,
}: {
  model: string | null | undefined;
  className?: string;
  fallback?: React.ReactNode;
}) {
  const name = formatModelDisplayName(model);
  if (!name) return <>{fallback ?? null}</>;
  return (
    <span className={cn("inline-flex min-w-0 items-center", className)}>
      <span className="truncate">{name}</span>
    </span>
  );
}

/**
 * Is a ChatGPT (Codex) subscription connected for this workspace? Gates the
 * `codex/*` options. Fails open: a failed or forbidden read leaves it unknown
 * (`null`) rather than locking a lane the workspace may well have.
 *
 * Two shared queries, so the page reads it once however many pickers it
 * shows. The organization list has a picker in every row, and each one used
 * to read the tenant list and the status for itself: two requests per agent
 * on every load, which also held up whatever the page asked for next.
 */
export function useCodexSubscriptionConnected(): boolean | null {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();

  // Same key and same answer as `useRuntimeResource`'s tenant lookup.
  const tenantQuery = useQuery({
    queryKey: settingsKeys.workspace(workspaceSlug),
    enabled: Boolean(workspaceSlug),
    queryFn: async ({ signal }) => {
      const r = await apiFetch("/api/admin/tenants", { cache: "no-store", signal });
      if (!r.ok) throw new Error(`Failed to load agent computer: HTTP ${r.status}`);
      const body = (await r.json()) as { tenants: Array<{ id: string; slug: string }> };
      return body.tenants.find((tenant) => tenant.slug === workspaceSlug)?.id ?? null;
    },
  });
  const tenantId = tenantQuery.data ?? null;
  const statusQuery = useQuery({
    queryKey: [...settingsKeys.runtime("codex-oauth-connected"), tenantId],
    enabled: Boolean(tenantId),
    // A refused read is an answer ("unknown"), not something to ask again.
    retry: false,
    queryFn: async ({ signal }) => {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/codex-oauth`, {
        cache: "no-store",
        signal,
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = (await r.json()) as { status?: string };
      return d?.status === "active";
    },
  });

  return statusQuery.data ?? null;
}

/**
 * The OpenAI API group, folded while a ChatGPT subscription is connected: the
 * subscription group above it runs the same models, so listing both doubles a
 * long list. It starts open when the agent is on one of its models, so the
 * picked model is never hidden, and stays open or shut once toggled. An
 * unknown connection (`null`, still loading or refused) folds nothing.
 *
 * Shared by this dropdown and the Model tab's cards (agent-detail/llm.tsx).
 */
export function useOpenAiApiFold(
  currentModel: string | null | undefined,
  codexConnected: boolean | null,
) {
  const [openOverride, setOpenOverride] = React.useState<boolean | null>(null);
  const current = (currentModel ?? "").trim();
  const folds = (group: ModelGroup) => codexConnected === true && isOpenAiApiGroup(group);
  const isOpen = (group: ModelGroup) =>
    !folds(group) || (openOverride ?? group.options.some((option) => option.id === current));
  const toggle = (group: ModelGroup) => setOpenOverride(!isOpen(group));
  return { folds, isOpen, toggle };
}

export function AgentModelPicker({
  agent,
  className,
  align = "start",
  fallback,
}: {
  agent: AgentModelTarget;
  className?: string;
  align?: "start" | "center" | "end";
  /** Shown in place of the model name when the agent has none. */
  fallback?: React.ReactNode;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const patchAgentRow = useAgentRowPatch();
  const codexConnected = useCodexSubscriptionConnected();
  const [saving, setSaving] = React.useState<string | null>(null);
  const current = (agent.model ?? "").trim();
  const fold = useOpenAiApiFold(current, codexConnected);

  const save = React.useCallback(
    async (model: string) => {
      setSaving(model);
      try {
        const res = await apiFetch(`/api/agents/${encodeURIComponent(agent.slug)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          // Model ONLY. The lists are deliberately absent: the runtime reads
          // each as `input.tool_names ?? <stored>` (agents.ts), and the control
          // plane forwards this body verbatim, so an omitted list keeps what is
          // stored while a SENT list replaces it wholesale. Echoing them from
          // this cache would publish a snapshot that can already be stale — an
          // agent_update that attached a skill mid-turn, or a row mirrored
          // while the agent computer slept — and silently detach it.
          body: JSON.stringify({ slug: agent.slug, model }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
          throw new Error(
            typeof body?.error === "string" ? body.error : `save failed ${res.status}`,
          );
        }
        // Land the new model in the shared agent cache right away — every
        // surface reading it (this one, the org list, the detail page) is fed
        // by that one query — then let the usual saved-event refetch confirm.
        patchAgentRow(agent.slug, { model });
        if (typeof window !== "undefined") {
          window.dispatchEvent(new Event("agent-os:agent-saved"));
        }
        // The dropdown has closed by now and the row it changed may be off
        // screen, so the toast is the only confirmation the save landed. The
        // display name already carries the lane: `codex/*` ids show whole.
        toast.success(
          t("Model changed to {model}", { model: formatModelDisplayName(model) }),
        );
      } catch (err) {
        // Errors go to a toast, not into the popup: selecting an item closes
        // the menu, so anything rendered inside it paints into an unmounted
        // tree and the failure is invisible — the row simply keeps its old
        // model and looks like it saved.
        toast.error(
          t("Couldn't change the model: {reason}", {
            reason: err instanceof Error ? err.message : String(err),
          }),
        );
      } finally {
        setSaving(null);
      }
    },
    [agent, apiFetch, patchAgentRow, t],
  );

  if (!agent.canChangeModel) {
    return (
      <ModelLabel
        model={agent.model}
        className={className}
        fallback={fallback}
      />
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            data-testid="agent-model-picker"
            title={t("Change model")}
            aria-label={t("Change model")}
            // The picker often sits inside a row that is itself a button (the
            // organization list opens the agent on click / Enter). Keep both
            // gestures local so choosing a model never also navigates away.
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") event.stopPropagation();
            }}
            className={cn(
              "inline-flex min-w-0 max-w-full items-center gap-1 rounded-md px-1 py-0.5 text-left transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
              className,
            )}
          >
            <ModelLabel model={agent.model} fallback={fallback ?? t("Pick a model")} />
            {saving ? (
              <Loader2 className="size-3 shrink-0 animate-spin" />
            ) : (
              <ChevronDown className="size-3 shrink-0 opacity-60" />
            )}
          </button>
        }
      />
      {/* The popup renders in a portal, but React propagates SYNTHETIC events
          up the component tree, not the DOM tree — so a click or an Enter
          inside the menu still reaches the row that owns this picker (the
          organization list makes each row a button). Both gestures are stopped
          here, not just the click: choosing a model with the keyboard used to
          save AND navigate to the agent page. */}
      <DropdownMenuContent
        align={align}
        className="w-72"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") event.stopPropagation();
        }}
      >
        {MODEL_GROUPS.map((group, index) => {
          const isCodex = group.options.some((option) => option.id.startsWith("codex/"));
          const codexLocked = isCodex && codexConnected === false;
          const open = fold.isOpen(group);
          return (
            <DropdownMenuGroup key={group.provider}>
              {index > 0 ? <DropdownMenuSeparator /> : null}
              {fold.folds(group) ? (
                // A row that opens the group in place; the menu stays open.
                <DropdownMenuItem
                  closeOnClick={false}
                  aria-expanded={open}
                  onClick={() => fold.toggle(group)}
                  className="gap-1 text-[11px] text-muted-foreground"
                >
                  <ChevronRight
                    className={cn("size-3 transition-transform", open && "rotate-90")}
                  />
                  <span className="flex-1 font-medium">{group.provider}</span>
                  <span>{t("{count} models", { count: group.options.length })}</span>
                </DropdownMenuItem>
              ) : (
                <DropdownMenuLabel className="text-[11px] text-muted-foreground">
                  {group.provider}
                </DropdownMenuLabel>
              )}
              {codexLocked ? (
                <p className="px-2 pb-1 text-[10px] leading-4 text-amber-700 dark:text-amber-400">
                  {t(
                    isLocalEdition()
                      ? "Turn on your ChatGPT plan in Settings → Providers to use these."
                      : "Connect a ChatGPT subscription in Settings → Providers to use these.",
                  )}
                </p>
              ) : null}
              {(open ? group.options : []).map((option) => {
                const active = option.id === current;
                return (
                  <DropdownMenuItem
                    key={option.id}
                    disabled={codexLocked || saving !== null}
                    onClick={() => {
                      if (active) return;
                      void save(option.id);
                    }}
                    className="gap-2"
                  >
                    <Check
                      className={cn("size-3.5 shrink-0", active ? "opacity-100" : "opacity-0")}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium">
                        {option.label}
                      </span>
                      <span className="block truncate font-mono text-[10px] text-muted-foreground">
                        {option.id}
                      </span>
                    </span>
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuGroup>
          );
        })}
        {current && !MODEL_GROUPS.some((g) => g.options.some((o) => o.id === current)) ? (
          <>
            <DropdownMenuSeparator />
            <p className="px-2 py-1.5 text-[11px] leading-4 text-muted-foreground">
              {t("Now on a custom model: {model}", { model: current })}
            </p>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
