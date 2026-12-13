"use client";

import { ArrowRight, KeyRound } from "lucide-react";
import * as React from "react";

import { useRuntimeSecretStatus } from "@/components/settings/use-runtime-secret-status";
import { Button } from "@/components/ui/button";
import {
  PreviewCard,
  PreviewCardContent,
  PreviewCardTrigger,
} from "@/components/ui/preview-card";
import { missingKeysTarget } from "@/components/chat/missing-keys-target";
import { openLocalModelStep } from "@/components/onboarding/local/open-model-step";
import { openKeySettings } from "@/components/settings/open-key-settings";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { isLocalEdition } from "@/lib/local-edition";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { formatModelDisplayName } from "@/lib/models/display-name";
import {
  collectKeyRequirements,
  requiredKeyForModel,
  unmetKeyRequirements,
} from "@/lib/models/provider-keys";

type MissingKeysAgent = {
  /** The agent's slug, when known — lets a per-agent key (Exa) count as set. */
  id?: string;
  name: string;
  model: string | null | undefined;
  toolNames?: string[];
};

/**
 * Inline notice on the chat surfaces: when the agent the user is about to
 * message depends on a runtime secret key that isn't set, sending is
 * pointless — the model call would just fail. Non-blocking (navigation and
 * agent switching keep working); the sidebar card carries the same warning
 * workspace-wide.
 *
 * `variant="badge"` collapses the notice to a small amber key pill (for
 * placement in a corner); hovering it reveals the full notice in a preview
 * card, and clicking it jumps straight to Settings → Keychain, opened on the
 * key this agent is missing.
 *
 * Fails closed: unknown key status (asleep runtime, cold start, no runtime
 * yet) renders nothing.
 */
export function MissingKeysNotice({
  agent,
  className,
  variant = "inline",
}: {
  agent: MissingKeysAgent | null;
  className?: string;
  variant?: "inline" | "badge";
}) {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  // Fails closed: warn only once the status is positively known, never
  // while it is still loading (see useRuntimeSecretStatus).
  const { keys: setKeys, ready } = useRuntimeSecretStatus();

  const missing = React.useMemo(() => {
    if (!ready || !setKeys || !agent) return [];
    return unmetKeyRequirements(collectKeyRequirements([agent]), setKeys);
  }, [agent, ready, setKeys]);

  // Providers or Keychain, opened on this agent's missing key. In the Mac app
  // an agent missing only its model opens the model step (`missingKeysTarget`).
  const goToSecrets = React.useCallback(() => {
    const modelKey = requiredKeyForModel(agent?.model);
    const target = missingKeysTarget({
      local: isLocalEdition(),
      missingKeys: missing.map((req) => req.usage.key),
      modelKeys: new Set(modelKey ? [modelKey] : []),
    });
    if (!target) return;
    if (target.kind === "model-step") {
      openLocalModelStep();
      return;
    }
    openKeySettings(workspaceSlug, target.key);
  }, [agent?.model, missing, workspaceSlug]);

  if (!agent || missing.length === 0) return null;

  const body = (
    <div className="flex flex-wrap items-start gap-2.5">
      <KeyRound className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300" />
      <div className="min-w-0 flex-1 text-left">
        <div className="text-sm font-medium text-amber-800 dark:text-amber-200">
          {t("API key needed to chat")}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {t(
            "{name} can't respond until the API key it depends on is added to this agent computer.",
            { name: agent.name },
          )}
        </p>
        <ul className="mt-1.5 space-y-1">
          {missing.map(({ usage, agents: dependents }) => (
            <li key={usage.key} className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-xs">
              <code className="rounded border bg-background px-1.5 py-0.5 font-mono text-[11px] font-medium">
                {usage.key}
              </code>
              <span className="text-muted-foreground">
                {usage.provider} · {t("Used for")}:{" "}
                {dependents
                  .flatMap((dependent) => dependent.via)
                  .map(formatModelDisplayName)
                  .join(", ")}
              </span>
              <a
                href={usage.consoleUrl}
                target="_blank"
                rel="noreferrer"
                className="text-muted-foreground underline underline-offset-2 hover:text-foreground"
              >
                {t("Get a key")}
              </a>
            </li>
          ))}
        </ul>
      </div>
      <Button
        size="sm"
        variant="outline"
        className="gap-1.5 border-amber-500/40"
        onClick={goToSecrets}
      >
        {t("Add keys")}
        <ArrowRight className="size-3.5" />
      </Button>
    </div>
  );

  if (variant === "badge") {
    return (
      <PreviewCard>
        <PreviewCardTrigger
          delay={150}
          closeDelay={150}
          render={
            <button
              type="button"
              aria-label={t("API key needed to chat")}
              onClick={goToSecrets}
              className={cn(
                "inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-800 transition-colors hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 dark:text-amber-200",
                className,
              )}
            >
              <KeyRound className="size-3.5" aria-hidden />
              {missing.length > 1 ? missing.length : null}
            </button>
          }
        />
        <PreviewCardContent
          side="top"
          align="end"
          className="w-[26rem] max-w-[calc(100vw-2rem)] border-amber-500/40 p-0"
        >
          {/* Tint layered inside the popup: putting bg-amber-500/10 on the
              popup itself replaces the solid bg-popover (tailwind-merge),
              leaving a see-through card. */}
          <div className="rounded-[inherit] bg-amber-500/10 p-3">{body}</div>
        </PreviewCardContent>
      </PreviewCard>
    );
  }

  return (
    <div
      className={cn(
        "rounded-lg border border-amber-500/40 bg-amber-500/10 p-3",
        className,
      )}
    >
      {body}
    </div>
  );
}
