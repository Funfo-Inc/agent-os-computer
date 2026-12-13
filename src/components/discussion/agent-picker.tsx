"use client";

import { Check, ChevronDown, MessageSquare, Search } from "lucide-react";
import * as React from "react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import type { MentionDirectory } from "@/components/shell/types";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { mentionablePeople } from "@/lib/discussion/mentionable-people";
import type { ParsedMention } from "@/lib/projects/mentions";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * How a surface sets the picker up. A Project's chat takes the defaults. It
 * sits at the start of the row above the composer, everywhere alike.
 */
export type DiscussionAgentPickerOptions = {
  /** What a message for nobody in particular is called here. Default: "Post to discussion". */
  unaddressedLabel?: string;
  /**
   * Agent slugs shown as pills however many agents the list holds: a task's
   * own agents, out of every agent the person may run. Others picked from
   * the list are named on the button beside them, as members are beside a
   * Project's agents. Without it, pills show only when the place has one to
   * three agents (a Project's or a group's own), and more collapse into the
   * list.
   */
  featured?: readonly string[];
  /**
   * The agent a private conversation is with: the Projects home's chat with
   * the Project Manager. Every message reaches it, so it leads as a pill that
   * stays ticked, and the list has no row for a message to nobody in
   * particular. Other agents stay in the list: picked, they are `@`-mentioned
   * and it hands the work over to them.
   */
  withAgent?: PickerAgent | null;
};

type PickerAgent = { slug: string; name: string; description?: string | null };

/**
 * Who the next message is for: any of the agents and members of a Project, a
 * group or a task, several at once, or who joins a private chat's agent.
 * Independent of the shared conversation; the composer keeps it in step with
 * the draft's `@` mentions.
 */
