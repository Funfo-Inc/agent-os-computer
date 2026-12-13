"use client";

import { ChevronRight, Plus } from "lucide-react";
import * as React from "react";

import { McpIcon } from "@/components/icons/emblems";

import {
  CapabilityPageShell,
  DetailSection,
  DetailUsedBy,
  useWorkspaceCapabilities,
} from "@/components/audit/audit-inbox-pages";
import { AddMcpServerDialog } from "@/components/mcp/add-mcp-server-dialog";
import type { RuntimeMcpClient } from "@/components/agents/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useT } from "@/lib/i18n";

/**
 * Agents → MCP tools: the WORKSPACE-AUTH half of the MCP registry.
 *
 * A server belongs here when its auth lives at the workspace level — static
 * headers or none — so every agent can use its tools without signing in.
 * That's the page's entire promise: add a server once, and the tools are
 * simply available. Per-agent OAuth servers (freee: each agent authenticates
 * with its own account) are deliberately NOT listed — they are integrations,
 * not shared tools, and the Audit → MCP connections ledger is where an
 * owner reviews those, holders and accounts included.
 */
function isWorkspaceAuthServer(mcp: RuntimeMcpClient): boolean {
  return Object.values(mcp.servers).every((server) => server.auth?.kind !== "oauth");
}

const TOOL_CHIPS_SHOWN = 5;

function toolNamesOf(
  mcp: RuntimeMcpClient,
): Array<{ name: string; description?: string | null }> {
  const oauthTools = mcp.oauth?.tools;
  if (Array.isArray(oauthTools) && oauthTools.length > 0) return oauthTools;
  return [];
}

export function McpToolsPage() {
  const t = useT();
  const caps = useWorkspaceCapabilities();
  const [addOpen, setAddOpen] = React.useState(false);
  const [viewing, setViewing] = React.useState<RuntimeMcpClient | null>(null);

  const workspaceServers = React.useMemo(
    () => caps.mcps.filter(isWorkspaceAuthServer),
    [caps.mcps],
  );
  const perAgentCount = caps.mcps.length - workspaceServers.length;

  // Explain the empty list and point to per-agent servers when present.
  // The page header keeps the Add action in a consistent location.
  const emptyState = (
    <div className="flex flex-col gap-3">
      <section className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-10 text-center">
        <span className="flex size-12 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <McpIcon className="size-6" />
        </span>
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">{t("No agent computer MCP servers yet")}</h3>
          <p className="mx-auto max-w-md text-sm leading-relaxed text-muted-foreground">
            {t(
              "Connect a server once — with a static key or no auth at all — and its tools are available to every agent, with no per-agent sign-in.",
            )}
          </p>
        </div>
      </section>
      {perAgentCount > 0 ? (
        <p className="text-[11px] text-muted-foreground">
          {t(
            "Plus {count} per-agent OAuth server(s), reviewed under Audit — those tools need each agent to sign in.",
            { count: perAgentCount },
          )}
        </p>
      ) : null}
    </div>
  );

  return (
    <>
      <CapabilityPageShell
        settingsLayout
        title="MCP tools"
        subtitle="Servers whose tools every agent can use without signing in — add one to equip the whole agent computer"
        count={workspaceServers.length}
        loading={caps.loading}
        error={caps.error}
        reload={caps.reload}
        empty={emptyState}
        action={
          <Button size="sm" onClick={() => setAddOpen(true)} className="gap-1.5">
            <Plus className="size-3.5" />
            {t("Add MCP server")}
          </Button>
        }
      >
        {workspaceServers.map((mcp) => {
          const tools = toolNamesOf(mcp);
          const url = Object.values(mcp.servers).find((s) => s.url)?.url ?? null;
          return (
            <button
              key={mcp.id}
              type="button"
              onClick={() => setViewing(mcp)}
              className="group flex w-full items-start gap-3 rounded-xl border bg-card p-5 text-left transition-colors hover:border-foreground/20 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <McpIcon className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-sm font-medium">{mcp.name || mcp.id}</span>
                  {url ? (
                    <span className="hidden min-w-0 truncate font-mono text-[11px] text-muted-foreground sm:inline">
                      {url}
                    </span>
                  ) : null}
                </div>
                {tools.length > 0 ? (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1">
                    {tools.slice(0, TOOL_CHIPS_SHOWN).map((tool) => (
                      <code
                        key={tool.name}
                        className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                      >
                        {tool.name}
                      </code>
                    ))}
                    {tools.length > TOOL_CHIPS_SHOWN ? (
                      <span className="text-[11px] text-muted-foreground">
                        +{tools.length - TOOL_CHIPS_SHOWN}
                      </span>
                    ) : null}
                  </div>
                ) : mcp.description ? (
                  <p className="mt-0.5 line-clamp-1 text-xs leading-5 text-muted-foreground">
                    {mcp.description}
                  </p>
                ) : null}
              </div>
              <ChevronRight className="size-4 shrink-0 self-center text-muted-foreground transition-transform group-hover:translate-x-0.5" />
            </button>
          );
        })}

        {perAgentCount > 0 ? (
          <p className="px-1 pt-3 text-xs leading-relaxed text-muted-foreground">
            {t(
              "Plus {count} per-agent OAuth server(s), reviewed under Audit — those tools need each agent to sign in.",
              { count: perAgentCount },
            )}
          </p>
        ) : null}
      </CapabilityPageShell>

      <AddMcpServerDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onCreated={() => caps.reload()}
      />

      <Dialog
        open={viewing !== null}
        onOpenChange={(open) => {
          if (!open) setViewing(null);
        }}
      >
        <DialogContent className="flex max-h-[85vh] w-[min(768px,92vw)] max-w-none flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="border-b px-5 py-4 text-left">
            <DialogTitle className="flex items-center gap-2 text-base">
              <McpIcon className="size-4 shrink-0 text-muted-foreground" />
              {viewing?.name || viewing?.id}
            </DialogTitle>
            <DialogDescription className="font-mono text-[11px]">{viewing?.id}</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {viewing ? (
              <div className="space-y-4 p-4">
                <DetailSection label="Servers">
                  <div className="flex flex-col gap-2">
                    {Object.entries(viewing.servers).map(([key, server]) => (
                      <div key={key} className="rounded-lg border bg-muted/30 p-3 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{key}</span>
                          <Badge variant="secondary" className="h-4 px-1.5 text-[10px] uppercase">
                            {server.type}
                          </Badge>
                        </div>
                        {server.url ? (
                          <p className="mt-1 break-all font-mono text-[11px] text-muted-foreground">
                            {server.url}
                          </p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </DetailSection>
                {toolNamesOf(viewing).length > 0 ? (
                  <DetailSection label="Tools">
                    <ul className="flex flex-col divide-y rounded-lg border bg-background">
                      {toolNamesOf(viewing).map((tool) => (
                        <li key={tool.name} className="px-3 py-2">
                          <code className="font-mono text-[11px] text-foreground">{tool.name}</code>
                          {tool.description ? (
                            <p className="mt-0.5 line-clamp-3 text-[11px] leading-5 text-muted-foreground">
                              {tool.description}
                            </p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </DetailSection>
                ) : null}
                <DetailUsedBy users={caps.mcpUsers.get(viewing.id) ?? []} />
              </div>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
