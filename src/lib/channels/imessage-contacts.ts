import "server-only";

import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";

export { normalizePhoneNumber } from "./phone-number";

/**
 * Letting a person text an agent over iMessage (Photon).
 *
 * On Photon's shared pool (Free/Pro plans) Photon delivers nothing from a
 * number the project hasn't registered, and each registered person texts
 * their OWN assigned pool number. So every way in — a member linking their
 * phone, an editor adding someone from the Channels tab — first registers the number through
 * the agent computer (which holds the Photon secret), then opens Messages on
 * the number Photon assigned. On a dedicated line the agent computer just
 * answers with the line's number.
 */

export type ImessageContact = {
  phoneNumber: string;
  /** The number this person texts to reach the agent. */
  textNumber: string;
  lineType: "shared" | "dedicated";
  /** Opens Messages on `textNumber`, with the message typed in when one was given. */
  smsUrl: string;
};

export type ImessageContactFailure = {
  ok: false;
  status: number;
  error: string;
  /** `invalid_number` | `pool_full` | `not_connected` | `asleep` | `outdated` | `credentials` | `failed` */
  code: string;
};

function errorText(bodyText: string): { error: string | null; code: string | null } {
  try {
    const body = JSON.parse(bodyText) as { error?: unknown; code?: unknown };
    return {
      error: typeof body.error === "string" ? body.error : null,
      code: typeof body.code === "string" ? body.code : null,
    };
  } catch {
    return { error: null, code: null };
  }
}

/**
 * Register `phoneNumber` (already E.164) with the agent's Photon project, via
 * the agent computer. Wakes a sleeping agent computer: the Photon secret only
 * lives there.
 */
export async function registerImessageContact(
  tenantId: string,
  agentSlug: string,
  input: { phoneNumber: string; firstName?: string | null; message?: string | null },
): Promise<({ ok: true } & ImessageContact) | ImessageContactFailure> {
  try {
    const result = await tenantRuntimeApi<ImessageContact>(tenantId, "/admin/channels/imessage/contacts", {
      method: "POST",
      body: JSON.stringify({
        agentSlug,
        phoneNumber: input.phoneNumber,
        ...(input.firstName ? { firstName: input.firstName } : {}),
        ...(input.message ? { message: input.message } : {}),
      }),
      passive: false,
    });
    return { ok: true, ...result };
  } catch (err) {
    if (!(err instanceof RuntimeHttpError)) {
      return {
        ok: false,
        status: 502,
        error: err instanceof Error ? err.message : String(err),
        code: "failed",
      };
    }
    if (err.status === 503 && err.bodyText.includes("asleep")) {
      return {
        ok: false,
        status: 503,
        error: "The agent computer is starting up. Try again in a moment.",
        code: "asleep",
      };
    }
    if (err.status === 404) {
      return {
        ok: false,
        status: 409,
        error: "This agent computer needs an update before people can be added to iMessage.",
        code: "outdated",
      };
    }
    const parsed = errorText(err.bodyText);
    if (err.status === 409 || err.status === 422) {
      return {
        ok: false,
        status: err.status,
        error: parsed.error ?? "Couldn't add that number.",
        code: parsed.code ?? "failed",
      };
    }
    return { ok: false, status: 502, error: parsed.error ?? err.message, code: "failed" };
  }
}
