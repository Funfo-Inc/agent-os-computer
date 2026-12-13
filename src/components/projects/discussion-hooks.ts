"use client";

import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import type { ProjectMentionables, ProjectTopic } from "@/components/shell/types";

import { projectsKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

import { splitDockRoster } from "./discussion-dock-roster";

/**
 * Data layer shared by the discussion docks: the project channel's anchor and
 * the project's `@`-mention directory. Message streams and mutations live in
 * `anchor-discussion-hooks.ts`, keyed by the anchor (an artifact, or the
 * project channel itself).
 */

export function useProjectTopics(projectId: string | null): {
  topics: ProjectTopic[];
  loading: boolean;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const query = useQuery({
    queryKey: projectsKeys.topics(projectId ?? ""),
    queryFn: ({ signal }) =>
      fetchJson<{ topics?: ProjectTopic[] }>(`/api/projects/${projectId}/topics`, { signal }),
    enabled: Boolean(projectId),
  });
  return { topics: query.data?.topics ?? [], loading: query.isLoading };
}

/**
 * The project channel — the project's ambient conversation, hosted on the
 * Overview and beside the Tasks board, and where the create-with-agent docks
 * post. Stored as the project's default topic row: the topics view is gone
 * (docs/plans/artifact-discussion.md, phase 3), but the row is still the
 * anchor `project_comments` are keyed on, so this resolves its id.
 */
export function useProjectChannel(projectId: string | null): {
  channel: ProjectTopic | null;
  loading: boolean;
} {
  const { topics, loading } = useProjectTopics(projectId);
  const channel = React.useMemo(
    () => topics.find((topic) => topic.is_default && !topic.archived_at) ?? null,
    [topics],
  );
  return { channel, loading };
}

export function useProjectMentionables(projectId: string | null): {
  mentionables: ProjectMentionables;
  loading: boolean;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const query = useQuery({
    queryKey: projectsKeys.mentionables(projectId ?? ""),
    queryFn: ({ signal }) =>
      fetchJson<ProjectMentionables>(`/api/projects/${projectId}/mentionables`, { signal }),
    enabled: Boolean(projectId),
    // Membership changes rarely; the composer opens instantly on a warm cache.
    staleTime: 60_000,
  });
  return {
    mentionables: query.data ?? { people: [], agents: [] },
    loading: query.isLoading,
  };
}

/**
 * The project's agents as a dock draws them — Project Managers first, then
 * the rest in roster order. The toolbar button that opens the discussion and
 * the discussion's own header show this same list.
 */
export function useDockAgents(projectId: string | null): { slug: string; name: string }[] {
  const { mentionables } = useProjectMentionables(projectId);
  return React.useMemo(() => {
    const roster = splitDockRoster(mentionables.agents);
    return [...roster.managers, ...roster.others].map((agent) => ({
      slug: agent.slug,
      name: agent.name || agent.slug,
    }));
  }, [mentionables.agents]);
}

// `useMessageThreads` lives in `@/components/discussion/stream` — it is
// surface-agnostic and shared with the ticket channel.
