import { inboxItemDigest } from "@/components/inbox/inbox-items";
import { INBOX_SELECTION_PARAM } from "@/components/inbox/use-inbox-selection";
import type { InboxNotificationsResponse } from "@/components/shell/types";
import type { MacInboxNote, MacInboxReport } from "@/lib/mac-app";

type Translate = (key: string, values?: Record<string, string | number | null | undefined>) => string;

/** How many unread notifications the page reports each time the Mac app asks. */
export const MAC_INBOX_REPORT_SIZE = 10;

/** A banner's line under its title: the Inbox row's preview, cut short. */
const BODY_MAX_CHARS = 300;

/**
 * What the page tells the Mac app about its Inbox (`tellMacInbox`): the
 * newest unread notifications, each worded as its Inbox row
 * (`inboxItemDigest`) and opening that row (`?n=`). The app decides which are
 * new (local/mac/InboxWatch.swift). Times are the server's: `createdAt` and
 * the moment it answered, so the Mac's own clock never decides what is new.
 */
export function macInboxReport({
  scope,
  name,
  response,
  inboxPath,
  t,
  fallbackNow,
}: {
  scope: string;
  name: string | null;
  response: InboxNotificationsResponse;
  /** The Inbox's page in this agent computer: `/acme/inbox/notifications`. */
  inboxPath: string;
  t: Translate;
  /** The page's clock, for a server that did not say its own. */
  fallbackNow: number;
}): MacInboxReport {
  const items = response.notifications.flatMap((notification): MacInboxNote[] => {
    if (notification.readAt) return [];
    const at = Date.parse(notification.createdAt);
    if (!Number.isFinite(at)) return [];
    const digest = inboxItemDigest(
      { kind: "notification", id: notification.id, createdAt: notification.createdAt, notification },
      t,
    );
    const body = (digest.preview ?? "").replace(/\s+/g, " ").trim();
    return [{
      id: notification.id,
      at,
      title: digest.title,
      body: body.length > BODY_MAX_CHARS ? `${body.slice(0, BODY_MAX_CHARS - 1).trimEnd()}…` : body,
      path: `${inboxPath}?${INBOX_SELECTION_PARAM}=${encodeURIComponent(notification.id)}`,
    }];
  });
  const now = Date.parse(response.server_time ?? "");
  return {
    scope,
    name,
    unread: response.unread_count ?? items.length,
    now: Number.isFinite(now) ? now : fallbackNow,
    inbox: inboxPath,
    several: t("{count} new notifications"),
    items,
  };
}
