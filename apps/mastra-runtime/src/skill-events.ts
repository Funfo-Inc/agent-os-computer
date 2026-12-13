import type { loadEnv } from "./config.js";
import { callAgentOsApi } from "./tool-http.js";

/**
 * Fire-and-forget provenance events to the control plane's
 * `POST /api/runtime/skills/event` (gateway-secret auth, same shape as the
 * channel-thread mirror). The control plane maintains a `workspace_skills`
 * index — who created each skill, through which agent — that the app's skill
 * library renders; the runtime reports the moments only it can see (an agent
 * calling `skill_upsert` mid-chat, an agent-driven delete).
 *
 * Best-effort by design: a lost event only delays provenance until the
 * control plane's read-time reconciler picks the skill up (as
 * provenance-unknown), so failures are logged and swallowed — never
 * propagated into the skill operation itself. Default-skill bootstrap
 * publishes are NOT reported: the control plane recognizes baked default ids
 * on its own.
 */
export type SkillEvent = {
  kind: "upserted" | "deleted";
  skillId: string;
  name?: string | null;
  description?: string | null;
  activeVersionNumber?: number | null;
  versionCount?: number | null;
  /** Slug of the agent whose tool call authored the change, when known. */
  agentSlug?: string | null;
  /** Acting user id from the chat requestContext, when known. */
  userId?: string | null;
};

export function reportSkillEvent(
  env: ReturnType<typeof loadEnv>,
  event: SkillEvent,
): void {
  if (!env.agentOsApiUrl) return;
  void callAgentOsApi(`${env.agentOsApiUrl}/api/runtime/skills/event`, env.gatewaySecret, {
    tenantId: env.tenantId,
    ...event,
  })
    .then((response) => {
      if (!response.ok) {
        console.warn(
          `[skill-events] report failed for ${event.skillId} (HTTP ${response.status})`,
        );
      }
    })
    .catch((err) => {
      console.warn(`[skill-events] report errored for ${event.skillId}`, err);
    });
}
