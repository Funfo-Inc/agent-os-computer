"use client";

import * as React from "react";

import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import type { RuntimeMcpClient } from "../types";
import { normalizeUiSlug, parseEnvLines, splitShellishList } from "../utils";

interface UseMcpConnectFormOptions {
  /** The agent being edited — OAuth connections are scoped to it (per-agent auth). */
  agentSlug: string;
  selectedMcpIds: string[];
  selectedToolIds: string[];
  save: (nextToolIds?: string[], nextMcpIds?: string[]) => Promise<boolean>;
  loadSources: () => Promise<void>;
  setSelectedMcpIds: (ids: string[]) => void;
  setError: (error: string | null) => void;
  onConnected: () => void;
}

/** Parse "Header-Name: value" lines into a record (invalid lines dropped). */
export function parseHeaderLines(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (key && value) out[key] = value;
  }
  return out;
}

export function useMcpConnectForm({
  agentSlug,
  selectedMcpIds,
  selectedToolIds,
  save,
  loadSources,
  setSelectedMcpIds,
  setError,
  onConnected,
}: UseMcpConnectFormOptions) {
  const apiFetch = useWorkspaceApi();
  const [connecting, setConnecting] = React.useState(false);
  const [mcpId, setMcpId] = React.useState("");
  const [mcpName, setMcpName] = React.useState("");
  const [mcpDescription, setMcpDescription] = React.useState("");
  const [mcpTransport, setMcpTransport] = React.useState<"stdio" | "http">("stdio");
  const [mcpServerName, setMcpServerName] = React.useState("");
  const [mcpCommand, setMcpCommand] = React.useState("");
  const [mcpArgs, setMcpArgs] = React.useState("");
  const [mcpEnv, setMcpEnv] = React.useState("");
  const [mcpUrl, setMcpUrl] = React.useState("");
  const [mcpAuthMethod, setMcpAuthMethod] = React.useState<"none" | "headers" | "oauth">("none");
  const [mcpHeaders, setMcpHeaders] = React.useState("");
  const [mcpOauthScope, setMcpOauthScope] = React.useState("");
  const [mcpOauthClientId, setMcpOauthClientId] = React.useState("");
  const [mcpOauthClientSecret, setMcpOauthClientSecret] = React.useState("");

  const reset = React.useCallback(() => {
    setMcpId("");
    setMcpName("");
    setMcpDescription("");
    setMcpServerName("");
    setMcpCommand("");
    setMcpArgs("");
    setMcpEnv("");
    setMcpUrl("");
    setMcpAuthMethod("none");
    setMcpHeaders("");
    setMcpOauthScope("");
    setMcpOauthClientId("");
    setMcpOauthClientSecret("");
  }, []);

  const connectMcp = React.useCallback(async () => {
    const id = normalizeUiSlug(mcpId || mcpName);
    if (!id) {
      setError("Enter a valid MCP client ID.");
      return;
    }
    setConnecting(true);
    setError(null);
    try {
      let payload: Record<string, unknown>;
      if (mcpTransport === "stdio") {
        payload = {
          id,
          name: mcpName.trim() || id,
          description: mcpDescription.trim() || undefined,
          serverName: normalizeUiSlug(mcpServerName || id),
          transport: mcpTransport,
          command: mcpCommand.trim(),
          args: splitShellishList(mcpArgs),
          env: parseEnvLines(mcpEnv),
        };
      } else {
        payload = {
          id,
          name: mcpName.trim() || id,
          description: mcpDescription.trim() || undefined,
          serverName: normalizeUiSlug(mcpServerName || id),
          transport: mcpTransport,
          url: mcpUrl.trim(),
        };
        if (mcpAuthMethod === "headers") payload.headers = parseHeaderLines(mcpHeaders);
        if (mcpAuthMethod === "oauth") {
          payload.authType = "oauth";
          // The OAuth connection row belongs to the agent being edited
          // (per-agent auth), not to the caller's member identity.
          payload.agentSlug = agentSlug;
          if (mcpOauthScope.trim()) payload.oauthScope = mcpOauthScope.trim();
          if (mcpOauthClientId.trim()) payload.oauthClientId = mcpOauthClientId.trim();
          if (mcpOauthClientSecret.trim()) payload.oauthClientSecret = mcpOauthClientSecret.trim();
        }
      }
      const res = await apiFetch("/api/agents/tools/mcp-clients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as {
        mcpClient?: RuntimeMcpClient;
        mcpOAuth?: { authorizationUrl?: string; status?: string; error?: string };
        error?: string;
      };
      if (!res.ok || !body.mcpClient) {
        throw new Error(body.error ?? `MCP connect ${res.status}`);
      }
      // OAuth servers need a consent round-trip: open the provider's page in a
      // new tab. Connection status lives on the workspace MCP page; a server
      // stays harmless (no tools) until the sign-in completes.
      if (body.mcpOAuth?.error) {
        setError(body.mcpOAuth.error);
      } else if (body.mcpOAuth?.authorizationUrl) {
        window.open(body.mcpOAuth.authorizationUrl, "_blank", "noopener,noreferrer");
      }
      const nextMcpIds = selectedMcpIds.includes(body.mcpClient.id)
        ? selectedMcpIds
        : [...selectedMcpIds, body.mcpClient.id];
      setSelectedMcpIds(nextMcpIds);
      const saved = await save(selectedToolIds, nextMcpIds);
      await loadSources();
      reset();
      if (saved) onConnected();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnecting(false);
    }
  }, [
    agentSlug,
    apiFetch,
    loadSources,
    mcpArgs,
    mcpAuthMethod,
    mcpCommand,
    mcpDescription,
    mcpEnv,
    mcpHeaders,
    mcpId,
    mcpName,
    mcpOauthClientId,
    mcpOauthClientSecret,
    mcpOauthScope,
    mcpServerName,
    mcpTransport,
    mcpUrl,
    onConnected,
    reset,
    save,
    selectedMcpIds,
    selectedToolIds,
    setError,
    setSelectedMcpIds,
  ]);

  return {
    connecting,
    connectMcp,
    mcpId,
    setMcpId,
    mcpName,
    setMcpName,
    mcpDescription,
    setMcpDescription,
    mcpTransport,
    setMcpTransport,
    mcpServerName,
    setMcpServerName,
    mcpCommand,
    setMcpCommand,
    mcpArgs,
    setMcpArgs,
    mcpEnv,
    setMcpEnv,
    mcpUrl,
    setMcpUrl,
    mcpAuthMethod,
    setMcpAuthMethod,
    mcpHeaders,
    setMcpHeaders,
    mcpOauthScope,
    setMcpOauthScope,
    mcpOauthClientId,
    setMcpOauthClientId,
    mcpOauthClientSecret,
    setMcpOauthClientSecret,
  };
}
