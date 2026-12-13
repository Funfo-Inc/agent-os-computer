"use client";

import { ArrowRight, KeyRound } from "lucide-react";
import * as React from "react";

import { useRuntimeAgents } from "@/components/chat/hooks";
import { missingKeysTarget } from "@/components/chat/missing-keys-target";
import { openLocalModelStep } from "@/components/onboarding/local/open-model-step";
import { requestKeychainKey, type KeySettingsItem } from "@/components/settings/keychain-providers";
import { useRuntimeSecretStatus } from "@/components/settings/use-runtime-secret-status";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SidebarMenuButton } from "@/components/ui/sidebar";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import {
  collectKeyRequirements,
  requiredKeyForModel,
  unmetKeyRequirements,
} from "@/lib/models/provider-keys";

/**
 * An independent button directly above the account avatar. The popover lists
 * missing keys and opens the setup destination for the selected workspace.
 *
 * FAILS CLOSED — nothing renders unless the key status is positively KNOWN.
 * "No key set" and "status not loaded yet" are indistinguishable from a bare
 * key lookup, so a slow request (or a runtime mid-boot, or an embed viewer who
 * may not read workspace config at all) would otherwise be reported as every
 * key missing. `ready` requires a fetch that actually succeeded, and the agent
 * roster must have loaded too — its models and tools are what determine which
 * keys are needed in the first place.
 */
export function MissingKeysRailButton({ onOpenSettings }: { onOpenSettings: (item: KeySettingsItem) => void }) {
  const t = useT();
  const runtimeAgents = useRuntimeAgents();
  const { keys: setKeys, ready } = useRuntimeSecretStatus();
  const [open, setOpen] = React.useState(false);

  const known = ready && setKeys !== null && !runtimeAgents.loading;

  const { missingKeys, modelKeys } = React.useMemo(() => {
    if (!known || !setKeys) return { missingKeys: [], modelKeys: new Set<string>() };
    const standardAgents = runtimeAgents.fleetAgents
      .filter((agent) => agent.kind !== "serverless")
      .map((agent) => ({
        // Slug included so an agent running on its OWN key for a per-agent
        // capable secret (Exa) doesn't keep the workspace warning alight.
        id: agent.id,
        name: agent.name,
        model: agent.llmProvider,
        toolNames: agent.toolNames,
      }));
    return {
      missingKeys: unmetKeyRequirements(collectKeyRequirements(standardAgents), setKeys).map(
        (req) => req.usage.key,
      ),
      // The keys the agents' models are billed to: in the Mac app a missing
      // one is set on the model step, where a ChatGPT plan is chosen too.
      modelKeys: new Set(
        standardAgents
          .map((agent) => requiredKeyForModel(agent.model))
          .filter((key): key is string => key !== null),
      ),
    };
  }, [known, runtimeAgents.fleetAgents, setKeys]);

  if (missingKeys.length === 0) return null;

  const label = t("API keys needed");

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <SidebarMenuButton
            aria-label={label}
            className="mx-auto size-8! justify-center rounded-full bg-amber-500/10 p-0! text-amber-700 hover:bg-amber-500/20 hover:text-amber-800 focus-visible:ring-ring dark:text-amber-400 dark:hover:text-amber-300"
          >
            <KeyRound className="size-4" aria-hidden="true" />
          </SidebarMenuButton>
        }
      />
      <PopoverContent side="right" align="end" className="w-72 p-3">
        <div className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
          <KeyRound className="size-3.5 shrink-0" />
          {label}
        </div>
        <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
          {t("Agents can't respond until their API keys are set.")}
        </p>
        <div
          className="mt-1.5 break-all font-mono text-[10px] text-muted-foreground"
          title={missingKeys.join(", ")}
        >
          {missingKeys.join(", ")}
        </div>
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            setOpen(false);
            const target = missingKeysTarget({
              local: isLocalEdition(),
              missingKeys,
              modelKeys,
            });
            if (!target) return;
            // In the Mac app, with only a model missing: the model step.
            if (target.kind === "model-step") {
              openLocalModelStep();
              return;
            }
            // An open Providers or Keychain switches to the key, and one
            // opening now starts on it.
            requestKeychainKey(target.key);
            onOpenSettings(target.item);
          }}
          className="mt-2.5 w-full gap-1 border-amber-500/40"
        >
          {t("Add keys")}
          <ArrowRight className="size-3" />
        </Button>
      </PopoverContent>
    </Popover>
  );
}
