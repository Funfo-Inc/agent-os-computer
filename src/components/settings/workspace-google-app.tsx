"use client";

import { ChevronRight, ExternalLink, MoreHorizontal, Plus, ShieldAlert } from "lucide-react";
import * as React from "react";

import { GoogleOwnAppSetup } from "@/components/chat/google-own-app-setup";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import {
  googleAppIsNamed,
  googleAppLabel,
  googleAudienceUrl,
  googleProjectNumber,
} from "@/lib/connections/google-own-app";
import { useT } from "@/lib/i18n";

import { useActiveWorkspace } from "./use-active-workspace";

/**
 * The agent computer's own Google app: a shared item of Settings → Keychain,
 * next to the shared Slack setup (docs/integrations/google-own-app.md).
 *
 * Every Google Workspace connection on the agent computer signs in through
 * it: always in the Mac app, and in the cloud once an owner or admin saves
 * one in place of Agent OS's Google apps. This is where it is seen, replaced
 * and (in the cloud) removed. An agent's Google card offers the same guide
 * for the first setup, with a sign-in at the end, and links here afterwards.
 *
 * The secret is checked against Google before it is stored and never shown
 * again; the Client ID is not secret and is shown so an owner can recognise
 * which Google project is in use. Each row is called by the project's name,
 * or by its project number while it has none (`googleAppLabel`); the Client ID
 * is in the row's details, never its title.
 *
 * Split hook/detail like the Slack item: `useWorkspaceGoogleApp` loads the
 * status once in the page (the list row shows the Client ID or "Not set"),
 * `WorkspaceGoogleAppDetail` renders the right pane.
 */

type SavedGoogleApp = {
  clientId: string;
  name: string;
  savedAt: string | null;
  savedByEmail: string | null;
  connectedAgents: number;
};

export type WorkspaceGoogleAppView = {
  apps: SavedGoogleApp[];
  /** The saved client's id, or null while there is none. */
  clientId: string | null;
  savedAt: string | null;
  savedByEmail: string | null;
  /** Agents whose Google connection signs in through it: what a replace or remove affects. */
  connectedAgents: number;
  /** The cloud: Agent OS's Google apps are the default and this one is a choice. */
  optional: boolean;
  /** The cloud: the return address the app's Web application client must list. */
  callbackUrl: string | null;
};

type Notice = { kind: "saved" | "removed" | "default" | "renamed"; reconnect: number };

export function useWorkspaceGoogleApp({ reloadKey = 0 }: { reloadKey?: number }) {
  const apiFetch = useWorkspaceApi();
  const { activeId } = useActiveWorkspace();

  const [view, setView] = React.useState<WorkspaceGoogleAppView | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<Notice | null>(null);

  const base = activeId ? `/api/admin/tenants/${activeId}/google-app` : null;

  const load = React.useCallback(
    async (signal?: AbortSignal) => {
      if (!base) return;
      try {
        const res = await apiFetch(base, { cache: "no-store", signal });
        if (!res.ok) return;
        const body = (await res.json()) as { status?: WorkspaceGoogleAppView | null };
        setView(body.status ?? null);
      } catch {
        // offline: leave it unknown
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [apiFetch, base],
  );

  // `reloadKey` is the Keychain page's one Refresh button.
  React.useEffect(() => {
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [load, reloadKey]);

  const change = React.useCallback(
    async (kind: Notice["kind"], init: RequestInit, query = "") => {
      if (!base) return false;
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const res = await apiFetch(base + query, init);
        const body = (await res.json().catch(() => null)) as {
          status?: WorkspaceGoogleAppView;
          reconnectRequired?: number;
          error?: string;
        } | null;
        if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
        if (body?.status) setView(body.status);
        setNotice({ kind, reconnect: body?.reconnectRequired ?? 0 });
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [apiFetch, base],
  );

  const save = React.useCallback(
    (keys: {
      clientId: string;
      clientSecret: string;
      name: string;
      mode: "add" | "replace";
      replaceClientId?: string;
    }) =>
      change("saved", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(keys),
      }),
    [change],
  );
  const remove = (clientId: string) =>
    change("removed", { method: "DELETE" }, `?clientId=${encodeURIComponent(clientId)}`);
  const update = (action: "default" | "rename", clientId: string, name?: string) =>
    change(action === "default" ? "default" : "renamed", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, clientId, name }),
    });

  return { view, loading, busy, error, notice, save, remove, update };
}

