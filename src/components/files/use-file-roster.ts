"use client";

import { useQuery } from "@tanstack/react-query";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import type { FileAgent } from "@/lib/files/browser-types";

export function useFileRoster(enabled = true) {
  const apiFetch = useWorkspaceApi();
  const slug = useWorkspaceSlug();
  return useQuery({
    queryKey: ["agent-files-roster", slug],
    enabled,
    queryFn: async ({ signal }): Promise<FileAgent[]> => {
      const res = await apiFetch("/api/agents?view=summary", {
        signal,
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Could not load agents.");
      const body = (await res.json()) as {
        agents: Array<{
          id: string;
          slug: string;
          name: string;
          owner_user_id: string | null;
          can_run: boolean;
          status?: string;
        }>;
      };
      return body.agents
        .filter((a) => a.status !== "archived")
        .map((a) => ({
          id: a.id,
          slug: a.slug,
          name: a.name,
          ownerUserId: a.owner_user_id,
          canRun: a.can_run === true,
        }));
    },
  });
}
