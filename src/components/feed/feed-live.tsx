"use client";

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { feedKeys } from "@/lib/query/keys";
import { isLocalEdition } from "@/lib/local-edition";
import { useFeedChannels, useFeedMentionables } from "./feed-hooks";

let liveStatus = "connecting";
const listeners = new Set<() => void>();
function publishStatus(status: string) {
  liveStatus = status;
  for (const notify of listeners) notify();
}
export function useFeedLiveStatus() {
  return React.useSyncExternalStore(
    React.useCallback((listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }, []),
    () => liveStatus,
    () => "connecting",
  );
}

/** RLS-protected, body-free invalidations. Normal polling still reconciles agents. */
export function FeedLiveUpdates() {
  const { channels } = useFeedChannels();
  const { mentionables } = useFeedMentionables();
  const client = useQueryClient();
  const tenant = channels[0]?.tenant_id;
  const user = mentionables.callerUserId;
  React.useEffect(() => {
    if (!tenant || !user) return;
    // A local edition runs no Realtime service. Its ordinary polling keeps
    // the feed current, so there is nothing to reconnect to and no banner.
    if (isLocalEdition()) {
      publishStatus("polling");
      return;
    }
    publishStatus("connecting");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void client.invalidateQueries({ queryKey: feedKeys.all });
      }, 150);
    };
    const supabase = supabaseBrowser();
    const channel = supabase
      .channel(`feed:${tenant}:${user}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "feed_activity",
          filter: `user_id=eq.${user}`,
        },
        (payload) => {
          if ("tenant_id" in payload.new && payload.new.tenant_id === tenant)
            refresh();
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          publishStatus("connected");
          refresh();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT")
          publishStatus("reconnecting");
      });
    window.addEventListener("online", refresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", refresh);
      void supabase.removeChannel(channel);
    };
  }, [tenant, user, client]);
  return null;
}
