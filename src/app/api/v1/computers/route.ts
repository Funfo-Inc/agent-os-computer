import { after } from "next/server";

import { authorizeClient } from "@/lib/client-api/auth";
import {
  createClientComputer,
  describeClientComputer,
  listClientComputers,
  provisionClientComputer,
} from "@/lib/client-api/computers";
import { clientApiError, clientApiFailure, clientApiJson } from "@/lib/client-api/errors";
import { deliverClientEvents } from "@/lib/client-api/events";
import { CLIENT_REQUEST_MAX_BYTES, isClientId, parseCreateComputer } from "@/lib/client-api/request";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// The answer goes out at once; the agent computer is built after it, in this
// same invocation, which is what needs the time (as `/api/admin/tenants`).
export const maxDuration = 800;

/**
 * The client's agent computers, newest first, at most 50
 * (docs/client-api.md). `?external_id=` finds the one for an organization.
 */
export async function GET(request: Request) {
  try {
    const authorized = await authorizeClient(request);
    if (!authorized.ok) return authorized.response;
    const externalId = new URL(request.url).searchParams.get("external_id");
    if (externalId !== null && !isClientId(externalId)) {
      return clientApiError(400, "invalid_request", "external_id is not a valid id.");
    }
    const computers = await listClientComputers(authorized.admin, authorized.auth, externalId);
    return clientApiJson({
      computers: await Promise.all(computers.map((computer) => describeClientComputer(authorized.admin, computer))),
      next_cursor: null,
    });
  } catch (error) {
    return clientApiFailure("GET computers", error);
  }
}

/**
 * Create an agent computer for one of the client's organizations
 * (docs/client-api.md). Answers 202 while it is being built, which takes
 * minutes; `computer.ready` or `computer.failed` follows as an event. The same
 * `external_id` again is the same computer, so a client retries freely, and a
 * creation that failed is tried again under the same id.
 */
export async function POST(request: Request) {
  try {
    const authorized = await authorizeClient(request);
    if (!authorized.ok) return authorized.response;
    const { admin, auth } = authorized;

    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > CLIENT_REQUEST_MAX_BYTES) {
      return clientApiError(413, "too_large", `The request is larger than ${CLIENT_REQUEST_MAX_BYTES} bytes.`);
    }
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return clientApiError(400, "invalid_request", "The request body must be JSON.");
    }
    const parsed = parseCreateComputer(json);
    if (!parsed.ok) return clientApiError(parsed.status, parsed.code, parsed.message);

    const result = await createClientComputer(admin, auth, parsed.input);
    if (!result.ok) {
      if (result.reason === "owner") {
        return clientApiError(400, "invalid_request", "owner.email was not accepted as an email address.");
      }
      if (result.reason === "cleanup") {
        return clientApiError(
          409,
          "computer_not_ready",
          "The last attempt for this organization failed and is still being removed. Send the request again in a minute.",
        );
      }
      return clientApiError(
        403,
        "computer_limit_reached",
        "This key has created as many agent computers as it may. Ask the Agent OS team to raise the limit.",
      );
    }
    const { computer } = result;
    if (result.created) {
      // The model keys leave this request only for the new agent computer's Keychain.
      const { modelKeys, owner } = parsed.input;
      after(async () => {
        // Nothing may escape here: an error reported from this request would carry the request, keys and all.
        try {
          await provisionClientComputer(admin, { computer, modelKeys, ownerEmail: owner.email });
          await deliverClientEvents();
        } catch (error) {
          console.error("[client api] computer creation did not settle", error instanceof Error ? error.message : "unknown error");
        }
      });
    }
    return clientApiJson(await describeClientComputer(admin, computer), result.created ? 202 : 200);
  } catch (error) {
    return clientApiFailure("POST computer", error);
  }
}
