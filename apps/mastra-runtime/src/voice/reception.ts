// The runtime half of the Reception project (shape in reception-schema.ts):
// read the owner's guide when a call starts, write a message row when the
// caller leaves one, and ask the control plane to tell the team.
//
// All in-process — a store read or write, never a shell command — so it is
// safe on the call path. Everything degrades instead of throwing at the call:
// a missing guide means the agent answers from its prompt alone, and a message
// that cannot become a row still reaches the team through the announcement,
// which carries the whole message.

import { loadEnv } from "../config.js";
import { getProjectIndexStore } from "../projects/store.js";
import { getProjectTablesStore } from "../projects/tables.js";
import { callAgentOsApi } from "../tool-http.js";
import type { CallMessage, PhoneCallInfo } from "./call-tools.js";
import {
  detectReceptionLocale,
  RECEPTION_FIELD_NAMES,
  RECEPTION_GUIDE_PATH,
  RECEPTION_MESSAGES_TABLE_ID,
  RECEPTION_STATUS_LABELS,
  RECEPTION_URGENCY_LABELS,
  receptionProjectId,
  type ReceptionLocale,
} from "./reception-schema.js";

/** Guides past this are cut: every character rides in every session's instructions. */
const MAX_GUIDE_CHARS = 8000;

/**
 * The agent's Reception project id, or null when it has none it can reach.
 * Membership is checked against the runtime's mirror, not just existence: an
 * agent the owner removed from the project must stop reading and writing it.
 */
async function reachableReceptionProject(agentSlug: string): Promise<string | null> {
  const env = loadEnv();
  const projectId = receptionProjectId(env.tenantId, agentSlug);
  const memberOf = await getProjectIndexStore(env.root).agentMemberProjectIds(agentSlug);
  return memberOf.includes(projectId) ? projectId : null;
}

export async function readReceptionGuide(agentSlug: string): Promise<string | undefined> {
  try {
    const projectId = await reachableReceptionProject(agentSlug);
    if (!projectId) return undefined;
    const page = await getProjectIndexStore(loadEnv().root).readIn(projectId, RECEPTION_GUIDE_PATH);
    const body = page?.body?.trim();
    if (!body) return undefined;
    return body.length > MAX_GUIDE_CHARS ? `${body.slice(0, MAX_GUIDE_CHARS)}\n…` : body;
  } catch (error) {
    console.warn(`[voice/reception] could not read the guide for ${agentSlug}:`, error);
    return undefined;
  }
}

/**
 * Cells for one message, keyed by the table's ACTUAL column names. A column
 * the owner renamed is simply skipped — the row body keeps the full message.
 */
export function messageCells(
  message: CallMessage,
  fieldNames: string[],
): { cells: Record<string, unknown>; locale: ReceptionLocale } {
  const locale = detectReceptionLocale(fieldNames) ?? "en";
  const names = RECEPTION_FIELD_NAMES[locale];
  const present = new Set(fieldNames);
  const cells: Record<string, unknown> = {};
  const put = (name: string, value: string | undefined) => {
    if (value && present.has(name)) cells[name] = value;
  };
  put(names.caller, message.callerName);
  put(names.callerId, message.callerIdNumber);
  put(names.callback, message.callbackNumberAsHeard);
  put(names.about, message.reason);
  put(names.urgency, RECEPTION_URGENCY_LABELS[locale][message.urgency]);
  put(names.status, RECEPTION_STATUS_LABELS[locale].new);
  return { cells, locale };
}

export function messageBody(message: CallMessage, locale: ReceptionLocale): string {
  const names = RECEPTION_FIELD_NAMES[locale];
  const details = [
    message.callerName ? `- ${names.caller}: ${message.callerName}` : "",
    message.callerIdNumber ? `- ${names.callerId}: ${message.callerIdNumber}` : "",
    message.callbackNumberAsHeard ? `- ${names.callback}: ${message.callbackNumberAsHeard}` : "",
    `- ${names.urgency}: ${RECEPTION_URGENCY_LABELS[locale][message.urgency]}`,
  ].filter(Boolean);
  return `${details.join("\n")}\n\n${message.reason}`;
}

/**
 * Record a message: a row in the Messages table (when the agent has a
 * Reception project), then the control plane's announcement, which posts it to
 * the project's discussion and notifies its members. Rejects only when BOTH
 * failed — the caller must then hear that the message did not go through.
 */
export async function recordCallMessage(input: {
  call: PhoneCallInfo;
  message: CallMessage;
}): Promise<void> {
  const env = loadEnv();
  const { agentSlug } = input.call;
  let projectId: string | null = null;
  let rowId: string | null = null;
  try {
    projectId = await reachableReceptionProject(agentSlug);
    if (projectId) {
      const tables = getProjectTablesStore(env.root);
      const table = await tables.getTableIn(projectId, RECEPTION_MESSAGES_TABLE_ID);
      if (table) {
        const { cells, locale } = messageCells(input.message, table.fields.map((field) => field.name));
        const row = await tables.addRowIn(projectId, RECEPTION_MESSAGES_TABLE_ID, {
          cells,
          body: messageBody(input.message, locale),
          actor: agentSlug,
          actorKind: "agent",
        });
        rowId = row.id;
      }
    }
  } catch (error) {
    console.warn(`[voice/reception] could not write the message row for ${agentSlug}:`, error);
  }

  let announced = false;
  try {
    if (env.agentOsApiUrl) {
      const response = await callAgentOsApi(
        `${env.agentOsApiUrl}/api/runtime/reception/message`,
        env.gatewaySecret,
        {
          tenantId: env.tenantId,
          agentSlug,
          rowId,
          callSid: input.call.callSid,
          threadId: input.call.threadId ?? null,
          message: input.message,
        },
      );
      announced = response.ok;
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        console.warn(`[voice/reception] announcement HTTP ${response.status}: ${text.slice(0, 200)}`);
      }
    }
  } catch (error) {
    console.warn(`[voice/reception] could not announce the message for ${agentSlug}:`, error);
  }

  if (!rowId && !announced) {
    throw new Error("The message could not be recorded.");
  }
}
