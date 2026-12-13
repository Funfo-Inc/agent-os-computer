"use client";

import { Check, Loader2 } from "lucide-react";
import * as React from "react";
import toast from "react-hot-toast";

import { SpecialistAvatar } from "@/components/agent-art/agent-avatar";
import { useRuntimeAgents } from "@/components/chat/hooks";
import { isPlainObject } from "@/components/chat/stream-parsers";
import { buildAgentChatUrl, ServiceLogoBadge } from "@/components/integrations/specialist-hub";
import { findMyInstanceId } from "@/components/integrations/specialist-instances";
import { buildSpecialistUrl, updateShellUrl } from "@/components/shell/navigation";
import { Button } from "@/components/ui/button";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useLocale, useT } from "@/lib/i18n";
import { DEFAULT_LOCALE } from "@/lib/i18n/locales";
import { getSpecialistTemplate } from "@/lib/specialists/templates";
import { addSpecialist } from "@/lib/specialists/add-from-client";
import type { SpecialistTemplate } from "@/lib/specialists/types";

/**
 * In-chat card for the `talent_offer` tool — the Agent Manager offering a
 * ready-made specialist from the Talent pool when someone asks it to find
 * someone, instead of hand-building a lookalike (runtime talent-pool.ts).
 *
 * Drawn from the call args and the specialist catalog the client already
 * ships; the viewer's own team is the source of truth for what the button
 * says, the same lookup the Talent pool's cards use — so a viewer who
 * already has the specialist gets "Chat" (the rule: an on-team specialist
 * is a conversation, never "Open"), and a shared-thread viewer sees their
 * own state, not the asker's. An instant specialist is added right here
 * through the Talent pool's own add route; one that needs an agent computer
 * integration installed first opens its Talent pool sheet instead, where
 * that install flow lives.
 */

type TalentOfferArgs = { specialist: string; reason: string | null };

function argsFromParameters(parameters: unknown): TalentOfferArgs | null {
  if (!isPlainObject(parameters)) return null;
  const specialist = typeof parameters.specialist === "string" ? parameters.specialist.trim() : "";
  if (!specialist) return null;
  const reason = typeof parameters.reason === "string" ? parameters.reason.trim() : "";
  return { specialist, reason: reason || null };
}

/** The tool's own verdict: `ok: false` (unknown or coming-soon id) means no card. */
function resultRefused(result: string | undefined): boolean {
  const text = result?.trim();
  if (!text?.startsWith("{")) return false;
  try {
    const parsed = JSON.parse(text) as unknown;
    return isPlainObject(parsed) && parsed.ok === false;
  } catch {
    return false;
  }
}

/**
 * Whether the card can draw this call: a specialist the catalog knows, and a
 * call the runtime didn't refuse. Otherwise the generic tool card shows the
 * refusal like any other tool result.
 */
export function talentOfferCardRenders(parameters: unknown, result: string | undefined): boolean {
  const args = argsFromParameters(parameters);
  return Boolean(args && getSpecialistTemplate(args.specialist) && !resultRefused(result));
}

export function CopilotTalentOfferCard({
  parameters,
  result,
}: {
  parameters: unknown;
  result?: string;
}) {
  const args = argsFromParameters(parameters);
  const template = args ? getSpecialistTemplate(args.specialist) : null;
  if (!args || !template || resultRefused(result)) return null;
  return <TalentOfferCard template={template} reason={args.reason} />;
}

function TalentOfferCard({
  template,
  reason,
}: {
  template: SpecialistTemplate;
  reason: string | null;
}) {
  const t = useT();
  const { locale } = useLocale();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const { fleetAgents, refreshAgents } = useRuntimeAgents();
  const [busy, setBusy] = React.useState(false);
  const [justAdded, setJustAdded] = React.useState(false);

  const copy = template.copy[locale as keyof typeof template.copy] ?? template.copy[DEFAULT_LOCALE];
  const instanceId = findMyInstanceId(fleetAgents, template.slug);
  const onTeam = instanceId !== null || justAdded;
  const needsTalentPool = template.provision.kind === "cli";

  const openTalentPool = () => updateShellUrl(buildSpecialistUrl(workspaceSlug, template.slug));

  const addToTeam = async () => {
    setBusy(true);
    try {
      await addSpecialist(apiFetch, template);
      await refreshAgents();
      window.dispatchEvent(new Event("agent-os:agent-saved"));
      setJustAdded(true);
      toast.success(t("{name} added to your team.", { name: copy.name }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-tool-card="true"
      data-tool-name="talent_offer"
      data-tool-status={onTeam ? "on-team" : "offered"}
      className="my-2 max-w-md overflow-hidden rounded-xl border bg-card shadow-sm"
    >
      <div className="flex items-start gap-3 px-3 pt-3">
        <div className="relative size-11 shrink-0">
          <SpecialistAvatar slug={template.slug} title={copy.name} px={44} tight />
          {template.logo ? <ServiceLogoBadge src={template.logo} className="size-5" /> : null}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold tracking-tight">{copy.name}</div>
          <div className="mt-0.5 flex items-baseline gap-1.5 text-[11px] text-muted-foreground">
            <span className="min-w-0 truncate">{t(template.category)}</span>
            <span aria-hidden className="opacity-40">
              ·
            </span>
            <span className="shrink-0">{t("Talent pool")}</span>
          </div>
        </div>
      </div>
      <div className="space-y-2 px-3 pt-2 pb-3">
        <p className="line-clamp-3 text-xs leading-5 text-muted-foreground">{copy.description}</p>
        {reason ? <p className="text-xs leading-5">{reason}</p> : null}
        <div className="flex items-center justify-between gap-3 pt-1">
          {onTeam ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
              <Check className="size-3.5" />
              {t("On your team")}
            </span>
          ) : template.comingSoon ? (
            <span className="text-xs text-muted-foreground">{t("Coming soon")}</span>
          ) : (
            <Button type="button" variant="ghost" size="sm" className="-ml-2" onClick={openTalentPool}>
              {t("Details")}
            </Button>
          )}
          {onTeam ? (
            <Button
              type="button"
              size="sm"
              disabled={!instanceId}
              onClick={() => instanceId && updateShellUrl(buildAgentChatUrl(workspaceSlug, instanceId))}
            >
              {t("Chat")}
            </Button>
          ) : template.comingSoon ? null : needsTalentPool ? (
            <Button type="button" size="sm" onClick={openTalentPool}>
              {t("Add in Talent pool")}
            </Button>
          ) : (
            <Button type="button" size="sm" disabled={busy} onClick={addToTeam}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {busy ? t("Adding…") : t("Add to team")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
