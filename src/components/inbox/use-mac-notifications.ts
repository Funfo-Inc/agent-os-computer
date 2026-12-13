"use client";

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";

import { MAC_INBOX_REPORT_SIZE, macInboxReport } from "@/components/inbox/mac-inbox-report";
import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import { updateShellUrl } from "@/components/shell/navigation";
import type { InboxNotificationsResponse } from "@/components/shell/types";
import { useWorkspaceApi, useWorkspacePath, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import {
  MAC_NOTIFICATIONS_EVENT,
  macNotificationsAvailable,
  readMacNotificationsRequest,
  tellMacInbox,
} from "@/lib/mac-app";
import { notificationsKeys } from "@/lib/query/keys";

/** After the page itself reads one, the Dock's count follows this soon. */
const AFTER_READING_MS = 1_000;

/**
 * The page's half of the Mac app's notifications (local/mac/Notifications.swift).
 *
 * The app asks every half minute (`{ do: "check" }`), and the page answers
 * with the newest unread notifications of this agent computer's Inbox,
 * worded as their rows (`macInboxReport`). The app decides which are new,
 * shows a banner for them and puts the unread count on the Dock icon. When an
 * answer differs from the last one, the sidebar's count and an open Inbox
 * list catch up at once, instead of the next time the window is focused.
 *
 * The page also answers after it reads notifications itself
 * (`agent-os:inbox-changed`), so the Dock's count follows. A click on a
 * banner comes back as `{ do: "open", path, id }`: the Inbox opens that row
 * and it is marked read, as a click on the row does. A banner about another
 * agent computer than this page's loads that one's page.
 *
 * Nothing runs outside the Mac app, or in one from before it could.
 */
export function useMacNotifications() {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const toWorkspacePath = useWorkspacePath();
  const { active } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const name = active?.name ?? null;

  // The newest of each, for the handlers set up once per agent computer.
  const latest = React.useRef({ t, apiFetch, toWorkspacePath, name, queryClient });
  React.useEffect(() => {
    latest.current = { t, apiFetch, toWorkspacePath, name, queryClient };
  });

  React.useEffect(() => {
    if (!workspaceSlug || !macNotificationsAvailable()) return;
    let disposed = false;
    let running = false;
    let again = false;
    let lastSeen: string | null = null;
    let soon: ReturnType<typeof setTimeout> | null = null;

    const check = async () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        const { apiFetch, t, toWorkspacePath, name, queryClient } = latest.current;
        const res = await apiFetch(
          `/api/inbox/notifications?unread=1&limit=${MAC_INBOX_REPORT_SIZE}`,
          { cache: "no-store" },
        );
        if (!res.ok || disposed) return;
        const response = (await res.json()) as InboxNotificationsResponse;
        if (disposed) return;
        const report = macInboxReport({
          scope: workspaceSlug,
          name,
          response,
          inboxPath: toWorkspacePath("/inbox/notifications"),
          t,
          fallbackNow: Date.now(),
        });
        tellMacInbox(report);
        const seen = `${report.unread}|${report.items[0]?.id ?? ""}`;
        if (lastSeen !== null && seen !== lastSeen) {
          void queryClient.invalidateQueries({ queryKey: notificationsKeys.list(workspaceSlug) });
        }
        lastSeen = seen;
      } catch {
        // The next check tries again.
      } finally {
        running = false;
        if (again && !disposed) {
          again = false;
          void check();
        }
      }
    };

    const open = (path: string, id: string | null) => {
      const target = new URL(path, window.location.origin);
      if (target.origin !== window.location.origin) return;
      const address = `${target.pathname}${target.search}`;
      // Another agent computer's Inbox: its own page, loaded.
      if (target.pathname !== latest.current.toWorkspacePath("/inbox/notifications")) {
        window.location.assign(address);
        return;
      }
      updateShellUrl(address);
      if (!id) return;
      void latest.current
        .apiFetch(`/api/inbox/notifications/${encodeURIComponent(id)}/read`, { method: "POST", cache: "no-store" })
        .then((res) => {
          if (res.ok) window.dispatchEvent(new Event("agent-os:inbox-changed"));
        })
        .catch(() => {});
    };

    const onAsked = (event: Event) => {
      const asked = readMacNotificationsRequest((event as CustomEvent<unknown>).detail);
      if (asked?.do === "check") void check();
      else if (asked?.do === "open") open(asked.path, asked.id);
    };
    const onRead = () => {
      if (soon) clearTimeout(soon);
      soon = setTimeout(() => void check(), AFTER_READING_MS);
    };

    window.addEventListener(MAC_NOTIFICATIONS_EVENT, onAsked);
    window.addEventListener("agent-os:inbox-changed", onRead);
    return () => {
      disposed = true;
      if (soon) clearTimeout(soon);
      window.removeEventListener(MAC_NOTIFICATIONS_EVENT, onAsked);
      window.removeEventListener("agent-os:inbox-changed", onRead);
    };
  }, [workspaceSlug]);
}
