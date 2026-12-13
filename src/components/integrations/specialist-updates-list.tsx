"use client";

import * as React from "react";
import { Check, ChevronDown, Clock3, Info, Loader2 } from "lucide-react";

import { SpecialistAvatar } from "@/components/agent-art/agent-avatar";
import type { SpecialistUpdateState } from "@/components/integrations/specialist-update-queue";
import { useT } from "@/lib/i18n";
import { DEFAULT_LOCALE } from "@/lib/i18n/locales";
import type { SpecialistChangelogEntry, SpecialistTemplate } from "@/lib/specialists/types";
import { cn } from "@/lib/utils";

/**
 * The Talent pool's one action shape: Hire, Chat and Update are the same pill,
 * the way an app catalog's Get / Open / Update are. `primary` is for the action
 * that is waiting on the person (an update); the rest stay quiet so a page of
 * thirty cards doesn't shout.
 */
export function actionPillClass(tone: "primary" | "quiet", className?: string): string {
  return cn(
    "inline-flex h-8 min-w-16 shrink-0 items-center justify-center gap-1.5 rounded-full px-4 text-xs font-semibold whitespace-nowrap outline-none transition-colors select-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none",
    tone === "primary"
      ? "agent-os-primary-button"
      : "bg-foreground/[0.06] text-foreground hover:bg-foreground/10 dark:bg-foreground/10 dark:hover:bg-foreground/15",
    className,
  );
}

/**
 * The service's brand mark pinned to the avatar's corner — "who this teammate
 * works with", now that names are personas rather than job titles. A white
 * plate under the mark keeps brand colours legible on both themes.
 */
export function ServiceLogoBadge({ src, className }: { src: string; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      aria-hidden="true"
      className={cn(
        "absolute -right-1 -bottom-1 rounded-md bg-white object-contain p-0.5 shadow-sm ring-2 ring-card",
        className,
      )}
    />
  );
}

/**
 * The pill for a specialist that has, or just had, an update: Update while it
 * waits on the person, a spinner while its turn runs, Chat once it is current
 * (the catalog's Update → Open). Shared by the update list's rows and the
 * gallery cards so both read the same at every step.
 */
