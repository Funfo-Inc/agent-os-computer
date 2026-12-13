"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import { composerSkills, type ComposerSkill, type ComposerSkillMeta } from "./skill-mention";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { AGENT_SAVED_EVENT } from "@/lib/chat/agent-events";
import { agentsKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

type SkillIndex = {
  meta?: Record<string, ComposerSkillMeta | undefined>;
};

/**
 * The skills the composer's `$` menu offers for one agent: the ids on its
 * roster row (`composerSkills`), each with its description from the skill
 * library's index, including the provenance used by its source filter.
 *
 * The index is a database read, so it is fast and leaves a sleeping agent
 * computer asleep. But it only learns about default and imported skills when
 * someone opens the Skills page, so on an agent computer where nobody has, it
 * holds a handful of rows. When it is missing one of this agent's skills, a
 * second read asks the server to fill it from the agent computer first
 * (`?reconcile=1`, which never wakes one that is asleep). That happens once:
 * afterwards the plain read is complete. An id that is still missing then
 * belongs to a skill that no longer exists, so the second read is cached for
 * longer and not repeated on every conversation.
 *
 * Until a read lands, or when neither can be made, descriptions are absent.
 * Known built-ins and tool imports can still be classified by their ids.
 *
 * Both reads are cached for minutes, so a change made meanwhile has to say so:
 * `AGENT_SAVED_EVENT` marks them (and the skill bodies read under the same
 * key) out of date. It fires when someone saves an agent in the app and when
 * an agent saves a skill or changes an agent in chat, which is how a skill
 * created with `/create-skill` gets its description and "User-created" label
 * here without a reload. The id itself arrives with the roster, which re-reads
 * on the same event.
 */
export function useComposerSkills(
  skillNames: readonly string[] | null | undefined,
): ComposerSkill[] {
  const workspaceSlug = useWorkspaceSlug();
  const fetchJson = useWorkspaceJsonFetcher();
  const queryClient = useQueryClient();
  const ids = React.useMemo(
    () => composerSkills(skillNames).map((skill) => skill.id),
    [skillNames],
  );
  const index = useQuery({
    queryKey: agentsKeys.workspaceSkills(workspaceSlug),
    queryFn: ({ signal }) => fetchJson<SkillIndex>("/api/workspace/skills", { signal }),
    enabled: ids.length > 0,
    staleTime: 5 * 60_000,
  });
  const indexed = index.data?.meta;
  const incomplete =
    index.isSuccess && ids.some((id) => !indexed || !(id in indexed));
  const filled = useQuery({
    queryKey: agentsKeys.workspaceSkillsReconciled(workspaceSlug),
    queryFn: ({ signal }) =>
      fetchJson<SkillIndex>("/api/workspace/skills?reconcile=1", { signal }),
    enabled: incomplete,
    staleTime: 30 * 60_000,
  });
  React.useEffect(() => {
    const onAgentSaved = () =>
      void queryClient.invalidateQueries({
        queryKey: agentsKeys.workspaceSkills(workspaceSlug),
      });
    window.addEventListener(AGENT_SAVED_EVENT, onAgentSaved);
    return () => window.removeEventListener(AGENT_SAVED_EVENT, onAgentSaved);
  }, [queryClient, workspaceSlug]);
  const meta = (incomplete ? filled.data?.meta : undefined) ?? indexed;
  return React.useMemo(() => composerSkills(skillNames, meta), [meta, skillNames]);
}
