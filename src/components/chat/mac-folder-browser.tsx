"use client";

import { ArrowUp, ChevronRight, Folder, Loader2 } from "lucide-react";
import * as React from "react";

import { GitRepositoryIcon } from "@/components/icons/git-repository";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { macFolderName } from "@/lib/chat/coding-repository";
import { useT } from "@/lib/i18n";
import { addRemoteMacFolder, lookInMacFolder, type MacFolderLook } from "@/lib/remote-mac-folders";

/** `~` for the person's own folder, as a path is typed. */
function typed(path: string, home: string): string {
  return path === home ? "~" : path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

/**
 * The Finder dialog's place in a browser on another device: look through the
 * Mac's folders, from the person's home or a path they type, and choose one
 * for this agent (docs/mac-coding-folder.md, "From another device"). The Mac
 * app checks the choice (a whole home, Documents or a disk is refused) and
 * puts it on the agent's list; `onChosen` then gets the folder as the Mac
 * keeps it.
 */
export function MacFolderBrowser({
  open,
  onOpenChange,
  agentSlug,
  start,
  onChosen,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agentSlug: string;
  /** Where to look first: beside the folder chosen last, most often. The home when it is gone. */
  start?: string;
  onChosen: (folder: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[560px] overflow-hidden">
        {open && <Browser agentSlug={agentSlug} start={start} onChosen={onChosen} onCancel={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function Browser({ agentSlug, start, onChosen, onCancel }: {
  agentSlug: string;
  start?: string;
  onChosen: (folder: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [look, setLook] = React.useState<Extract<MacFolderLook, { ok: true }> | null>(null);
  const [path, setPath] = React.useState("");
  const [hidden, setHidden] = React.useState(false);
  const [busy, setBusy] = React.useState(true);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [adding, setAdding] = React.useState(false);
  const asked = React.useRef(0);

  const go = React.useCallback(async (where: string | undefined, showHidden: boolean, fallBackHome = false) => {
    const id = ++asked.current;
    setBusy(true);
    setProblem(null);
    let answer = await lookInMacFolder(where, showHidden);
    if (!answer.ok && fallBackHome && answer.code === "not_found") answer = await lookInMacFolder(undefined, showHidden);
    if (id !== asked.current) return;
    setBusy(false);
    if (answer.ok) {
      setLook(answer);
      setPath(typed(answer.path, answer.home));
    } else {
      setProblem(answer.code);
    }
  }, []);

  React.useEffect(() => { void go(start, false, true); }, [go, start]);

  const choose = async () => {
    if (!look) return;
    setAdding(true);
    setProblem(null);
    const added = await addRemoteMacFolder(agentSlug, look.path);
    setAdding(false);
    if (added.ok) onChosen(added.folder);
    else setProblem(added.code);
  };

  const words: Record<string, string> = {
    not_found: t("There is no folder there on this Mac."),
    not_allowed: t("macOS doesn't let Agent OS open this folder. Allow it on the Mac in System Settings → Privacy & Security → Files and Folders."),
    asking_on_mac: t("macOS is asking on the Mac whether Agent OS may open this folder. Answer there, then try again."),
    too_wide: t("An agent working in this folder could reach every file you have. Choose the folder of one project."),
    bad_folder: t("This folder's path can't be used. Rename the folders on its way that have < or > in their names."),
    update_mac: t("Update the Agent OS app on the Mac to choose folders from here."),
    no_pass: t("Open Agent OS again from its remote address to choose folders from here."),
  };
  const said = problem ? words[problem] ?? t("The Mac didn't answer. Try again.") : null;
  const name = look ? macFolderName(look.path) : "";

  return (
    <>
      <DialogHeader className="pe-12">
        <DialogTitle>{t("Choose a folder on this Mac")}</DialogTitle>
        <DialogDescription>
          {t("Choose the folder of one project. The agent's coding tool runs on this Mac and changes the files in it directly.")}
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-w-0 flex-col gap-2 px-5 pb-3">
        <form className="flex items-center gap-1.5" onSubmit={(event) => { event.preventDefault(); void go(path, hidden); }}>
          <Button type="button" size="icon-sm" variant="outline" disabled={busy || !look?.parent}
            aria-label={t("Up one folder")} title={t("Up one folder")}
            onClick={() => look?.parent && void go(look.parent, hidden)}>
            <ArrowUp aria-hidden="true" />
          </Button>
          <input value={path} onChange={(event) => setPath(event.target.value)}
            aria-label={t("Folder path")} placeholder="~/"
            autoCapitalize="none" autoCorrect="off" spellCheck={false}
            className="h-8 min-w-0 flex-1 rounded-md border bg-transparent px-2.5 font-mono text-xs outline-none focus-visible:border-ring [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:text-base" />
          <Button type="submit" size="sm" variant="outline" disabled={busy}>{t("Go")}</Button>
        </form>
        <div className="h-[min(22rem,45dvh)] overflow-y-auto rounded-lg border" aria-busy={busy}>
          {busy && <p role="status" className="flex items-center gap-2 px-3 py-3 text-xs text-muted-foreground">
            <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />{t("Looking on the Mac…")}
          </p>}
          {!busy && look && look.entries.length === 0 && <p className="px-3 py-3 text-xs text-muted-foreground">{t("No folders in here.")}</p>}
          {!busy && look && <ul className="divide-y">
            {look.entries.map((entry) => <li key={entry.path}>
              <button type="button" title={entry.path} onClick={() => void go(entry.path, hidden)}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none [@media(pointer:coarse)]:py-3">
                {entry.repository
                  ? <GitRepositoryIcon className="size-4 shrink-0 text-muted-foreground" />
                  : <Folder aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
                <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground/60" />
              </button>
            </li>)}
          </ul>}
          {!busy && look?.truncated && <p className="border-t px-3 py-2 text-xs text-muted-foreground">
            {t("Only the first 2,000 folders are shown. Type a path to go further.")}
          </p>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={hidden} disabled={busy}
              onChange={(event) => { setHidden(event.target.checked); void go(look?.path ?? path, event.target.checked); }} />
            {t("Show hidden folders")}
          </label>
          {look && !look.canChoose && !said && <p className="text-xs text-muted-foreground">{t("Open the folder of one project inside this one.")}</p>}
        </div>
        {said && <p role="alert" className="text-xs text-destructive">{said}</p>}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>{t("Cancel")}</Button>
        <Button type="button" disabled={busy || adding || !look?.canChoose} onClick={() => void choose()}
          className="min-w-0">
          {adding && <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />}
          <span className="truncate">{look?.canChoose ? t("Choose “{name}”", { name }) : t("Choose")}</span>
        </Button>
      </DialogFooter>
    </>
  );
}