export function SpecialistUpdatePill({
  name,
  state,
  onUpdate,
  className,
}: {
  name: string;
  state: SpecialistUpdateState | null;
  onUpdate: () => void;
  className?: string;
}) {
  const t = useT();
  if (state === "queued" || state === "updating") {
    return (
      <span
        role="status"
        aria-label={state === "queued" ? t("Queued") : t("Updating…")}
        title={state === "queued" ? t("Queued") : t("Updating…")}
        className={actionPillClass("quiet", cn("relative z-10 text-muted-foreground", className))}
      >
        {/* Waiting its turn holds still; only the one being updated spins. */}
        {state === "queued" ? (
          <Clock3 aria-hidden="true" className="size-3.5" />
        ) : (
          <Loader2 aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" />
        )}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={onUpdate}
      aria-label={state === "failed" ? t("Retry updating {name}", { name }) : t("Update {name}", { name })}
      className={actionPillClass("primary", cn("relative z-10", className))}
    >
      {state === "failed" ? t("Retry") : t("Update")}
    </button>
  );
}

export type SpecialistUpdateRow = {
  template: SpecialistTemplate;
  /** The version the member's instance is stamped with (what the update starts from). */
  installedVersion: string | null;
  /** What this update brings: the changelog entries newer than the install, newest first. */
  whatsNew: SpecialistChangelogEntry[];
  state: SpecialistUpdateState | null;
  /** Why the last try failed, when `state` is `failed`. */
  error: string | null;
  /**
   * The fields the member edited that this update replaces — an update adopts
   * the new version whole. Empty when nothing is known to be edited.
   */
  customized: string[];
};

const FIELD_LABEL: Record<string, string> = {
  name: "Name",
  description: "Description",
  instructions: "Instructions",
  model: "Model",
};

/**
 * The update list at the top of the Talent pool: one row per specialist of
 * yours that trails its template, with what the update brings and an Update
 * pill, and "Update all" above. Borrowed from an app catalog's Updates page —
 * the alternative was a count on a button and the rows to update somewhere in
 * a thirty-card grid.
 *
 * Presentational: the rows and their progress come from the gallery (and from
 * the fixture at `/p/talent-updates-preview`).
 */
export function SpecialistUpdatesList({
  rows,
  locale,
  onUpdate,
  onUpdateAll,
  onOpen,
  onChat,
}: {
  rows: SpecialistUpdateRow[];
  locale: string;
  onUpdate: (template: SpecialistTemplate) => void;
  onUpdateAll: () => void;
  /** Open the specialist's details sheet. */
  onOpen: (template: SpecialistTemplate) => void;
  onChat: (template: SpecialistTemplate) => void;
}) {
  const t = useT();
  if (rows.length === 0) return null;
  // What "Update all" would still start. One row needs no second button.
  const startable = rows.filter((row) => row.state === null || row.state === "failed").length;
  const waiting = rows.filter((row) => row.state !== "done").length;

  return (
    <section aria-label={t("Updates")} className="space-y-3">
      <div className="flex min-h-8 items-center gap-2.5">
        <h2 className="text-base font-semibold tracking-tight">{t("Updates")}</h2>
        {waiting > 0 ? (
          <span className="inline-flex size-5 items-center justify-center rounded-full bg-sky-500/10 text-xs font-semibold tabular-nums text-sky-700 dark:text-sky-300">
            {waiting}
          </span>
        ) : null}
        {startable > 1 ? (
          <button type="button" onClick={onUpdateAll} className={actionPillClass("primary", "ml-auto")}>
            {t("Update all")}
          </button>
        ) : null}
      </div>
      <ul className="divide-y divide-border/70 rounded-2xl border bg-card">
        {rows.map((row) => (
          <UpdateRow
            key={row.template.slug}
            row={row}
            locale={locale}
            onUpdate={() => onUpdate(row.template)}
            onOpen={() => onOpen(row.template)}
            onChat={() => onChat(row.template)}
          />
        ))}
      </ul>
    </section>
  );
}

function UpdateRow({
  row,
  locale,
  onUpdate,
  onOpen,
  onChat,
}: {
  row: SpecialistUpdateRow;
  locale: string;
  onUpdate: () => void;
  onOpen: () => void;
  onChat: () => void;
}) {
  const t = useT();
  const { template, installedVersion, whatsNew, state, error, customized } = row;
  const copy = template.copy[locale as keyof typeof template.copy] ?? template.copy[DEFAULT_LOCALE];
  const done = state === "done";
  const edited = customized
    .map((field) => FIELD_LABEL[field])
    .filter((label): label is string => Boolean(label))
    // The labels are field names ("Instructions"); mid-sentence they read lower-case.
    .map((label) => t(label).toLocaleLowerCase(locale));

  return (
    <li className="relative grid grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 p-4 transition-colors first:rounded-t-2xl last:rounded-b-2xl hover:bg-muted/20 @lg/agent:gap-x-4 @lg/agent:px-5">
      {/* The row opens the details sheet through this stretched button, a
          sibling of the content so the pill and "Show more" keep their own
          clicks (the same shape as the gallery card). */}
      <button
        type="button"
        onClick={onOpen}
        aria-label={copy.name}
        className="absolute inset-0 rounded-[inherit] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      />
      <div className="pointer-events-none relative size-12 shrink-0 @lg/agent:row-span-2 @lg/agent:self-start">
        <SpecialistAvatar slug={template.slug} title={copy.name} px={48} tight />
        {template.logo ? <ServiceLogoBadge src={template.logo} className="size-[18px]" /> : null}
      </div>
      <div className="min-w-0">
        <h3 className="text-[15px] leading-5 font-semibold tracking-tight [overflow-wrap:anywhere]">{copy.name}</h3>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {done ? (
            <span className="inline-flex flex-wrap items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
              <Check aria-hidden="true" className="size-3" />
              {t("Up to date")}
              <span className="text-[11px] font-normal tabular-nums text-muted-foreground">
                v{template.version}
              </span>
            </span>
          ) : (
            <span title={t("Version")} className="text-[11px] tabular-nums">
              {installedVersion ? `v${installedVersion} → ` : "v"}
              <span className="font-semibold text-sky-700 dark:text-sky-300">
                {template.version}
              </span>
            </span>
          )}
          {state === "queued" || state === "updating" ? (
            <span className="text-[11px] font-medium text-sky-700 dark:text-sky-300">
              {state === "queued" ? t("Queued") : t("Updating…")}
            </span>
          ) : null}
        </p>
      </div>
      {done ? (
        <button
          type="button"
          onClick={onChat}
          aria-label={t("Chat with agent", { name: copy.name })}
          className={actionPillClass("quiet", "relative z-10")}
        >
          {t("Chat")}
        </button>
      ) : (
        <SpecialistUpdatePill name={copy.name} state={state} onUpdate={onUpdate} />
      )}
      <div className="col-span-3 min-w-0 @lg/agent:col-span-2 @lg/agent:col-start-2">
        <WhatsNew entries={whatsNew} />
        {edited.length > 0 && !done ? (
          <p className="mt-2.5 flex items-start gap-1.5 text-xs leading-5 text-amber-700 dark:text-amber-300">
            <Info aria-hidden="true" className="mt-1 size-3 shrink-0" />
            {t("You edited this specialist's {fields}. Updating replaces them with the new version.", {
              fields: joinList(edited, locale),
            })}
          </p>
        ) : null}
        {state === "failed" && error ? (
          <p role="alert" className="mt-2.5 text-xs leading-5 text-destructive [overflow-wrap:anywhere]">
            {error}
          </p>
        ) : null}
      </div>
    </li>
  );
}

function joinList(items: string[], locale: string): string {
  try {
    return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(items);
  } catch {
    return items.join(", ");
  }
}

/**
 * What an update brings. Closed, it is the newest entry held to two lines;
 * "Show more" is offered only when something is hidden — a longer line, or
 * older versions the install also skipped — and opens the whole list with its
 * version numbers.
 */
function WhatsNew({ entries }: { entries: SpecialistChangelogEntry[] }) {
  const t = useT();
  const contentId = React.useId();
  const [open, setOpen] = React.useState(false);
  const [clamped, setClamped] = React.useState(false);
  const textRef = React.useRef<HTMLParagraphElement>(null);

  React.useLayoutEffect(() => {
    const el = textRef.current;
    if (!el || open) return;
    const measure = () => setClamped(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, entries]);

  if (entries.length === 0) return null;
  const hasMore = entries.length > 1 || clamped;

  return (
    <div className="max-w-3xl text-[13px] leading-[1.65] text-foreground/70">
      {open ? (
        <ul id={contentId} className="space-y-3 border-l-2 border-sky-500/15 pl-3">
          {entries.map((entry) => (
            <li key={entry.version} className="space-y-1">
              {entries.length > 1 ? (
                <span className="block text-[11px] font-semibold tabular-nums text-muted-foreground">
                  v{entry.version}
                </span>
              ) : null}
              <p>{t(entry.summary)}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p id={contentId} ref={textRef} className="line-clamp-2">
          {t(entries[0].summary)}
        </p>
      )}
      {hasMore || open ? (
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-controls={contentId}
          className="relative z-10 mt-1 inline-flex min-h-7 items-center gap-1 rounded-sm text-xs font-medium text-sky-700 outline-none transition-colors hover:text-sky-900 focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-sky-300 dark:hover:text-sky-200"
        >
          {open ? t("Show less") : t("Show more")}
          <ChevronDown aria-hidden="true" className={cn("size-3 transition-transform motion-reduce:transition-none", open && "rotate-180")} />
        </button>
      ) : null}
    </div>
  );
}
