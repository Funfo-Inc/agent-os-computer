"use client";

/**
 * Which Google Cloud project a Google card signs in through, on the sign-in
 * form of `MemberOAuthConnectionCard` (docs/integrations/google-own-app.md):
 * the saved project's name, or a picker while several are saved, and the way
 * to Settings → Keychain, where projects are added, renamed and replaced.
 *
 * It is one box of that form, drawn like the box above it (the personal
 * ChatGPT plan confirmation): until 2026-12-06 it was a loose heading, a link
 * and a line of larger text between two boxes, "not consistent with the
 * rest of the card".
 *
 * A project saved with no name answers its client id as the name. That id is
 * about seventy characters and ends in `.apps.googleusercontent.com`: as a name
 * it wrapped over three lines and read as a web address (2026-12-05: "do
 * we need the project name instead of the project URL?"). So a project with no
 * name is told by its Cloud project number, the start of that id and what
 * Google Cloud shows for the project, the same way the picker and Keychain call
 * it (`googleAppLabel`). The client id itself stays in the number's tooltip and
 * in Keychain, where the project is given a name. Only an id of another shape,
 * which nothing saves today, is still shown as a Client ID on one line.
 */
import * as React from "react";

import { googleAppIsNamed, googleProjectNumber } from "@/lib/connections/google-own-app";
import { useT } from "@/lib/i18n";

export function GoogleProjectField({
  name,
  clientId,
  picker = null,
  pickerId,
  manageHref = null,
  chip = false,
}: {
  /** The saved project's name; the client id itself while it has none. */
  name: string;
  clientId: string;
  /** Several projects are saved and the viewer may choose: the control that picks one. */
  picker?: React.ReactNode;
  /** The picker's id, which the label names. */
  pickerId?: string;
  /** Settings → Keychain → Google Cloud projects. */
  manageHref?: string | null;
  /** The composer's chip: the label over the picker and nothing else. */
  chip?: boolean;
}) {
  const t = useT();
  const labelId = React.useId();
  const label = t("Google Cloud project");

  if (chip) {
    return (
      <div className="grid min-w-0 max-w-44 gap-1.5">
        <label htmlFor={pickerId} className="text-xs font-medium">
          {label}
        </label>
        {picker}
      </div>
    );
  }

  const named = googleAppIsNamed({ clientId, name });
  const projectNumber = googleProjectNumber(clientId);
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className="grid w-full min-w-0 gap-0.5 rounded-xl border border-border bg-background/60 px-3 py-2 text-xs leading-5"
    >
      <div className="flex items-baseline justify-between gap-3">
        {picker ? (
          <label id={labelId} htmlFor={pickerId} className="min-w-0 text-muted-foreground">
            {label}
          </label>
        ) : (
          <span id={labelId} className="min-w-0 text-muted-foreground">
            {label}
          </span>
        )}
        {manageHref ? (
          <a
            href={manageHref}
            title={t("Manage in Keychain")}
            className="shrink-0 text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            {t("Manage")}
          </a>
        ) : null}
      </div>
      {picker ? (
        <div className="pb-1 pt-0.5">{picker}</div>
      ) : named ? (
        <p className="wrap-anywhere font-medium">{name}</p>
      ) : projectNumber ? (
        // Google's own label for it, in the person's language: "Project
        // number" is what the project's page in Google Cloud calls it. One
        // click selects the number, to search Google Cloud for the project.
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
          <span className="font-medium">{t("Project number")}</span>
          <span title={clientId} className="select-all font-mono text-[11px] text-muted-foreground">
            {projectNumber}
          </span>
        </p>
      ) : (
        // An id that carries no project number: the field's own name on the
        // client's page in Google Cloud, and the id on one line.
        <p className="flex min-w-0 items-baseline gap-1.5">
          <span className="shrink-0 font-medium">{t("Client ID")}</span>
          <code title={clientId} className="min-w-0 select-all truncate font-mono text-[11px] text-muted-foreground">
            {clientId}
          </code>
        </p>
      )}
    </div>
  );
}
