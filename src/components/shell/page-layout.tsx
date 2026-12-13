"use client";

import type * as React from "react";
import { Clock } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import type { NavModule } from "@/components/shell/navigation";
import { useT } from "@/lib/i18n";

export function SectionCard({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <section className="@container/card rounded-lg border bg-card">
      <header className="flex flex-col items-start gap-2 border-b px-4 py-2.5 @md/card:flex-row @md/card:items-center @md/card:justify-between">
        <h2 className="shrink-0 text-sm font-semibold">{t(title)}</h2>
        {action ? <div className="min-w-0 max-w-full">{action}</div> : null}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}


export function WorkspacePage({
  title,
  subtitle,
  action,
  children,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <div className="@container/agent min-h-0 flex-1 overflow-y-auto p-4">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <h1 className="text-lg font-semibold tracking-tight">{t(title)}</h1>
            {subtitle && (
              <p className="text-xs text-muted-foreground">{t(subtitle)}</p>
            )}
          </div>
          {action && <div className="ml-auto flex items-center gap-2">{action}</div>}
        </div>
        {children}
      </div>
    </div>
  );
}


export function ModulePlaceholder({ module }: { module: NavModule }) {
  const t = useT();
  const Icon = module.icon;
  const nextItems = module.sections
    .flatMap((section) => section.items)
    .filter((item) => !item.hidden)
    .slice(0, 6);
  return (
    <div className="flex flex-1 flex-col gap-4 p-4">
      <div className="flex items-center gap-3 rounded-xl border bg-card p-4">
        <div className="flex aspect-square size-10 items-center justify-center rounded-lg bg-muted">
          <Icon className="size-5 text-muted-foreground" />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold tracking-tight">
            {t(module.label)}
          </h1>
          <p className="text-xs text-muted-foreground">
            {t("Coming soon. We are focusing the beta on Inbox, Agents, and Drive first.")}
          </p>
        </div>
      </div>
      <section className="rounded-lg border bg-card p-4">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Clock className="size-4 text-muted-foreground" />
          {t("Planned surface")}
        </div>
        <p className="mt-1 max-w-2xl text-xs text-muted-foreground">
          {t("This route stays in navigation so the product map is visible, but the working beta implementation will land after the primary workflows are wired.")}
        </p>
        <div className="mt-4 grid gap-2 @md:grid-cols-2 @2xl:grid-cols-3">
          {nextItems.map((item) => {
            const ItemIcon = item.icon;
            return (
              <div
                key={item.label}
                className="flex items-center gap-3 rounded-md border bg-background px-3 py-2"
              >
                <ItemIcon className="size-4 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">
                    {t(item.label)}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {t("Coming soon")}
                  </div>
                </div>
                {item.badge && (
                  <Badge variant="secondary" className="h-5 text-[10px]">
                    {t(item.badge)}
                  </Badge>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
