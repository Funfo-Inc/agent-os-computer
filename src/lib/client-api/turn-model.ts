import "server-only";

import { tenantRuntimeApi } from "@/lib/runtime/client";
import type { supabaseAdmin } from "@/lib/supabase/server";

import { modelKeyName, modelProvider } from "./specialists";
import { TURN_MODEL_MIN_RUNTIME, modelKeyMissing, modelNeedsUpdate } from "./turn-model-rules";

/**
 * Whether an agent computer can answer on the model a message asked for
 * (docs/client-api.md "Choosing the model"). The id itself was checked
 * against the price list when the request was read (`request.ts`); this
 * checks the two things only the agent computer decides.
 *
 * Both checks refuse only on what they know. A version or a key that cannot
 * be read lets the message through: the turn then fails on the agent
 * computer with its own sentence, which is better than refusing a message it
 * could have answered.
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

export type TurnModelCheck =
  | { ok: true }
  | { ok: false; code: "computer_update_required" | "model_key_missing"; message: string };

const KEY_NAMES_REUSE_MS = 60_000;
const keyNames = new Map<string, { at: number; names: Set<string> }>();

/**
 * The names of the model keys in an agent computer's Keychain, or null when
 * they cannot be read now. Never wakes it: a message is answered with 202 at
 * once, and the delivery after it does the waking. Reused for a minute.
 */
async function modelKeyNames(tenantId: string, now: number): Promise<Set<string> | null> {
  const cached = keyNames.get(tenantId);
  if (cached && now - cached.at < KEY_NAMES_REUSE_MS) return cached.names;
  try {
    const body = await tenantRuntimeApi<{ secrets?: { key?: string }[] }>(tenantId, "/admin/secrets/runtime?namespace=llm", {
      passive: true,
    });
    const names = new Set((body.secrets ?? []).map((secret) => secret.key).filter((key): key is string => Boolean(key)));
    keyNames.set(tenantId, { at: now, names });
    return names;
  } catch {
    return null;
  }
}

export async function checkTurnModel(admin: SupabaseAdmin, tenantId: string, model: string): Promise<TurnModelCheck> {
  const { data: runtime } = await admin
    .from("workspace_runtimes")
    .select("runtime_image_ref")
    .eq("tenant_id", tenantId)
    .maybeSingle<{ runtime_image_ref: string | null }>();
  if (modelNeedsUpdate(runtime?.runtime_image_ref)) {
    return {
      ok: false,
      code: "computer_update_required",
      message: `Choosing a model needs agent computer ${TURN_MODEL_MIN_RUNTIME} or newer. Its owner can update it in Settings, Overview. Without model, the agent answers on its own.`,
    };
  }

  const key = modelKeyName(model);
  const names = key ? await modelKeyNames(tenantId, Date.now()) : null;
  if (modelKeyMissing(key, names)) {
    const provider = modelProvider(model) === "anthropic" ? "Anthropic" : "OpenAI";
    return {
      ok: false,
      code: "model_key_missing",
      message: `${model} needs an ${provider} key, and this agent computer has no ${key}. Its owner can add one in Settings, Keychain.`,
    };
  }
  return { ok: true };
}
