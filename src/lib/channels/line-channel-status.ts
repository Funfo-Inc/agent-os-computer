/**
 * What the LINE connection card shows (the `line` lane): is the agent's LINE
 * channel connected, and which Official Account. Pure and client-safe, so the
 * card's payload type and the tests share it with the server route
 * (src/lib/channels/line-connect.ts).
 */

export type LineDmPolicy = "paired" | "open";

/** What the LINE card shows: is a channel connected, and which account. */
export type LineChannelStatus = {
  status: "active" | "error" | "disconnected";
  /** The Official Account's name, as LINE shows it. */
  displayName: string | null;
  /** Its basic ID ("@038rxjgm"), the handle people add as a friend. */
  basicId: string | null;
  dmPolicy: LineDmPolicy | null;
  updatedAt: string | null;
  error: string | null;
};

export type LineChannelRow = {
  status: string;
  external_app_id: string | null;
  metadata: unknown;
  updated_at: string | null;
};

/** Pure mapping of the stored row, exported for tests. */
export function lineChannelStatusFromRow(row: LineChannelRow | null): LineChannelStatus {
  const metadata =
    row?.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
      ? (row.metadata as Record<string, unknown>)
      : {};
  const text = (key: string) => {
    const value = metadata[key];
    return typeof value === "string" && value.trim() ? value.trim() : null;
  };
  const status = row?.status === "active" ? "active" : row?.status === "error" ? "error" : "disconnected";
  if (status === "disconnected") {
    return { status, displayName: null, basicId: null, dmPolicy: null, updatedAt: row?.updated_at ?? null, error: null };
  }
  // The basic ID is how people find the account; the bot user id (a `U…`
  // string) is the fallback the register route stores when LINE gave none.
  const externalAppId = row?.external_app_id?.trim() || null;
  const dmPolicy = text("dmPolicy");
  return {
    status,
    displayName: text("displayName"),
    basicId: externalAppId?.startsWith("@") ? externalAppId : null,
    dmPolicy: dmPolicy === "open" ? "open" : dmPolicy === "paired" ? "paired" : null,
    updatedAt: row?.updated_at ?? null,
    error: status === "error" ? text("lastError") : null,
  };
}
