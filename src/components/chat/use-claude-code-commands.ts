"use client";

import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import {
  MAX_MENU_CLAUDE_CODE_COMMANDS,
  type ClaudeCodeCommand,
} from "@/lib/chat/claude-code-commands";
import { agentsKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

type CommandsResponse = { commands?: ClaudeCodeCommand[] | null };

const storageKeyFor = (workspaceSlug: string, agentSlug: string) =>
  `agent-os:claude-code-commands:${workspaceSlug || "current"}:${agentSlug}`;

/** A list kept in browser storage, read defensively: storage is anyone's to edit. */
function readStored(key: string | null): ClaudeCodeCommand[] {
  if (!key) return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry): entry is ClaudeCodeCommand =>
          Boolean(entry) &&
          typeof entry.name === "string" &&
          typeof entry.description === "string" &&
          (entry.argumentHint === null || typeof entry.argumentHint === "string"),
      )
      .slice(0, MAX_MENU_CLAUDE_CODE_COMMANDS);
  } catch {
    return [];
  }
}

/**
 * Claude Code's own commands for the `/` menu of an agent that drives the
 * `claude` CLI (`src/lib/chat/claude-code-commands.ts`); an empty list for any
 * other agent.
 *
 * The agent computer reads them from the agent's Claude Code, and a sleeping
 * one is never woken for it. So the last list it gave is kept in this
 * browser, per agent computer and agent, and shown until a fresh one arrives:
 * opening a chat with a sleeping agent computer still offers the commands.
 */
export function useClaudeCodeCommands(agentSlug: string | null | undefined, enabled: boolean): ClaudeCodeCommand[] {
  const workspaceSlug = useWorkspaceSlug();
  const fetchJson = useWorkspaceJsonFetcher();
  const storageKey = enabled && agentSlug ? storageKeyFor(workspaceSlug, agentSlug) : null;
  const [stored, setStored] = React.useState<{ key: string | null; commands: ClaudeCodeCommand[] }>({
    key: null,
    commands: [],
  });
  React.useEffect(() => {
    setStored({ key: storageKey, commands: readStored(storageKey) });
  }, [storageKey]);
  const query = useQuery({
    queryKey: agentsKeys.claudeCodeCommands(workspaceSlug, agentSlug ?? ""),
    queryFn: ({ signal }) =>
      fetchJson<CommandsResponse>(`/api/agents/${encodeURIComponent(agentSlug ?? "")}/claude-code-commands`, {
        signal,
      }),
    enabled: Boolean(storageKey),
    staleTime: 60_000,
    retry: false,
  });
  const fresh = query.data?.commands;
  React.useEffect(() => {
    if (!storageKey || !Array.isArray(fresh)) return;
    try {
      if (fresh.length) window.localStorage.setItem(storageKey, JSON.stringify(fresh));
      else window.localStorage.removeItem(storageKey);
    } catch {
      // Storage full or blocked: the list still shows for this visit.
    }
  }, [fresh, storageKey]);
  if (!storageKey) return EMPTY;
  if (Array.isArray(fresh)) return fresh;
  return stored.key === storageKey ? stored.commands : EMPTY;
}

const EMPTY: ClaudeCodeCommand[] = [];