function savedOn(iso: string | null): string | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  return new Date(at).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/** Detail pane for the Keychain's Google app item. */
export function WorkspaceGoogleAppDetail({
  app,
  canEdit,
}: {
  app: ReturnType<typeof useWorkspaceGoogleApp>;
  canEdit: boolean;
}) {
  const t = useT();
  const { view, loading, busy, error, notice, save, remove, update } = app;
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [editMode, setEditing] = React.useState<"add" | "replace" | "rename" | null>(null);
  const [name, setName] = React.useState("");
  const items = view?.apps ?? [];
  const current = items.find((entry) => entry.clientId === selectedId);
  const editing = (editMode === "add" || current) ? editMode : null;
  const saved = items.length > 0;
  const connected = current?.connectedAgents ?? 0;
  const canRemove = view?.optional || items.length > 1;

  const begin = (kind: "add" | "replace" | "rename", item?: SavedGoogleApp) => {
    setSelectedId(item?.clientId ?? null);
    setName(item && googleAppIsNamed(item) ? item.name : "");
    setEditing(kind);
  };
  const onSave = async (keys: { clientId: string; clientSecret: string; name: string }) => {
    const replacing = editing === "replace";
    if (
      await save({
        ...keys,
        mode: replacing ? "replace" : "add",
        replaceClientId: replacing ? current?.clientId : undefined,
      })
    ) {
      setSelectedId(keys.clientId);
      setEditing(null);
      setName("");
    }
  };
  const onRemove = (item: SavedGoogleApp) => {
    if (
      window.confirm(
        t("Remove {app}? Connections using it will need to sign in again.", { app: googleAppLabel(item, items, t) }),
      )
    ) {
      void remove(item.clientId);
    }
  };
  const noticeText =
    notice &&
    {
      saved: t("Checked with Google and saved. Each agent signs in from its own Google card."),
      removed: t("Google Cloud project removed."),
      default: t("Default Google Cloud project updated."),
      renamed: t("Name updated."),
    }[notice.kind];

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo/googlecloud.png" alt="" className="size-6 rounded-sm object-contain" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold leading-6">{t("Google Cloud projects")}</h2>
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
              {t("For each project, its OAuth client's Client ID and secret are saved here.")}
            </p>
          </div>
        </div>
        {saved && canEdit && !editing ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => begin("add")}>
            <Plus className="size-3.5" />{t("Add project")}
          </Button>
        ) : null}
      </div>
      {loading ? (
        <Skeleton className="h-16 w-full" />
      ) : saved ? (
        <ul aria-label={t("Google Cloud projects")} className="divide-y border-t">
          {items.map((item) => {
            const label = googleAppLabel(item, items, t);
            const date = savedOn(item.savedAt);
            return (
              <li key={item.clientId} className="flex items-start gap-2 py-2">
                <details className="group/app min-w-0 flex-1">
                  <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-md px-1 text-sm hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                    <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open/app:rotate-90" />
                    <span className="min-w-0 wrap-anywhere font-medium">{label}</span>
                    {item.clientId === view?.clientId ? (
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">{t("Default")}</span>
                    ) : null}
                    <span className="ms-auto shrink-0 text-right text-xs text-muted-foreground">
                      {item.connectedAgents === 1 ? t("1 agent") : t("{count} agents", { count: String(item.connectedAgents) })}
                    </span>
                  </summary>
                  <div className="space-y-1 py-2 ps-5 text-xs leading-5 text-muted-foreground">
                    <dl>
                      <dt>Client ID</dt>
                      <dd><code className="select-all wrap-anywhere text-foreground">{item.clientId}</code></dd>
                    </dl>
                    {item.savedByEmail || date ? (
                      <p>{item.savedByEmail && date
                        ? t("Saved by {email} on {date}.", { email: item.savedByEmail, date })
                        : date ? t("Saved on {date}.", { date })
                        : t("Saved by {email}.", { email: item.savedByEmail ?? "" })}</p>
                    ) : null}
                    <p>{t("The Client secret is saved encrypted and is never shown again.")}</p>
                    <a href={googleAudienceUrl(googleProjectNumber(item.clientId))} target="_blank" rel="noreferrer"
                      className="inline-flex items-center gap-1 underline underline-offset-2">
                      {t("Who can sign in (Google Cloud)")}<ExternalLink aria-hidden="true" className="size-3" />
                    </a>
                  </div>
                </details>
                {canEdit ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger render={
                      <Button size="icon" variant="ghost" disabled={busy || Boolean(editing)}
                        aria-label={t("Options for {app}", { app: label })} className="text-muted-foreground">
                        <MoreHorizontal className="size-4" />
                      </Button>
                    } />
                    <DropdownMenuContent align="end" className="w-44">
                      {item.clientId !== view?.clientId ? (
                        <DropdownMenuItem onClick={() => void update("default", item.clientId)}>{t("Set as default")}</DropdownMenuItem>
                      ) : null}
                      <DropdownMenuItem onClick={() => begin("rename", item)}>{t("Rename")}</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => begin("replace", item)}>{t("Replace keys")}</DropdownMenuItem>
                      {canRemove ? (
                        <DropdownMenuItem variant="destructive" onClick={() => onRemove(item)}>{t("Remove")}</DropdownMenuItem>
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : view?.optional ? (
        <p className="max-w-prose text-xs leading-relaxed text-muted-foreground">
          {t(
            "Google Workspace can use Agent OS's Google Cloud project. For Google Ads or Analytics, add your own project.",
          )}
        </p>
      ) : null}

      {editing === "replace" && connected > 0 && canEdit ? (
        <div className="flex max-w-prose items-start gap-2 rounded-lg bg-amber-500/5 p-3">
          <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <p className="text-xs leading-relaxed text-muted-foreground">
            {view?.optional
              ? t(
                  "Replacing the keys or removing the project asks the agents connected through it to reconnect: Google ties each sign-in to the OAuth client that made it.",
                )
              : t(
                  "Replacing the keys asks the agents connected through it to reconnect: Google ties each sign-in to the OAuth client that made it.",
                )}
          </p>
        </div>
      ) : null}

      {loading || !view ? null : canEdit && (!saved || editing) ? (
        <div className="grid max-w-prose gap-3">
          {current && editing ? (
            <h3 className="break-all text-sm font-medium">
              {editing === "rename" ? t("Rename") : t("Replace keys")} · {googleAppLabel(current, items, t)}
            </h3>
          ) : null}
          {editing === "rename" && current ? (
            <>
              <label className="grid gap-1 text-xs font-medium">
                {t("Name")}
                <Input maxLength={80} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} />
              </label>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  disabled={busy || !name.trim()}
                  onClick={async () => {
                    if (await update("rename", current.clientId, name)) setEditing(null);
                  }}
                >
                  {t("Save")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                  {t("Cancel")}
                </Button>
              </div>
            </>
          ) : (
            // The name is the setup form's own field, under the keys: adding a
            // project starts empty, replacing keys starts from the name it has.
            <GoogleOwnAppSetup
              key={`${editing}:${current?.clientId}`}
              busy={busy}
              disabled={false}
              replacing={editing === "replace"}
              callbackUrl={view.callbackUrl}
              signIn={false}
              initialName={name}
              onSubmit={(keys) => void onSave(keys)}
              onCancel={saved ? () => setEditing(null) : undefined}
            />
          )}
        </div>
      ) : !canEdit ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t("Only an agent computer owner or admin can change this.")}
        </p>
      ) : null}

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : noticeText ? (
        <p role="status" className="max-w-prose text-xs text-emerald-700 dark:text-emerald-300">
          {noticeText}{" "}
          {notice && notice.reconnect > 0
            ? t("{n} agents were connected with the previous keys and need to reconnect.", {
                n: String(notice.reconnect),
              })
            : null}
        </p>
      ) : null}
    </div>
  );
}
