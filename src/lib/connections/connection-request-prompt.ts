import type { ConnectionLane } from "@/lib/connections/lanes";

/**
 * The canned user turn a "Connect {brand}" composer chip sends to the agent —
 * the ask that leads to the agent posting its in-chat connect card
 * (`request_connection`). Localized like any user text, the brand too (Google
 * Business Profile has a local name); the lane id rides along in parentheses
 * because it is what the agent passes to the tool, whatever language the
 * brand is in. The purpose line (the lane's registry subtitle) says what the
 * connection unlocks.
 */
type Translate = (key: string, values?: Record<string, string | number>) => string;

export function buildConnectionRequestPrompt(t: Translate, lane: ConnectionLane): string {
  if (lane.subtitle) {
    return t("Please help me connect {brand} ({lane}) — {purpose}.", {
      brand: t(lane.brand),
      lane: lane.id,
      purpose: t(lane.subtitle),
    });
  }
  return t("Please help me connect {brand} ({lane}).", {
    brand: t(lane.brand),
    lane: lane.id,
  });
}
