"use client";

import { ChevronRight } from "lucide-react";
import * as React from "react";
import { McpIcon, SkillsIcon, ToolsIcon } from "@/components/icons/emblems";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useT } from "@/lib/i18n";
import { isRetiredToolId } from "@/lib/tools/retired-tools";

export type CapabilityItem = { id: string; name: string };

export type CapabilityChipKind = "tools" | "skills" | "mcp";

/**
 * What this agent can do, as three compact counters: tools, skills, MCP
 * clients. They ride the identity row of both agent headers, next to the
 * handle and model — the same line that answers "what is this agent", which
 * is the question a capability count is part of.
 *
 * Two click behaviors, chosen by the surface: without `onOpen` each chip
 * opens an inline dropdown listing the individual items (the chat hub — a
 * read-only surface). With `onOpen` the chip is a plain button that hands
 * the click to the caller — the settings page routes it to the tab where
 * that capability is managed.
 */
export function CapabilityChips({
  toolItems,
  skillItems,
  mcpItems,
  onOpen,
}: {
  toolItems: CapabilityItem[];
  skillItems: CapabilityItem[];
  mcpItems: CapabilityItem[];
  onOpen?: (kind: CapabilityChipKind) => void;
}) {
  const t = useT();
  const visibleToolItems = toolItems.filter((item) => !isRetiredToolId(item.id));
  return (
    <>
      {visibleToolItems.length > 0 ? (
        <CapabilityChip
          icon={<ToolsIcon className="size-3" />}
          label={t("{count} tools", { count: visibleToolItems.length })}
          title={t("Agent tools")}
          items={visibleToolItems}
          onOpen={onOpen ? () => onOpen("tools") : undefined}
        />
      ) : null}
      {skillItems.length > 0 ? (
        <CapabilityChip
          icon={<SkillsIcon className="size-3" />}
          label={t("{count} skills", { count: skillItems.length })}
          title={t("Agent skills")}
          items={skillItems}
          onOpen={onOpen ? () => onOpen("skills") : undefined}
        />
      ) : null}
      {mcpItems.length > 0 ? (
        <CapabilityChip
          icon={<McpIcon className="size-3" />}
          label={t("{count} MCP", { count: mcpItems.length })}
          title={t("MCP clients")}
          items={mcpItems}
          onOpen={onOpen ? () => onOpen("mcp") : undefined}
        />
      ) : null}
    </>
  );
}

function CapabilityChip({
  icon,
  label,
  title,
  items,
  onOpen,
}: {
  icon: React.ReactNode;
  label: string;
  title: string;
  items: CapabilityItem[];
  onOpen?: () => void;
}) {
  const chipClassName =
    "inline-flex items-center gap-1 rounded-full bg-muted px-2 py-1 transition-colors hover:bg-muted/80 hover:text-foreground";
  const chipBody = (
    <>
      {icon}
      <span>{items.length}</span>
      <ChevronRight className="size-3" />
    </>
  );
  if (onOpen) {
    return (
      <button
        type="button"
        onClick={onOpen}
        className={chipClassName}
        aria-label={`${title}: ${label}`}
        title={label}
      >
        {chipBody}
      </button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            className={chipClassName}
            aria-label={`${title}: ${label}`}
            title={label}
          />
        }
      >
        {chipBody}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={8} className="w-72 p-2">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-2">{title}</DropdownMenuLabel>
          {items.map((item) => (
            <div
              key={item.id}
              className="flex items-center gap-2 rounded-md px-2 py-1.5"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-medium">{item.name}</div>
                <div className="truncate font-mono text-[10px] text-muted-foreground">
                  {item.id}
                </div>
              </div>
            </div>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
