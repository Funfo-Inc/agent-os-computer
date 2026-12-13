import { after } from "next/server";

import { authorizeClient, computerNotFound, computerNotReady, isReadyComputer, loadClientComputer } from "@/lib/client-api/auth";
import { describeClientComputer } from "@/lib/client-api/computers";
import { postClientMessage, resolveMentions } from "@/lib/client-api/conversations";
import { clientApiError, clientApiFailure, clientApiJson } from "@/lib/client-api/errors";
import { deliverClientEvents } from "@/lib/client-api/events";
import { takeClientFiles } from "@/lib/client-api/files";
import { CLIENT_ID_MAX_CHARS, CLIENT_REQUEST_MAX_BYTES, isClientId, parsePostMessage } from "@/lib/client-api/request";
import { checkTurnModel } from "@/lib/client-api/turn-model";
import { runTurnDispatch } from "@/lib/feed/turns/run";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// The answer itself is quick unless the message carries files, which are downloaded first (20 seconds at
// most); the rest is the room the delivery after it has to wake a sleeping agent computer.
export const maxDuration = 300;

type Params = { params: Promise<{ computer: string; conversation: string }> };

/**
 * A message that mentions agents, from a client's conversation
 * (docs/client-api.md). Answers 202 with the turns it started or joined, and
 * everything after that reaches the client as events. Sending the same
 * message id again starts nothing new, so a client retries freely.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const authorized = await authorizeClient(request);
    if (!authorized.ok) return authorized.response;
    const { admin, auth } = authorized;
    const { computer: computerId, conversation } = await params;
    const computer = await loadClientComputer(admin, auth, computerId);
    if (!computer) return computerNotFound();
    if (!isClientId(conversation)) {
      return clientApiError(400, "invalid_request", `The conversation id must be 1 to ${CLIENT_ID_MAX_CHARS} characters.`);
    }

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
    const parsed = parsePostMessage(json);
    if (!parsed.ok) return clientApiError(parsed.status, parsed.code, parsed.message);

    if (!isReadyComputer(computer)) return computerNotReady();
    if ((await describeClientComputer(admin, computer)).status !== "ready") return computerNotReady();
    const mentioned = await resolveMentions(admin, computer.tenantId, parsed.input.mentions);
    if (!mentioned.ok) {
      return clientApiError(
        404,
        "agent_not_available",
        `No agent "${mentioned.missing}" is shared with everyone on this agent computer. Read the agent list again.`,
      );
    }

    // A model the agent computer cannot run refuses the message, before a turn
    // exists that would fail on it.
    if (parsed.input.model) {
      const able = await checkTurnModel(admin, computer.tenantId, parsed.input.model);
      if (!able.ok) return clientApiError(409, able.code, able.message);
    }

    // Before anything is stored: a file that cannot be read refuses the message.
    const taken = await takeClientFiles(admin, {
      tenantId: computer.tenantId,
      computerId: computer.id,
      conversation,
      messageId: parsed.input.message.id,
      attachments: parsed.input.message.attachments,
    });
    if (!taken.ok) return clientApiError(422, "attachment_unreadable", taken.message);

    const posted = await postClientMessage(admin, {
      computer,
      conversation,
      post: parsed.input,
      agents: mentioned.agents,
      files: taken.files,
    });

    // The turns are in Postgres: delivery here is the fast path, the cron the durable one.
    after(async () => {
      try {
        await runTurnDispatch({ tenantId: computer.tenantId });
        await deliverClientEvents({ conversationId: posted.conversationId });
      } catch (error) {
        console.error("[client api] dispatch kick failed", error instanceof Error ? error.message : error);
      }
    });

    return clientApiJson({ message: { id: parsed.input.message.id }, turns: posted.turns }, 202);
  } catch (error) {
    return clientApiFailure("POST message", error);
  }
}
