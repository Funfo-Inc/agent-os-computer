"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useWorkspaceFetchContext } from "@/lib/api/workspace-fetch-context";
import { audioInputError, type AudioInputSettings } from "@/lib/audio-input/protocol";

export function useAudioInputSettings() {
  const apiFetch = useWorkspaceApi();
  const slug = useWorkspaceSlug();
  const embedViewer = useWorkspaceFetchContext()?.embedViewer === true;
  const client = useQueryClient();
  const queryKey = ["audio-input", slug];
  const query = useQuery({
    queryKey,
    enabled: Boolean(slug) && !embedViewer,
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await apiFetch("/api/audio-input", { cache: "no-store", signal });
      const body = await response.json();
      if (!response.ok) throw new Error(audioInputError(body.code));
      return body as AudioInputSettings;
    },
  });
  return {
    ...query,
    // Cached data must not leave a microphone active after a failed recheck.
    available: !embedViewer && !query.isError && query.data?.supported === true &&
      query.data.enabled && query.data.hasKey,
    save: async (enabled: boolean) => {
      const response = await apiFetch("/api/audio-input", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(audioInputError(body.code));
      client.setQueryData(queryKey, body as AudioInputSettings);
    },
  };
}
