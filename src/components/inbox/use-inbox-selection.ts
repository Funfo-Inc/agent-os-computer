"use client";

import * as React from "react";

import { updateShellUrl } from "@/components/shell/navigation";

/**
 * Which notification the Inbox has open, kept in the address bar (`?n=`), so
 * the list column and the wide area agree without sharing state, Back and
 * Forward step through what was read, and a reload keeps the place.
 *
 * Read from `window.location` rather than Next's `useSearchParams`: the shell
 * changes the address with `history.pushState` (`updateShellUrl`), which Next's
 * hooks do not see. `updateShellUrl` fires a `popstate` for subscribers like
 * this one.
 */
export const INBOX_SELECTION_PARAM = "n";

/** The group view scrolls to `?message=`; it rides along with a group notification. */
const GROUP_MESSAGE_PARAM = "message";

const subscribe = (onChange: () => void) => {
  window.addEventListener("popstate", onChange);
  return () => window.removeEventListener("popstate", onChange);
};
const snapshot = () => window.location.search;
/** The rail's /inbox and direct /inbox/notifications links are the same view. */
export function inboxSelectionStorageKey(pathname: string): string {
  return `agent-os:inbox-selection:${pathname.replace(/\/inbox(?:\/notifications)?\/?$/, "/inbox")}`;
}
const storageKey = () => inboxSelectionStorageKey(window.location.pathname);

type SavedSelection = { key: string; groupMessageId?: string | null };

export function useInboxSelection() {
  const search = React.useSyncExternalStore(subscribe, snapshot, () => "");
  const selectedKey = React.useMemo(
    () => new URLSearchParams(search).get(INBOX_SELECTION_PARAM),
    [search],
  );

  /**
   * Open a row, or none with `null`. The query string starts over each time:
   * whatever the last opened view added to it (a thread, a panel, a message)
   * belongs to that view, not to the next one.
   */
  const select = React.useCallback(
    (key: string | null, options?: { replace?: boolean; groupMessageId?: string | null }) => {
      try {
        if (key) {
          window.sessionStorage.setItem(storageKey(), JSON.stringify({ key, groupMessageId: options?.groupMessageId }));
        } else {
          window.sessionStorage.removeItem(storageKey());
        }
      } catch { /* Storage may be unavailable; the URL still works. */ }
      const params = new URLSearchParams();
      if (key) params.set(INBOX_SELECTION_PARAM, key);
      if (key && options?.groupMessageId) params.set(GROUP_MESSAGE_PARAM, options.groupMessageId);
      const query = params.toString();
      updateShellUrl(
        `${window.location.pathname}${query ? `?${query}` : ""}`,
        options?.replace ? "replace" : "push",
      );
    },
    [],
  );

  const restore = React.useCallback((): SavedSelection | null => {
    try {
      const saved: unknown = JSON.parse(window.sessionStorage.getItem(storageKey()) ?? "null");
      if (!saved || typeof saved !== "object" || !("key" in saved) || typeof saved.key !== "string" || !saved.key) return null;
      return {
        key: saved.key,
        groupMessageId: "groupMessageId" in saved && typeof saved.groupMessageId === "string" ? saved.groupMessageId : null,
      };
    } catch {
      return null;
    }
  }, []);

  return { selectedKey, select, restore };
}

const DESKTOP_QUERY = "(min-width: 768px)";
const subscribeDesktop = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

/**
 * True from `md` up, where the list has its own column. Known on the first
 * client render (unlike `useIsMobile`, which starts out "desktop" and corrects
 * itself an effect later), so a phone never opens a row by itself.
 */
export function useInboxHasListColumn(): boolean {
  return React.useSyncExternalStore(
    subscribeDesktop,
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => true,
  );
}
