import { cn } from "@/lib/utils";

const tones = {
  card: "bg-background shadow-sm ring-1 ring-foreground/5 hover:ring-foreground/10 dark:bg-foreground/5 dark:ring-foreground/10 dark:hover:bg-foreground/10",
  accent: "agent-os-thread-selection inset-ring inset-ring-[var(--button-primary-end)]/35",
  filled: "bg-sidebar-accent text-sidebar-accent-foreground",
  flat: "hover:bg-sidebar-accent/60",
  /** No background of its own: the row around it carries the tone (`listRowToneClassName`). */
  plain: "",
};

/**
 * The selected and hover backgrounds for a row that holds a card and more
 * under it (a coding chat's folder and PR line), so the whole row reads as one
 * card. The card inside takes the `plain` tone.
 */
export function listRowToneClassName(selected: boolean): string {
  return cn("rounded-md transition-colors", selected ? "agent-os-thread-selection" : tones.flat);
}

export type ListCardTone = keyof typeof tones;

/**
 * Shared row layout for the Inbox and Recents. Each list picks its tones and vertical padding.
 */
export function listCardClassName({
  tone,
  className,
}: {
  tone: ListCardTone;
  className?: string;
}): string {
  return cn(
    "flex w-full min-w-0 flex-col gap-1 rounded-md px-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
    tones[tone],
    className,
  );
}

/** The card's small grey line: what the row is and when (above the title in the Inbox, below it in Recents). */
export const LIST_CARD_META_CLASS =
  "flex w-full min-w-0 items-center gap-1.5 text-[11px] leading-4 text-muted-foreground";

/** The card's title, up to two lines, bold while unread. */
export function listCardTitleClassName(unread: boolean): string {
  return cn(
    "line-clamp-2 text-[13px] leading-snug",
    unread ? "font-semibold text-foreground" : "font-medium text-foreground/80",
  );
}
