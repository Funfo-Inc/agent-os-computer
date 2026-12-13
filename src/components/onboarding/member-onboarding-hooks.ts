"use client";

import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import type { MessageResourceRef } from "@/components/discussion/message-resource-card";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { chatKeys, driveKeys, feedKeys, projectsKeys } from "@/lib/query/keys";
import {
  useWorkspaceJsonFetcher,
  WorkspaceFetchError,
} from "@/lib/query/use-workspace-query";

export type MemberOnboarding = {
  id: string;
  tenant_id: string;
  user_id: string;
  locale: "en" | "ja" | "zh-CN";
  channel_id: string | null;
  project_id: string | null;
  agent_manager_slug: string | null;
  project_manager_slug: string | null;
  office_agent_slug: string | null;
  table_id: string | null;
  setup_state: "pending" | "preparing" | "ready" | "error";
  step:
    | "welcome"
    | "office"
    | "project"
    | "workbook"
    | "completed"
    | "dismissed";
  error_code: string | null;
  updated_at: string;
  resource_refs: MessageResourceRef[];
  generation?: {
    status: "queued" | "running" | "succeeded" | "failed";
    request_id?: string;
    run_id?: string;
    output_object_id?: string;
    error?: string;
  } | null;
};

type OnboardingResponse = {
  enabled?: boolean;
  autoEnsure?: boolean;
  onboarding: MemberOnboarding | null;
};
export type MemberOnboardingAction =
  | "add_office"
  | "generate_workbook"
  | "finish"
  | "dismiss";

export function useMemberOnboarding(enabled = true) {
  const slug = useWorkspaceSlug();
  const fetchJson = useWorkspaceJsonFetcher();
  const client = useQueryClient();
  const queryKey = React.useMemo(
    () => ["member-onboarding", slug] as const,
    [slug],
  );
  const query = useQuery({
    queryKey,
    enabled: enabled && Boolean(slug),
    queryFn: ({ signal }) =>
      fetchJson<OnboardingResponse>("/api/onboarding", { signal }),
    retry: (count, error) =>
      !(
        error instanceof WorkspaceFetchError &&
        [401, 403, 404, 503].includes(error.status)
      ) && count < 1,
    staleTime: 5_000,
    refetchInterval: (current) => {
      const record = current.state.data?.onboarding;
      return record &&
        (record.setup_state === "pending" ||
          record.setup_state === "preparing" ||
          record.generation?.status === "queued" ||
          record.generation?.status === "running")
        ? 3_000
        : 30_000;
    },
  });
  const [pending, setPending] = React.useState<
    MemberOnboardingAction | "ensure" | null
  >(null);
  const lock = React.useRef(false);
  const requestIds = React.useRef(new Map<string, string>());

  const accept = React.useCallback(
    (result: OnboardingResponse) => {
      client.setQueryData<OnboardingResponse>(queryKey, (previous) => ({
        ...previous,
        ...result,
      }));
      void client.invalidateQueries({ queryKey: feedKeys.channels(slug) });
      if (result.onboarding?.channel_id) {
        void client.invalidateQueries({
          queryKey: feedKeys.channelMessages(result.onboarding.channel_id),
        });
        void client.invalidateQueries({
          queryKey: feedKeys.mentionables(slug, result.onboarding.channel_id),
        });
      }
      return result.onboarding;
    },
    [client, queryKey, slug],
  );

  const ensure = React.useCallback(async () => {
    if (lock.current) return null;
    lock.current = true;
    setPending("ensure");
    try {
      return accept(
        await fetchJson<OnboardingResponse>("/api/onboarding/ensure", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        }),
      );
    } finally {
      lock.current = false;
      setPending(null);
    }
  }, [accept, fetchJson]);

  const action = React.useCallback(
    async (name: MemberOnboardingAction) => {
      if (lock.current) return null;
      lock.current = true;
      setPending(name);
      const scope = `${slug}:${query.data?.onboarding?.id ?? ""}:${name}`;
      const requestId = requestIds.current.get(scope) ?? crypto.randomUUID();
      requestIds.current.set(scope, requestId);
      try {
        const result = await fetchJson<OnboardingResponse>(
          "/api/onboarding/actions",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: name, requestId }),
          },
        );
        const record = accept(result);
        // A lost HTTP response retains its key; a new explicit action after an
        // acknowledged request gets a new key (including a requested re-export).
        requestIds.current.delete(scope);
        if (name === "add_office") {
          void client.invalidateQueries({
            queryKey: chatKeys.runtimeAgents(slug),
          });
          window.dispatchEvent(new Event("agent-os:agent-saved"));
        }
        if (name === "generate_workbook") {
          void client.invalidateQueries({ queryKey: projectsKeys.all });
          void client.invalidateQueries({ queryKey: driveKeys.all });
        }
        return record;
      } finally {
        lock.current = false;
        setPending(null);
      }
    },
    [accept, client, fetchJson, query.data?.onboarding?.id, slug],
  );

  const record =
    query.error instanceof WorkspaceFetchError &&
    [401, 403, 404].includes(query.error.status)
      ? null
      : (query.data?.onboarding ?? null);
  return {
    onboarding: record,
    enabled: query.data?.enabled === true,
    autoEnsure: query.data?.autoEnsure === true,
    loading: query.isLoading,
    error: query.error,
    refresh: query.refetch,
    ensure,
    action,
    pending,
  };
}
