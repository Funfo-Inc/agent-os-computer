"use client";

import * as React from "react";

import { ToolDetails } from "@/components/agents/tool-details";
import type { CapabilityItem } from "@/components/agents/capability-chips";
import { ToolsIcon } from "@/components/icons/emblems";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/i18n";
import { toolDisplayCopy } from "@/lib/tools/display-copy";
import { isRetiredToolId } from "@/lib/tools/retired-tools";

export function AgentProfileTools({ items }: { items: CapabilityItem[] }) {
  const { locale, t } = useLocale();
  const tools = React.useMemo(() => {
    const ids = [...new Set(items.map((item) => item.id))].filter((id) => !isRetiredToolId(id));
    return ids.map((id) => ({ id, ...toolDisplayCopy(id, locale) }));
  }, [items, locale]);
  if (tools.length === 0) return null;

  return (
    <section aria-label={t("Agent tools")} className="space-y-3">
      <h2 className="text-xs font-medium text-muted-foreground">
        {t("Tools")}<span className="ml-2 tabular-nums">{tools.length}</span>
      </h2>
      <ul className="flex flex-wrap gap-2">
        {tools.map((tool) => (
          <li key={tool.id} className="min-w-0 max-w-full">
            <ToolDetails tool={tool} trigger={
              <Button type="button" variant="outline" aria-label={t("View details for {name}", { name: tool.label })}
                className="h-auto max-w-full rounded-full py-1.5 text-left text-xs font-normal text-muted-foreground hover:text-foreground">
                <ToolsIcon className="size-3.5 shrink-0" />
                <span className="break-words whitespace-normal">{tool.label}</span>
              </Button>
            } />
          </li>
        ))}
      </ul>
    </section>
  );
}
