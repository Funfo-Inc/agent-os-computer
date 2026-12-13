import "server-only";

import { KICKOFF_CHAR_BUDGET } from "@/lib/discussion/context-window";
import { clientConversationMemoryResource } from "@/lib/discussion/memory-resources";
import { mentionOrderLine } from "@/lib/discussion/surface-copy";
import { ACCESS_ERROR_PREFIX } from "@/lib/feed/turns/delivery";
import type { TurnPromptResult } from "@/lib/feed/turns/prompt";
import { isClientMessagePayload, joinsRunningTurn, type TurnDelivery } from "@/lib/feed/turns/types";
import { normalizeLocale } from "@/lib/i18n/locales";
import type { supabaseAdmin } from "@/lib/supabase/server";

import { CLIENT_FILES_CONTEXT_KEY, storedClientFiles } from "./file-rules";
import { clientFileHandable, computerTakesFiles, deliveryFiles } from "./files";
import {
  clientAttachmentLine,
  clientAudienceLine,
  clientConnectLine,
  clientIntroLine,
  clientMissingFilesLine,
  clientReplyInstruction,
  renderRecentContext,
  storedRecent,
} from "./prompt-copy";
import type { ClientConversationKind } from "./request";
import { agentOpenToClients } from "./specialists";

/**
 * A turn's prompt in a client's conversation (docs/client-api.md): the fourth
 * surface beside groups, project discussions and tickets
 * (src/lib/feed/turns/discussion-prompt.ts).
 *
 * Nobody here is a member of the agent computer, so the turn carries no
 * acting user: the agent computer treats it like a chat-channel turn, with
 * the tools that act for a member left out. What is checked at delivery is
 * what the client's key is allowed, as it is now: the client is still active,
 * still linked to this agent computer, and the agent is still shared with
 * everyone on it.
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/** The request-context marker of a client conversation's turn. */
export const CLIENT_CONVERSATION_TRIGGER_KIND = "client_conversation";

