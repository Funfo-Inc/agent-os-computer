import { decryptJson, type EncryptedEnvelope } from "@/lib/serverless/crypto";

/**
 * The provider-side identity of a connection, when the stored OAuth state
 * happens to carry one. MCP has no standard userinfo, but many servers issue
 * JWT access tokens (freee's does: `sub` = the freee user id) or an OIDC
 * id_token — decode locally, prefer the human-readable claims, and NEVER
 * return the token itself. Null for opaque tokens: no identity is better
 * than a guessed one.
 *
 * Shared by the tool-server audit view (`/api/agents/mcp-connections?view=holders`)
 * and the client API's agent list (src/lib/client-api/connections.ts).
 */
export function connectedAccountLabel(
  envelope: EncryptedEnvelope | null,
  /** The claims that may name the account, best first. `sub` is an id only the provider can read. */
  claimNames: readonly string[] = ["email", "preferred_username", "name", "sub"],
): string | null {
  if (!envelope) return null;
  try {
    const state = decryptJson<Record<string, unknown>>(envelope);
    const rawTokens = state.tokens ?? state;
    const tokens = (
      typeof rawTokens === "string" ? JSON.parse(rawTokens) : rawTokens
    ) as Record<string, unknown>;
    for (const name of ["id_token", "access_token"]) {
      const token = tokens[name];
      if (typeof token !== "string") continue;
      const parts = token.split(".");
      if (parts.length !== 3) continue; // opaque, not a JWT
      const claims = JSON.parse(
        Buffer.from(parts[1]!, "base64url").toString("utf-8"),
      ) as Record<string, unknown>;
      for (const key of claimNames) {
        const value = claims[key];
        if (typeof value === "string" && value) return value;
      }
    }
  } catch {
    /* undecryptable / malformed — no identity to show */
  }
  return null;
}
