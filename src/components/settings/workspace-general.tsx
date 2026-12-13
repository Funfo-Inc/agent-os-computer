"use client";

import * as React from "react";
import { Check, ChevronDown, Copy, Link2, Loader2, Pencil, Trash2 } from "lucide-react";

import { AgentComputerMark } from "@/components/agent-art/agent-computer-mark";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";

const DESTROY_CONFIRM_PHRASE = "destroy agent computer";
const NAME_MAX = 64;

type ComputerIdentity = { id: string; slug: string; name?: string | null };
type MemberRole = "owner" | "admin" | "member" | null;

/** Identity is read from the overview's tenant snapshot, not a second live probe. */
export function AgentComputerIdentity({ tenant, role, status, onRenamed }: {
  tenant: ComputerIdentity;
  role: MemberRole;
  status: React.ReactNode;
  onRenamed: (name: string) => Promise<void>;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const displayName = tenant.name || tenant.slug;
  const canEdit = role === "owner" || role === "admin";
  const [renameOpen, setRenameOpen] = React.useState(false);
  const [nameDraft, setNameDraft] = React.useState(displayName);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [urlCopied, setUrlCopied] = React.useState(false);
  const copyTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const nameId = React.useId();

  React.useEffect(() => () => {
    if (copyTimer.current) clearTimeout(copyTimer.current);
  }, []);

  async function saveName() {
    const name = nameDraft.trim();
    if (!canEdit || saving || name === displayName) return;
    if (!name) { setError(t("Agent computer name can't be empty.")); return; }
    if (name.length > NAME_MAX) {
      setError(t("Name must be {NAME_MAX} characters or fewer.", { NAME_MAX }));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const response = await apiFetch(`/api/admin/tenants/${tenant.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error ?? `HTTP ${response.status}`);
      }
      await onRenamed(name);
      setRenameOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/${tenant.slug}`);
      setUrlCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setUrlCopied(false), 2000);
    } catch {
      setError(t("Couldn't copy the URL. Select and copy it manually."));
    }
  }

  return (
    <>
      <section aria-label={t("Agent computer")} className="flex flex-wrap items-start gap-4 rounded-xl border bg-card p-5">
        <AgentComputerMark className="size-11 shrink-0" />
        <div className="min-w-0 flex-1 basis-44 space-y-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 className="min-w-0 break-words text-lg font-semibold tracking-tight">{displayName}</h2>
            {status}
          </div>
          {/* One person on their own machine: no role to tell apart, and an
              address nobody else can open. */}
          {isLocalEdition() ? null : <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>{t("Your role: {role}", { role: t(role ?? "unknown") })}</span>
            <div className="flex min-w-0 max-w-full items-center gap-1.5">
              <Link2 aria-hidden="true" className="size-3.5 shrink-0" />
              <code className="min-w-0 break-all select-all">/{tenant.slug}</code>
              <Tooltip>
                <TooltipTrigger render={<Button type="button" variant="ghost" size="icon-xs" className="shrink-0"
                  aria-label={urlCopied ? t("Copied") : t("Copy URL")} onClick={() => void copyUrl()}>
                  {urlCopied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                </Button>} />
                <TooltipContent>{urlCopied ? t("Copied") : t("Copy URL")}</TooltipContent>
              </Tooltip>
              <span role="status" className="sr-only">{urlCopied ? t("Copied") : null}</span>
            </div>
          </div>}
        </div>
        {canEdit && <Button variant="ghost" size="sm" onClick={() => {
          setNameDraft(displayName); setError(null); setRenameOpen(true);
        }}><Pencil className="size-3.5" />{t("Rename")}</Button>}
        {error && !renameOpen && <p role="alert" className="w-full text-xs text-destructive">{error}</p>}
      </section>
      <Dialog open={renameOpen} onOpenChange={(open) => { if (!saving) { setRenameOpen(open); setError(null); } }}>
        <DialogContent className="max-w-md" showCloseButton={!saving}>
          <form onSubmit={(event) => { event.preventDefault(); void saveName(); }}>
            <DialogHeader>
              <DialogTitle>{t("Rename agent computer")}</DialogTitle>
              <DialogDescription>{t("Shown in the agent computer switcher.")}</DialogDescription>
            </DialogHeader>
            <div className="space-y-2 px-5 pt-2 pb-5">
              <label htmlFor={nameId} className="text-xs font-medium">{t("Display name")}</label>
              <Input id={nameId} value={nameDraft} maxLength={NAME_MAX} autoFocus disabled={saving}
                onChange={(event) => { setNameDraft(event.target.value); setError(null); }} />
              <p className="text-xs tabular-nums text-muted-foreground">{nameDraft.length}/{NAME_MAX}</p>
              {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={saving} onClick={() => setRenameOpen(false)}>{t("Cancel")}</Button>
              <Button type="submit" disabled={saving || !nameDraft.trim() || nameDraft.trim() === displayName}>
                {saving && <Loader2 className="size-3.5 animate-spin" />}{t("Save changes")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Deleting the computer is separate from restarting it, and remains owner-only. */
export function AgentComputerManagement({ tenant, role }: { tenant: ComputerIdentity; role: MemberRole }) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [open, setOpen] = React.useState(false);
  const [confirm, setConfirm] = React.useState("");
  const [destroying, setDestroying] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const isOwner = role === "owner";

  async function destroy() {
    if (!isOwner || destroying || confirm !== DESTROY_CONFIRM_PHRASE) return;
    setDestroying(true);
    setError(null);
    try {
      const response = await apiFetch(`/api/admin/tenants/${tenant.id}`, { method: "DELETE" });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error ?? `HTTP ${response.status}`);
      }
      // Let the server choose another computer; never reload the deleted slug.
      window.location.assign("/app");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setDestroying(false);
    }
  }

  return (
    <>
      <details className="group border-t pt-5">
        <summary className="flex w-fit cursor-pointer list-none items-center gap-2 rounded-sm text-xs font-medium text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />{t("Management options")}
        </summary>
        <div className="mt-4 flex flex-wrap items-start justify-between gap-4 rounded-lg border border-destructive/20 p-4">
          <div className="min-w-0 flex-1 basis-56 space-y-1.5">
            <h2 className="text-sm font-medium">{t("Delete agent computer")}</h2>
            <p className="max-w-lg text-xs leading-relaxed text-muted-foreground">{t("Permanently deletes the agent computer, agents, chat history, and Drive objects. This action is irreversible.")}</p>
          </div>
          {isOwner ? <Button size="sm" variant="outline" className="text-destructive" onClick={() => {
            setConfirm(""); setError(null); setOpen(true);
          }}><Trash2 className="size-3.5" />{t("Delete")}</Button>
            : <p className="text-xs text-muted-foreground">{t("Only the owner can delete an agent computer.")}</p>}
        </div>
      </details>
      <Dialog open={open} onOpenChange={(next) => { if (!destroying) { setOpen(next); setConfirm(""); setError(null); } }}>
        <DialogContent className="max-w-md" showCloseButton={!destroying}>
          <DialogHeader>
            <DialogTitle>{t("Delete this agent computer?")}</DialogTitle>
            <DialogDescription>{t("This permanently removes the agent computer, agents, chat history, and Drive files. This action cannot be undone.")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 px-5 pb-4">
            <div className="space-y-1 rounded-md border bg-muted/40 px-3 py-2 text-xs">
              <p className="break-words font-medium">{tenant.name || tenant.slug}</p>
              <p className="break-all font-mono text-muted-foreground">/{tenant.slug}</p>
            </div>
            <label className="block space-y-1.5">
              <span className="text-xs text-muted-foreground">{t('Type "{DESTROY_CONFIRM_PHRASE}" to confirm.', { DESTROY_CONFIRM_PHRASE })}</span>
              <Input value={confirm} disabled={destroying} autoComplete="off" spellCheck={false}
                onChange={(event) => setConfirm(event.target.value)} placeholder={DESTROY_CONFIRM_PHRASE} />
            </label>
            {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={destroying} onClick={() => setOpen(false)}>{t("Cancel")}</Button>
            <Button type="button" variant="destructive" disabled={!isOwner || destroying || confirm !== DESTROY_CONFIRM_PHRASE}
              onClick={() => void destroy()}>
              {destroying ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
              {destroying ? t("Deleting…") : t("Delete agent computer")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
