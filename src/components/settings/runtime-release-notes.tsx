"use client";

import { ChevronDown } from "lucide-react";

import { useLocale, useT } from "@/lib/i18n";
import type { RuntimeReleaseNotes as Notes } from "@/lib/runtime/release-notes";

export function RuntimeReleaseNotes({ notes, initiallyOpen = false }: { notes?: Notes; initiallyOpen?: boolean }) {
  const t = useT();
  const { locale } = useLocale();
  if (!notes) return null;
  return <details className="group/notes" open={initiallyOpen || undefined}>
    <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-sm text-xs font-medium focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
      <ChevronDown className="size-3.5 transition-transform group-open/notes:rotate-180" />
      {t("Agent computer release notes")}
    </summary>
    <div className="mt-3 max-h-64 space-y-4 overflow-y-auto rounded-lg border bg-muted/20 p-3 text-xs">
      <p className="text-muted-foreground">{t(notes.mode === "update" ? "Included in this update" : notes.mode === "installed" ? "Installed version" : "Latest version")}</p>
      {notes.entries.map((entry) => {
        const copy = entry.copy[locale];
        return <section key={entry.version} className="space-y-2">
          <h3 className="font-medium">Agent OS {entry.version} · {copy.title}</h3>
          <ul className="list-disc space-y-1 pl-4 leading-5 text-muted-foreground">
            {copy.changes.map((change) => <li key={change}>{change}</li>)}
          </ul>
        </section>;
      })}
      {!notes.targetNotesAvailable && <p className="leading-5 text-muted-foreground">
        {notes.targetVersion ? t("Release notes for version {version} are not available yet.", { version: notes.targetVersion })
          : t("Release notes are not available for this version.")}
      </p>}
      {notes.historyStartsAt && <p className="border-t pt-3 leading-5 text-muted-foreground">
        {t("Release notes are available starting with version {version}.", { version: notes.historyStartsAt })}
      </p>}
    </div>
  </details>;
}