export function DiscussionAgentPicker({ directory, recipients, onChange, disabled, unaddressedLabel, featured, withAgent }: {
  directory: MentionDirectory;
  recipients: readonly ParsedMention[];
  onChange: (recipients: ParsedMention[]) => void;
  disabled?: boolean;
} & DiscussionAgentPickerOptions) {
  const t = useT();
  const nobody = unaddressedLabel ?? t("Post to discussion");
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const [fits, setFits] = React.useState(false);
  const container = React.useRef<HTMLDivElement>(null);
  const measure = React.useRef<HTMLDivElement>(null);
  const results = React.useRef<HTMLDivElement>(null);
  const chatAgent = withAgent ?? null;
  const agents = chatAgent ? directory.agents.filter((agent) => agent.slug !== chatAgent.slug) : directory.agents;
  // A private chat's own agent alone; otherwise every agent when there are a
  // few, or only the featured ones.
  const pillAgents: PickerAgent[] = chatAgent
    ? [chatAgent]
    : agents.length <= 3
      ? agents
      : featured
        ? agents.filter((agent) => featured.includes(agent.slug))
        : [];
  const names = pillAgents.map((agent) => agent.name).join("\n");
  React.useLayoutEffect(() => {
    const host = container.current;
    const row = measure.current;
    if (!host || !row) return;
    const update = () => setFits(row.scrollWidth <= host.clientWidth);
    const observer = new ResizeObserver(update);
    observer.observe(host);
    observer.observe(row);
    update();
    return () => observer.disconnect();
  }, [names]);
  const pills = pillAgents.length > 0 && fits;
  const normalized = search.trim().toLocaleLowerCase();
  const matches = (name: string, description = "") => `${name} ${description}`.toLocaleLowerCase().includes(normalized);
  const isSelected = (kind: ParsedMention["kind"], ref: string) =>
    recipients.some((recipient) => recipient.kind === kind && recipient.ref === ref);
  // Whoever is picked leads the list, moving there the moment it is ticked, so
  // the choice is visible at a glance. Array sort is stable: the picked keep
  // the list's order among themselves, and an unticked row goes back home.
  const lead = (kind: ParsedMention["kind"], ref: string) => (isSelected(kind, ref) ? 0 : 1);
  const filteredAgents = agents
    .filter((agent) => matches(agent.name, agent.description ?? ""))
    .sort((a, b) => lead("agent", a.slug) - lead("agent", b.slug));
  const people = mentionablePeople(directory)
    .filter((person) => matches(person.name ?? person.email ?? ""))
    .sort((a, b) => lead("user", a.userId) - lead("user", b.userId));
  // Choosing in the list keeps it open, so several recipients take one visit.
  const toggle = (next: ParsedMention) => {
    const adding = !isSelected(next.kind, next.ref);
    onChange(adding
      ? [...recipients, next]
      : recipients.filter((recipient) => recipient.kind !== next.kind || recipient.ref !== next.ref));
    // A pick moves to the top of the list: scroll there so it stays in sight.
    if (adding) results.current?.scrollTo({ top: 0 });
  };
  const clear = () => { onChange([]); setOpen(false); setSearch(""); };
  // Who the message reaches: a private chat's agent always, then the picked.
  const reached: ParsedMention[] = chatAgent
    ? [{ kind: "agent", ref: chatAgent.slug, label: chatAgent.name }, ...recipients]
    : [...recipients];
  const known: PickerAgent[] = chatAgent ? [chatAgent, ...agents] : agents;
  const selectedAgents = reached.flatMap((recipient) => {
    const agent = recipient.kind === "agent" ? known.find((entry) => entry.slug === recipient.ref) : null;
    return agent ? [agent] : [];
  });
  // The trigger names whoever the pills can't show: members beside pills,
  // everyone when the agents collapse into the list.
  const pilled = (slug: string) => pills && pillAgents.some((agent) => agent.slug === slug);
  const unseen = reached.filter((recipient) => recipient.kind !== "agent" || !pilled(recipient.ref));
  const unseenAgents = selectedAgents.filter((agent) => !pilled(agent.slug));
  const name = (recipient: ParsedMention) => recipient.label ?? recipient.ref;
  const summary = unseen.length > 1 ? `${name(unseen[0])} +${unseen.length - 1}` : unseen[0] ? name(unseen[0]) : "";
  const everyone = reached.map(name).join(", ") || nobody;
  const avatar = (slug: string, name: string) => <AgentAvatar slug={slug} name={name} px={20} className="size-5 shrink-0" />;
  const pillClass = "inline-flex min-h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs";
  const optionClass = "flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div ref={container} className="relative min-w-0 text-left">
      {/* Noninteractive intrinsic measurement: long/localized names also collapse. */}
      <div aria-hidden className="pointer-events-none invisible absolute inset-0 overflow-hidden"><div ref={measure} className="flex w-max gap-2">
        {pillAgents.map((agent) => <span key={agent.slug} className={pillClass}><span className="size-5" />{agent.name}<span className="size-3" /></span>)}
        <span className="w-9" />
      </div></div>
      <Popover open={open} onOpenChange={(value) => { setOpen(value); if (!value) setSearch(""); }}>
        <div className="flex min-w-0 items-center justify-start gap-2">
          {pills && pillAgents.map((agent) => {
            // Not a toggle: every message here reaches it.
            if (agent.slug === chatAgent?.slug) return <span key={agent.slug} className={cn(pillClass, "border-primary/50 bg-primary/5")} title={agent.description ?? agent.name}>
              {avatar(agent.slug, agent.name)}{agent.name}<Check className="size-3" />
            </span>;
            const selected = isSelected("agent", agent.slug);
            return <button key={agent.slug} type="button" disabled={disabled} aria-pressed={selected}
              onClick={() => toggle({ kind: "agent", ref: agent.slug, label: agent.name })}
              className={cn(pillClass, "focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50", selected ? "border-primary/50 bg-primary/5" : "border-border hover:bg-muted")}
              title={agent.description ?? agent.name}>
              {avatar(agent.slug, agent.name)}{agent.name}<Check className={cn("size-3", !selected && "invisible")} />
            </button>;
          })}
          <PopoverTrigger disabled={disabled} aria-label={`${t("Message recipient")}: ${everyone}`}
            className={cn(pillClass, "min-w-0 max-w-full hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50",
              pills && !summary && "justify-center px-2", summary && "border-primary/50 bg-primary/5")}>
            {unseenAgents.length > 0
              ? <span aria-hidden className="flex shrink-0 -space-x-1.5">
                {unseenAgents.slice(0, 3).map((agent) => <span key={agent.slug} className="rounded-full bg-background ring-2 ring-background">{avatar(agent.slug, agent.name)}</span>)}
              </span>
              : !pills && !summary && <MessageSquare className="size-4 shrink-0" />}
            {(summary || !pills) && <span className="truncate">{summary || nobody}</span>}
            <ChevronDown className="size-3.5 shrink-0" />
          </PopoverTrigger>
        </div>
        <PopoverContent side="bottom" className="w-80 max-w-[calc(100vw-2rem)] p-2" aria-label={t("Message recipient")}>
          <div className="mb-1 flex items-center gap-2 border-b px-2 pb-2">
            <Search className="size-4 text-muted-foreground" />
            <input autoFocus value={search} onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => { if (event.key === "ArrowDown") { event.preventDefault(); results.current?.querySelector<HTMLButtonElement>("button")?.focus(); } }}
              placeholder={t("Search agents or members…")} aria-label={t("Search agents or members…")}
              className="min-w-0 flex-1 bg-transparent py-1 text-sm outline-none" />
          </div>
          <div ref={results} className="max-h-72 overflow-y-auto" onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            const buttons = Array.from(results.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
            const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
            if (!buttons.length || index < 0) return;
            event.preventDefault();
            buttons[(index + (event.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length]?.focus();
          }}>
            {!normalized && !chatAgent && <button type="button" className={optionClass} onClick={clear} aria-pressed={recipients.length === 0}>
              <MessageSquare className="size-4" /><span className="flex-1">{nobody}</span>{recipients.length === 0 && <Check className="size-3.5" />}
            </button>}
            {filteredAgents.length > 0 && <p className="px-2 py-2 text-[10px] text-muted-foreground">{t("Agents")}</p>}
            {filteredAgents.map((agent) => <button key={agent.slug} type="button" className={optionClass}
              aria-pressed={isSelected("agent", agent.slug)}
              onClick={() => toggle({ kind: "agent", ref: agent.slug, label: agent.name })}>
              <span className="shrink-0">{avatar(agent.slug, agent.name)}</span><span className="min-w-0 flex-1"><span className="block truncate">{agent.name}</span>{agent.description && <span className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">{agent.description}</span>}</span>
              {isSelected("agent", agent.slug) && <Check className="size-3.5 shrink-0" />}
            </button>)}
            {people.length > 0 && <p className="px-2 py-2 text-[10px] text-muted-foreground">{t("Members")}</p>}
            {people.map((person) => <button key={person.userId} type="button" className={optionClass}
              aria-pressed={isSelected("user", person.userId)}
              onClick={() => toggle({ kind: "user", ref: person.userId, label: person.name ?? person.email ?? person.userId })}>
              <span className="min-w-0 flex-1 truncate">{person.name ?? person.email}</span>{isSelected("user", person.userId) && <Check className="size-3.5" />}
            </button>)}
            {normalized && !filteredAgents.length && !people.length && <p className="p-3 text-xs text-muted-foreground">{t("No matches.")}</p>}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
