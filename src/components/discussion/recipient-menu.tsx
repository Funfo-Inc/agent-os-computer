"use client";

import { AtSign } from "lucide-react";
import { useRef } from "react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import type { MentionDirectory } from "@/components/shell/types";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { mentionablePeople } from "@/lib/discussion/mentionable-people";
import { useT } from "@/lib/i18n";
import type { ParsedMention } from "@/lib/projects/mentions";

type RecipientOption = {
  value: string;
  mention: ParsedMention;
  avatarUrl?: string | null;
};

function RecipientAvatar({ option }: { option?: RecipientOption }) {
  if (!option) return <AtSign className="size-4 shrink-0" />;
  const name = option.mention.label || option.mention.ref;
  return option.mention.kind === "agent" ? (
    <span className="flex size-5 shrink-0 items-center justify-center" aria-hidden>
      <AgentAvatar slug={option.mention.ref} name={name} px={20} />
    </span>
  ) : (
    <Avatar className="size-5 shrink-0" aria-hidden>
      {option.avatarUrl && <AvatarImage src={option.avatarUrl} alt="" />}
      <AvatarFallback className="text-[9px]">{name.slice(0, 1).toUpperCase()}</AvatarFallback>
    </Avatar>
  );
}

/** Uses the shared menu so recipients have the same keyboard and visual behavior as other app actions. */
export function DiscussionRecipientMenu({
  directory,
  recipient,
  onChange,
  disabled,
}: {
  directory: MentionDirectory;
  recipient: ParsedMention | null;
  onChange: (recipient: ParsedMention | null) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const restoreTriggerFocus = useRef(false);
  const agents: RecipientOption[] = directory.agents.map((agent) => ({
    value: `agent:${agent.slug}`,
    mention: { kind: "agent", ref: agent.slug, label: agent.name || agent.slug },
  }));
  const people: RecipientOption[] = mentionablePeople(directory).map((person) => ({
    value: `user:${person.userId}`,
    mention: { kind: "user", ref: person.userId, label: person.name ?? person.email ?? person.userId },
    avatarUrl: person.avatarUrl,
  }));
  const value = recipient ? `${recipient.kind}:${recipient.ref}` : "";
  const known = [...agents, ...people].find((option) => option.value === value);
  // Keep a seeded recipient visible even while the directory is loading.
  const selected = known ?? (recipient ? { value, mention: recipient } : undefined);
  const label = selected ? selected.mention.label || selected.mention.ref : t("Mention");
  const renderOption = (option: RecipientOption) => (
    <DropdownMenuRadioItem key={option.value} value={option.value} closeOnClick label={option.mention.label || option.mention.ref} className="gap-2 py-2 text-xs [@media(pointer:coarse)]:min-h-11">
      <RecipientAvatar option={option} />
      <span className="min-w-0 truncate" title={option.mention.label || option.mention.ref}>
        {option.mention.label || option.mention.ref}
      </span>
    </DropdownMenuRadioItem>
  );

  return (
    <DropdownMenu
      onOpenChange={(open, details) => {
        if (open) restoreTriggerFocus.current = false;
        else if (details.reason === "escape-key" || details.reason === "item-press") {
          // A trailing pointer-leave event must not discard the keyboard close.
          restoreTriggerFocus.current = true;
        }
      }}
      onOpenChangeComplete={(open) => {
        // Restore focus after the portal and its focus guards finish closing.
        if (!open && restoreTriggerFocus.current) {
          triggerRef.current?.focus({ preventScroll: true });
          restoreTriggerFocus.current = false;
        }
      }}
    >
      <DropdownMenuTrigger
        ref={triggerRef}
        disabled={disabled}
        aria-label={`${t("Message recipient")}: ${label}`}
        title={t("Mention a teammate or agent")}
        className="flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-md px-1.5 text-xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-muted data-popup-open:text-foreground disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
      >
        <RecipientAvatar option={selected} />
        <span className="truncate">{label}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={8}
        aria-label={t("Message recipient")}
        className="w-72 max-w-[calc(100vw-2rem)] [font-family:var(--font-geist-sans),ui-sans-serif,system-ui,sans-serif]"
      >
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => onChange([...agents, ...people, ...(selected ? [selected] : [])].find((option) => option.value === next)?.mention ?? null)}
        >
          <DropdownMenuRadioItem value="" closeOnClick className="gap-2 py-2 text-xs [@media(pointer:coarse)]:min-h-11">
            <span className="flex size-5 items-center justify-center"><AtSign className="size-4 text-muted-foreground" /></span>
            {t("No mention")}
          </DropdownMenuRadioItem>
          {selected && !known && renderOption(selected)}
          {agents.length > 0 && (
            <DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-[11px] font-normal">{t("Agents")}</DropdownMenuLabel>
              {agents.map(renderOption)}
            </DropdownMenuGroup>
          )}
          {people.length > 0 && (
            <DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-[11px] font-normal">{t("Members")}</DropdownMenuLabel>
              {people.map(renderOption)}
            </DropdownMenuGroup>
          )}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
