"use client";

import * as React from "react";
import { Folder, FolderCode } from "lucide-react";

import { useRuntimeAgents } from "@/components/chat/hooks";
import { shortMacFolder } from "@/components/chat/coding-repository-picker";
import { Button } from "@/components/ui/button";
import { macFolderName } from "@/lib/chat/coding-repository";
import { useT } from "@/lib/i18n";
import {
  MAC_CODING_FOLDERS_EVENT,
  askMacCodingFolders,
  macCodingFoldersAvailable,
  readMacCodingFolders,
} from "@/lib/mac-app";
import { removeRemoteMacFolder, useRemoteMacFolders } from "@/lib/remote-mac-folders";

/**
 * Settings → Overview in the Mac app: every folder on this Mac a coding agent
 * may work in, and the way to take one off the list
 * (docs/mac-coding-folder.md).
 *
 * The Mac app's window keeps the list, and the card shows what the window
 * says (`MAC_CODING_FOLDERS_EVENT`), never a state of its own. In a browser
 * on another device that came in by the remote entrance, it shows the page's
 * list from the Mac app instead (src/lib/remote-mac-folders.ts). A folder is
 * added with the folder button beside a coding agent's message box, so there
 * is no way to add one here.
 *
 * Nothing is drawn outside the Mac app, in one from before it could say, or
 * while no folder has been chosen.
 */
export function MacCodingFoldersCard() {
  const t = useT();
  const id = React.useId();
  const { agents } = useRuntimeAgents();
  const [windowFolders, setFolders] = React.useState<Record<string, string[]> | null>(null);
  const remote = useRemoteMacFolders();
  const folders = windowFolders ?? (remote.status === "available" ? remote.agents : null);

  React.useEffect(() => {
    if (!macCodingFoldersAvailable()) return;
    const onSaid = (event: Event) => {
      const said = readMacCodingFolders((event as CustomEvent<unknown>).detail);
      if (said) setFolders(said.agents);
    };
    window.addEventListener(MAC_CODING_FOLDERS_EVENT, onSaid);
    askMacCodingFolders({ do: "read" });
    return () => window.removeEventListener(MAC_CODING_FOLDERS_EVENT, onSaid);
  }, []);

  const rows = Object.entries(folders ?? {})
    .flatMap(([agent, paths]) => paths.map((path) => ({ agent, path })))
    .sort((a, b) => a.agent.localeCompare(b.agent));
  if (rows.length === 0) return null;
  const nameOf = (slug: string) => agents.find((agent) => agent.slug === slug)?.name ?? slug;

  return (
    <section className="@container overflow-hidden rounded-xl border bg-card" aria-labelledby={`${id}-title`}>
      <div className="px-4 pt-4 pb-1 sm:px-5">
        <div className="flex items-center gap-2">
          <FolderCode className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <h2 id={`${id}-title`} className="text-sm font-medium">{t("Folders on this Mac")}</h2>
        </div>
        <p className="mt-1 pl-6 text-xs leading-5 text-muted-foreground">
          {t("A coding agent runs its coding tool on this Mac in a folder you chose for it, and changes the files there directly. Choose a folder with the folder button beside the agent's message box.")}
        </p>
      </div>
      <ul className="mx-4 divide-y sm:mx-5">
        {rows.map(({ agent, path }) => (
          <li key={`${agent}\n${path}`} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 py-3">
            <span className="flex size-8 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Folder className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm font-medium" title={path}>{macFolderName(path)}</div>
              <p className="truncate text-xs leading-5 text-muted-foreground" title={path}>
                {nameOf(agent)} · {shortMacFolder(path)}
              </p>
            </div>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="text-muted-foreground"
              aria-label={t("Remove {name} from the list", { name: macFolderName(path) })}
              onClick={() => windowFolders
                ? askMacCodingFolders({ do: "remove", agent, path })
                : void removeRemoteMacFolder(agent, path)}
            >
              {t("Remove")}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