export async function buildClientTurnPrompt(
  admin: SupabaseAdmin,
  delivery: TurnDelivery,
  names: ReadonlyMap<string, string>,
): Promise<TurnPromptResult> {
  const { turn } = delivery;
  const redirect = joinsRunningTurn(turn);
  const denied = (reason: string): TurnPromptResult => ({
    ok: false,
    error: `${ACCESS_ERROR_PREFIX}${reason}`,
    skip: redirect,
  });
  const conversationId = turn.client_conversation_id;
  if (!conversationId) return denied("the conversation is gone");

  const { data: conversation } = await admin
    .from("client_conversations")
    .select("id, tenant_id, client_computer_id, external_id, kind, title")
    .eq("id", conversationId)
    .eq("tenant_id", turn.tenant_id)
    .maybeSingle();
  if (!conversation) return denied("the conversation is gone");
  const { data: computer } = await admin
    .from("api_client_computers")
    .select("id, client_id, locale")
    .eq("id", conversation.client_computer_id)
    .maybeSingle();
  if (!computer) return denied("this agent computer is no longer linked to the app");
  const { data: client } = await admin
    .from("api_clients")
    .select("id, name, status")
    .eq("id", computer.client_id)
    .maybeSingle();
  if (!client || client.status !== "active") return denied("the app's access was turned off");

  const { data: agent } = await admin
    .from("agents")
    .select("id, status, kind, run_visibility, tool_names")
    .eq("tenant_id", turn.tenant_id)
    .eq("id", turn.agent_id)
    .maybeSingle();
  if (!agent || agent.status === "deleted") return denied("the agent is gone");
  if (agent.run_visibility !== "public") return denied("the agent is no longer shared with everyone");
  // Asked again when the turn starts: an agent can be given a coding tool's
  // sign-in after the message that mentioned it was taken.
  if (!agentOpenToClients(agent)) return denied("the agent is not one another app can use");

  // Files, both ways, from the agent computer version that knows them
  // (file-rules.ts). An older one gets the turn as before: the files named,
  // and told to keep the whole answer in its reply.
  const takesFiles = await computerTakesFiles(admin, turn.tenant_id);

  const locale = normalizeLocale(turn.locale ?? computer.locale);
  const inputs = delivery.inputs.filter(isClientMessagePayload);
  const first = inputs[0];
  const handed = takesFiles ? await deliveryFiles(inputs) : {};
  // What did not reach the agent computer is said under the message it came
  // with, not in the turn's instructions: a message that joins a running turn
  // brings no instructions, and its files must not vanish without a word.
  const notes: Record<string, string> = {};
  for (const message of inputs) {
    const sent = storedClientFiles(message.attachments);
    const note = takesFiles
      ? clientMissingFilesLine(locale, sent.filter((file) => !clientFileHandable(file)))
      : clientAttachmentLine(locale, sent);
    if (note) notes[message.id] = note;
  }
  const lines = [
    clientIntroLine(locale, {
      kind: conversation.kind as ClientConversationKind,
      title: conversation.title,
      app: client.name,
      sender: first?.author_name ?? null,
    }),
    clientAudienceLine(locale, client.name, { files: takesFiles }),
    clientConnectLine(locale, client.name),
  ];
  const order = mentionOrderLine(locale, await mentionOrderNames(admin, delivery, names));
  if (order) lines.push("", order);
  lines.push("", clientReplyInstruction(locale));

  return {
    ok: true,
    prompt: {
      conversation: {
        key: turn.conversation_key,
        surface: "client",
        id: conversation.id,
        title: conversation.title ?? client.name,
      },
      memory: { thread: null, resource: clientConversationMemoryResource(conversation.id) },
      // No member asked: the sender is the client's user, named on the message.
      asker: null,
      requestContext: {
        tenant_id: turn.tenant_id,
        mention_author: "person",
        agent_turn_id: turn.id,
        trigger_kind: CLIENT_CONVERSATION_TRIGGER_KIND,
        client_conversation_id: conversation.id,
        // The client draws connect cards: an agent that needs an account may
        // ask for one under its reply (CONNECT_CARDS_CONTEXT_KEY in
        // agentos-turns.ts, as for a group).
        connect_cards: "1",
        // What the agent links under its reply reaches the client as a file
        // of that reply, not as a link for members (tools/file-link.ts).
        ...(takesFiles ? { [CLIENT_FILES_CONTEXT_KEY]: "1" } : {}),
        // The model the client's message asked for (TURN_MODEL_KEY in
        // eval-model.ts, runtime 0.310.0). An older agent computer ignores it,
        // which is why the route refuses a model there.
        ...(turn.model ? { turn_model: turn.model } : {}),
      },
      files: handed,
      notes,
      instructions: lines.join("\n"),
      // A redirect joins a run that already read the conversation.
      context:
        redirect || !first
          ? null
          : renderRecentContext({
              recent: storedRecent(first.recent),
              locale,
              budget: KICKOFF_CHAR_BUDGET - inputs.reduce((total, message) => total + message.body.length, 0),
            }),
    },
  };
}

/** The agents one message mentioned, in answering order, by display name. */
async function mentionOrderNames(
  admin: SupabaseAdmin,
  delivery: TurnDelivery,
  names: ReadonlyMap<string, string>,
): Promise<string[]> {
  const { data } = await admin
    .from("agent_turns")
    .select("agent_slug, created_at")
    .eq("tenant_id", delivery.turn.tenant_id)
    .eq("conversation_key", delivery.turn.conversation_key)
    .eq("trigger_message_id", delivery.turn.trigger_message_id)
    .order("created_at", { ascending: true });
  return ((data ?? []) as { agent_slug: string }[]).map((row) => names.get(`agent:${row.agent_slug}`) ?? row.agent_slug);
}
