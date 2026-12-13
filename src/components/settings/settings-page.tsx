"use client";

import type { ReactNode } from "react";
import { ChevronDown, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Shared settings chrome. The named container measures the content, not the shell. */
export function SettingsPage({
  title,
  description,
  actions,
  children,
  width = "form",
  fill = false,
}: {
  title: string;
  description: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  width?: "form" | "content" | "catalog" | "wide";
  fill?: boolean;
}) {
  return (
    <div className={cn("@container/settings min-h-0 flex-1 overflow-y-auto", fill && "md:flex md:overflow-hidden")}>
      <div className={cn(
        "@container/agent mx-auto flex w-full min-w-0 flex-col gap-6 px-5 py-8 @xl/settings:px-8 @xl/settings:py-10",
        { form: "max-w-3xl", content: "max-w-4xl", catalog: "max-w-5xl", wide: "max-w-6xl" }[width],
        fill && "md:min-h-0 md:flex-1",
      )}>
        <header className="flex shrink-0 flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 basis-64 space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            <div className="max-w-2xl text-sm leading-relaxed text-muted-foreground">{description}</div>
          </div>
          {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
        </header>
        {children}
      </div>
    </div>
  );
}

export function SettingsRefreshButton({ onClick, loading, disabled }: {
  onClick: () => void;
  loading: boolean;
  disabled?: boolean;
}) {
  const t = useT();
  return (
    <Tooltip>
      <TooltipTrigger render={
        <Button size="icon" variant="ghost" aria-label={t("Refresh")}
          onClick={onClick} disabled={loading || disabled} className="text-muted-foreground">
          <RefreshCw className={cn("size-4", loading && "animate-spin")} />
        </Button>
      } />
      <TooltipContent>{t("Refresh")}</TooltipContent>
    </Tooltip>
  );
}

/** Radio menus use the app's keyboard, focus, and portal behavior. */
export function SettingsSelect({ id, label, value, options, disabled, closeOnClick, onValueChange, className }: {
  id: string;
  label: string;
  value: string;
  options: Array<{ value: string; label: string; group?: string }>;
  disabled?: boolean;
  closeOnClick?: boolean;
  onValueChange: (value: string) => void;
  className?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={
        <Button id={id} variant="outline" disabled={disabled} aria-label={label}
          className={cn("h-9 w-full justify-between gap-4 font-normal @md/agent:w-auto @md/agent:min-w-44", className)}>
          <span className="truncate">{options.find((option) => option.value === value)?.label ?? value}</span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        </Button>
      } />
      <DropdownMenuContent align="start" className="min-w-56 max-w-[calc(100vw-2rem)]">
        <DropdownMenuRadioGroup value={value} onValueChange={onValueChange}>
          {[...new Set(options.map((option) => option.group))].map((group) => (
            <DropdownMenuGroup key={group ?? "ungrouped"}>
              {group ? <DropdownMenuLabel>{group}</DropdownMenuLabel> : null}
              {options.filter((option) => option.group === group).map((option) => (
                <DropdownMenuRadioItem key={option.value} value={option.value} closeOnClick={closeOnClick} className="wrap-anywhere py-2">
                  {option.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuGroup>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
