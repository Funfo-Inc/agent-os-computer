"use client";
import * as React from "react";
import { buildFeedGroupUrl, parseShellPath, updateShellUrl } from "@/components/shell/navigation";

const subscribe = (onChange: () => void) => {
  window.addEventListener("popstate", onChange);
  return () => window.removeEventListener("popstate", onChange);
};
const snapshot = () => window.location.pathname + window.location.search;
export function useFeedLocation() {
  const href = React.useSyncExternalStore(subscribe, snapshot, () => "");
  return React.useMemo(() => {
    const [pathname, search = ""] = href.split("?");
    return { pathname, params: new URLSearchParams(search) };
  }, [href]);
}

export function setFeedParams(
  values: Record<string, string | null>,
  replace = false,
) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(values)) {
    if (value === null) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  updateShellUrl(url.pathname + url.search, replace ? "replace" : "push");
}

/**
 * Where opening a thread goes: this address with `feedThread` set.
 *
 * In Agent HQ's groups the path also names the group, because `/hq/groups`
 * alone shows the default one. Anywhere else the group is shown inside another
 * page (the Inbox opens a group notification in place) and the thread opens
 * there. Rewriting the path took the reader out of the Inbox, and since a
 * reply's notification opens its thread by itself, the Inbox's restored
 * selection sent them straight back out: the Inbox could not be reached.
 */
export function feedThreadHref(
  href: string,
  input: { workspaceSlug: string; channelId: string; threadId: string },
): string {
  const url = new URL(href, "http://localhost");
  const here = parseShellPath(url.pathname, input.workspaceSlug);
  if (here.moduleId === "chat" && here.itemLabel === "feed")
    url.pathname = buildFeedGroupUrl(input.workspaceSlug, input.channelId);
  url.searchParams.set("feedThread", input.threadId);
  return url.pathname + url.search;
}
