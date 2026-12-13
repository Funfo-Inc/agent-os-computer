// The Reception project's fixed shape, shared by both planes.
//
// Every agent with a phone line gets one Reception project: a Guide page the
// owner fills in (what the agent tells callers) and a Messages table that
// `take_message` writes to. The control plane SEEDS it (at receptionist
// install and when a number is connected); the runtime READS the guide at call
// start and WRITES message rows during calls. Both must agree on the ids, the
// path and the column names. This is the real copy; the control plane keeps
// its own (src/lib/reception/schema.ts) and a parity test imports this file —
// which is why it stays dependency-free (node:crypto only), like voices.ts.
//
// The project id is DERIVED from (tenant, agent slug), never stored: seeding
// is then idempotent by construction (upsert on a known id), and the runtime
// finds an agent's Reception project with no pointer to keep in sync.

import { createHash } from "node:crypto";

export const RECEPTION_MESSAGES_TABLE_ID = "reception-messages";
export const RECEPTION_GUIDE_PATH = "pages/reception-guide.md";

export type ReceptionLocale = "en" | "ja" | "zh-CN";
export const RECEPTION_LOCALES: readonly ReceptionLocale[] = ["en", "ja", "zh-CN"];

/** A v4-shaped UUID that is a pure function of the agent it belongs to. */
export function receptionProjectId(tenantId: string, agentSlug: string): string {
  const hex = createHash("sha256").update(`reception:${tenantId}:${agentSlug}`).digest("hex");
  // Stamp the version (4) and variant (10xx) nibbles so Postgres `uuid` and
  // every UUID validator in the app accept it.
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

/** The columns `take_message` fills, by role. Column NAMES are localized. */
export type ReceptionField = "caller" | "callerId" | "callback" | "about" | "urgency" | "status";

export const RECEPTION_FIELD_ORDER: readonly ReceptionField[] = [
  "caller",
  "callerId",
  "callback",
  "about",
  "urgency",
  "status",
];

export type ReceptionUrgency = "urgent" | "normal" | "low";
export type ReceptionStatus = "new" | "calledBack" | "done";

type FieldCopy = Record<ReceptionField, string>;

export const RECEPTION_FIELD_NAMES: Record<ReceptionLocale, FieldCopy> = {
  en: {
    caller: "Caller",
    callerId: "Caller ID",
    callback: "Call back on",
    about: "About",
    urgency: "Urgency",
    status: "Status",
  },
  ja: {
    caller: "お名前",
    callerId: "発信者番号",
    callback: "折り返し先",
    about: "用件",
    urgency: "緊急度",
    status: "状況",
  },
  "zh-CN": {
    caller: "来电人",
    callerId: "来电号码",
    callback: "回电号码",
    about: "事由",
    urgency: "紧急程度",
    status: "状态",
  },
};

export const RECEPTION_URGENCY_LABELS: Record<ReceptionLocale, Record<ReceptionUrgency, string>> = {
  en: { urgent: "Urgent", normal: "Normal", low: "Low" },
  ja: { urgent: "至急", normal: "通常", low: "低" },
  "zh-CN": { urgent: "紧急", normal: "普通", low: "低" },
};

export const RECEPTION_STATUS_LABELS: Record<ReceptionLocale, Record<ReceptionStatus, string>> = {
  en: { new: "New", calledBack: "Called back", done: "Done" },
  ja: { new: "新規", calledBack: "折り返し済み", done: "完了" },
  "zh-CN": { new: "新", calledBack: "已回电", done: "已完成" },
};

export const RECEPTION_TABLE_TITLE: Record<ReceptionLocale, string> = {
  en: "Messages",
  ja: "伝言",
  "zh-CN": "留言",
};

/** The Messages table's field definitions, as the project table store takes them. */
export function receptionTableFields(
  locale: ReceptionLocale,
): Array<{ name: string; type: string; options?: string[] }> {
  const names = RECEPTION_FIELD_NAMES[locale];
  const urgency = RECEPTION_URGENCY_LABELS[locale];
  const status = RECEPTION_STATUS_LABELS[locale];
  return RECEPTION_FIELD_ORDER.map((field) => {
    if (field === "urgency") {
      return { name: names.urgency, type: "select", options: [urgency.urgent, urgency.normal, urgency.low] };
    }
    if (field === "status") {
      return { name: names.status, type: "select", options: [status.new, status.calledBack, status.done] };
    }
    return { name: names[field], type: "text" };
  });
}

/**
 * Which locale a seeded table was written in, from its column names — so the
 * runtime writes select values the table actually offers. Null when the owner
 * renamed the columns past recognition; the writer then falls back to the row
 * body, which always carries the whole message.
 */
export function detectReceptionLocale(fieldNames: string[]): ReceptionLocale | null {
  const present = new Set(fieldNames);
  let best: { locale: ReceptionLocale; hits: number } | null = null;
  for (const locale of RECEPTION_LOCALES) {
    const hits = RECEPTION_FIELD_ORDER.filter((field) =>
      present.has(RECEPTION_FIELD_NAMES[locale][field]),
    ).length;
    if (hits > 0 && (!best || hits > best.hits)) best = { locale, hits };
  }
  return best?.locale ?? null;
}
