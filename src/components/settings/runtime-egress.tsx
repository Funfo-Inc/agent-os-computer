"use client";

import { ShieldX } from "lucide-react";

import { SettingsPage } from "@/components/settings/settings-page";
import { useT } from "@/lib/i18n";

/**
 * Egress allowlist — informational only.
 *
 * A genuinely-enforced outbound allowlist isn't possible on the managed runtime:
 * the platform has no per-service egress filtering, and in-container filtering is
 * bypassable by agent code (raw sockets). Real network-layer egress control needs
 * a dedicated (BYOC) deployment — see docs/runtime-sandbox-security.md
 * (egress is not enforceable on the managed cloud host). So this page explains the
 * gap instead of offering an editor that can't persist (the PUT route returns 410).
 */
export function RuntimeEgressSettings() {
  const t = useT();
  return (
    <SettingsPage title={t("Egress allowlist")}
      description={t("Control which internet hosts your agent computer can reach.")}>
      <section className="overflow-hidden rounded-xl border bg-card">
        <div className="flex items-start gap-4 p-5 @lg/agent:p-6">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-300">
            <ShieldX className="size-5" />
          </div>
          <div className="space-y-2">
            <h2 className="text-sm font-semibold">
              {t("Not available on this agent computer")}
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {t("This agent computer can reach any host on the internet. Outbound connections cannot be restricted here.")}
            </p>
          </div>
        </div>
        <div className="space-y-2 border-t bg-muted/20 p-5 @lg/agent:px-6">
          <h2 className="text-sm font-medium">{t("Need an enforced allowlist?")}</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {t("An enforced allowlist requires a dedicated deployment with network-level controls. Restrictions inside the agent computer can be bypassed by agent code.")}
          </p>
        </div>
      </section>
    </SettingsPage>
  );
}
