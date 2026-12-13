"use client";

import { ArrowUpRight, MoreHorizontal, Plus, Settings } from "lucide-react";

import { channelStatusView, type ChannelConnection } from "@/components/agents/agent-detail/channels";
import { LarkGroupAccessBadge } from "@/components/agents/agent-detail/lark-group-access";
import { ChannelPlatformLogo } from "@/components/chat/channel-platform-icon";
import { StatusDot } from "@/components/integrations/integration-status";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { channelChatUrl } from "@/lib/chat/channel-link";
import { channelPlatformLabel } from "@/lib/chat/channel-platform";
import { useT } from "@/lib/i18n";

export function AgentProfileChannels({ loading, error, connections, manageHref, agentSlug }: {
  loading: boolean;
  error: boolean;
  connections: ChannelConnection[];
  manageHref: string | null;
  /** Lets a connected Lark card say whether the bot can read its groups. */
  agentSlug?: string | null;
}) {
  const t = useT();
  return (
    <section aria-label={t("Channels")} className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xs font-medium text-muted-foreground">
          {t("Channels")}
          {!loading && !error ? <span className="ml-2 tabular-nums">{connections.length}</span> : null}
        </h2>
        {manageHref ? (
          <Button size="xs" variant="ghost" nativeButton={false} render={<a href={manageHref} />}>
            <Plus className="size-3.5" />{t("Add")}
          </Button>
        ) : null}
      </div>
      {loading ? (
        <div className="w-full max-w-72 rounded-xl border p-3" aria-label={t("Loading…")}>
          <div className="flex gap-2.5"><Skeleton className="size-9 rounded-lg" /><Skeleton className="h-9 w-36" /></div>
        </div>
      ) : error ? (
        <p role="status" className="text-sm text-muted-foreground">{t("Could not load channels.")}</p>
      ) : connections.length === 0 ? (
        <p className="max-w-prose text-sm leading-6 text-muted-foreground">
          {t("Not connected to any channels yet. Connect this agent to a messaging platform so people can talk to it where they already work.")}
        </p>
      ) : (
        <ul className="flex flex-wrap gap-3">
          {connections.map((connection) => {
            const view = channelStatusView(connection.status);
            const platform = channelPlatformLabel(connection.platform);
            const chatUrl = channelChatUrl(connection);
            const actionHref = chatUrl ?? manageHref;
            const actionLabel = chatUrl
              ? t("Open in {platform}", { platform })
              : connection.status === "error" ? t("Review connection")
              : connection.status === "pending" ? t("Finish setup") : t("Channel settings");
            return (
              <li key={connection.platform} className="flex w-full max-w-72 flex-col gap-3 rounded-xl border bg-background p-3 shadow-xs">
                <div className="flex min-w-0 items-start gap-2.5">
                  {actionHref ? (
                    <a
                      href={actionHref}
                      {...(chatUrl ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                      aria-label={actionLabel}
                      title={actionLabel}
                      className="group relative flex size-9 shrink-0 items-center justify-center rounded-lg border bg-card transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    >
                      <ChannelPlatformLogo platform={connection.platform} className="size-5" />
                      {chatUrl ? (
                        <span aria-hidden="true" className="pointer-events-none absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full border bg-card text-muted-foreground group-hover:text-foreground group-focus-visible:text-foreground">
                          <ArrowUpRight className="size-3" />
                        </span>
                      ) : null}
                    </a>
                  ) : (
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-card">
                      <ChannelPlatformLogo platform={connection.platform} className="size-5" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-sm font-semibold">{platform}</span>
                      <StatusDot tone={view.tone} label={t(view.label)} />
                    </div>
                    <div className="mt-1 flex min-w-0 items-center gap-1.5">
                      <p className="min-w-0 break-words text-xs leading-5 text-muted-foreground">
                        {connection.displayName ?? connection.teamName ?? platform}
                      </p>
                      {connection.platform === "lark" && connection.status === "active" && agentSlug ? (
                        <LarkGroupAccessBadge agentId={agentSlug} />
                      ) : null}
                    </div>
                  </div>
                  {manageHref ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label={t("{platform} connection settings", { platform })} />}>
                        <MoreHorizontal className="size-3.5" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem render={<a href={manageHref} />}>
                          <Settings className="size-4" />{t("Channel settings")}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </div>
                {connection.status === "error" && connection.lastError ? (
                  <p className="break-words text-xs leading-5 text-amber-700 dark:text-amber-400">{connection.lastError}</p>
                ) : null}
                {manageHref && (connection.status === "error" || connection.status === "pending") ? (
                  <Button className="self-start" size="xs" variant="outline" nativeButton={false}
                    render={<a href={manageHref} />}>
                    {actionLabel}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
