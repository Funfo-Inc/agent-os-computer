"use client";

import { TriangleAlert } from "lucide-react";
import * as React from "react";

import { hasPublicExposure, type PublicExposure } from "@/lib/channels/public-exposure";
import { useLocale, useT } from "@/lib/i18n";

function joinList(items: string[], locale: string): string {
  try {
    return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(items);
  } catch {
    return items.join(", ");
  }
}

/**
 * Shown where an agent is opened to people outside the team (a LINE or
 * iMessage line that answers anyone, LINE groups, an email address): what a
 * stranger's message reaches on THIS agent, by name. Nothing when the agent
 * has no account, tool server or browser, so it is not noise on an agent made
 * for the public.
 *
 * A warning, not a block: opening the line is the owner's decision
 * (`src/lib/channels/public-exposure.ts`).
 */
export function PublicExposureWarning({ exposure }: { exposure: PublicExposure | null | undefined }) {
  const t = useT();
  const { locale } = useLocale();
  if (!exposure || !hasPublicExposure(exposure)) return null;
  const items = [
    // A lane's brand is its English name; the dictionary has the localized one.
    ...exposure.accounts.map((brand) => t(brand)),
    ...(exposure.toolServers ? [t("its MCP tools")] : []),
    ...(exposure.browser ? [t("its browser, with the sites it is signed in to")] : []),
  ];
  return (
    <p role="note" className="flex items-start gap-1.5 text-[11px] leading-4 text-amber-700 dark:text-amber-400">
      <TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0" />
      <span>
        {t(
          "Anyone who writes here can ask this agent to use {list}: read what is there and act with it. Use an agent made for the public instead, or remove these from this one.",
          { list: joinList(items, locale) },
        )}
      </span>
    </p>
  );
}
