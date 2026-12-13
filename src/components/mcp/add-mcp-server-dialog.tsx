"use client";

import { Loader2 } from "lucide-react";
import * as React from "react";

import { McpIcon } from "@/components/icons/emblems";

import { parseHeaderLines } from "@/components/agents/agent-detail/use-mcp-connect-form";
import { normalizeUiSlug } from "@/components/agents/utils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";

/**
 * Add a WORKSPACE MCP server — the lane for giving every agent new tools at
 * once: an internal or third-party server reached with static headers (or no
 * auth), whose tools any agent can then attach. This is deliberately the
 * none/headers half of the connect flow only. OAuth servers are the per-agent
 * lane — each agent signs in with its own account from its page — so this
 * dialog says that instead of half-implementing a workspace OAuth dance that
 * the per-agent-auth doctrine says shouldn't exist.
 */
export function AddMcpServerDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [name, setName] = React.useState("");
  const [url, setUrl] = React.useState("");
  const [headers, setHeaders] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const reset = React.useCallback(() => {
    setName("");
    setUrl("");
    setHeaders("");
    setError(null);
  }, []);

  const submit = React.useCallback(async () => {
    const id = normalizeUiSlug(name);
    if (!id || !url.trim()) {
      setError(t("Name and server URL are required."));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const parsedHeaders = parseHeaderLines(headers);
      const res = await apiFetch("/api/agents/tools/mcp-clients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          name: name.trim(),
          serverName: id,
          // The runtime accepts stdio|http; remote workspace servers are http.
          transport: "http",
          url: url.trim(),
          ...(Object.keys(parsedHeaders).length > 0 ? { headers: parsedHeaders } : {}),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? `add failed ${res.status}`);
      reset();
      onOpenChange(false);
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }, [apiFetch, headers, name, onCreated, onOpenChange, reset, t, url]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!submitting) onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-lg gap-0 p-0">
        <DialogHeader className="border-b px-5 py-4 text-left">
          <DialogTitle className="flex items-center gap-2 text-base">
            <McpIcon className="size-4 shrink-0 text-muted-foreground" />
            {t("Add MCP server")}
          </DialogTitle>
          <DialogDescription>
            {t("Agent computer-wide: any agent can attach this server's tools.")}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4 px-5 py-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {t("Name")}
            </span>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="internal-tools"
              autoFocus
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {t("Server URL")}
            </span>
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://mcp.example.com/mcp"
              className="font-mono text-xs"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {t("Static headers (optional)")}
            </span>
            <textarea
              value={headers}
              onChange={(e) => setHeaders(e.target.value)}
              placeholder={"Authorization: Bearer …\nX-Api-Key: …"}
              rows={3}
              spellCheck={false}
              className="rounded-md border bg-background px-3 py-2 font-mono text-xs shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <span className="text-[11px] leading-5 text-muted-foreground">
              {t(
                "One per line. This is the workspace-level auth — agents use the tools without signing in.",
              )}
            </span>
          </label>
          {error ? (
            <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </div>

        <DialogFooter className="gap-2 border-t px-5 py-3 sm:gap-2">
          <span className="mr-auto self-center text-[11px] leading-4 text-muted-foreground">
            {t("OAuth server? Connect it from an agent's page.")}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            {t("Cancel")}
          </Button>
          <Button size="sm" onClick={() => void submit()} disabled={submitting} className="gap-1.5">
            {submitting ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {t("Add MCP server")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
