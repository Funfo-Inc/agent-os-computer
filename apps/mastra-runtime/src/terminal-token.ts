// Runtime-side verification of the TERMINAL token: what lets a person's
// browser open `/terminal` and type into a shell in one agent's sandbox
// (terminal.ts).
//
// MUST stay byte-for-byte compatible with the control plane's mint in
// src/lib/terminal/token.ts (the parity test lives next to the mint). Same
// scheme as the browser takeover token (an HMAC over a canonical string with
// the purpose in it, so a voice or takeover token never opens a shell), with
// one more field: the person. Their folder inside the agent's is the one the
// shell sees, so it is signed, not taken from the address.

import { createHmac, timingSafeEqual } from "node:crypto";

export const TERMINAL_TOKEN_PURPOSE = "terminal";

export type TerminalTokenPayload = {
  tenantId: string;
  agentSlug: string;
  /** The person as the chat route names them to the agent computer: their email, or their id. */
  user: string;
  /** Unix seconds. */
  exp: number;
};

export type TerminalTokenVerdict =
  | { ok: true; payload: TerminalTokenPayload }
  | { ok: false; reason: "malformed" | "bad-signature" | "expired" };

function canonical(payload: TerminalTokenPayload): string {
  return `${TERMINAL_TOKEN_PURPOSE}\n${payload.tenantId}\n${payload.agentSlug}\n${payload.user}\n${payload.exp}`;
}

export function verifyTerminalToken(
  secret: string,
  token: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): TerminalTokenVerdict {
  // `<fields>.<signature>`: the fields are base64url JSON, because an email holds dots.
  const parts = token.split(".");
  if (parts.length !== 2) return { ok: false, reason: "malformed" };
  const [encoded, signature] = parts as [string, string];
  let fields: unknown;
  try {
    fields = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!Array.isArray(fields) || fields.length !== 4) return { ok: false, reason: "malformed" };
  const [tenantId, agentSlug, user, exp] = fields as unknown[];
  if (
    typeof tenantId !== "string" || !tenantId ||
    typeof agentSlug !== "string" || !agentSlug ||
    typeof user !== "string" || !user || user.includes("\n") ||
    typeof exp !== "number" || !Number.isFinite(exp)
  ) {
    return { ok: false, reason: "malformed" };
  }
  const payload: TerminalTokenPayload = { tenantId, agentSlug, user, exp };
  const expected = createHmac("sha256", secret).update(canonical(payload)).digest("base64url");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  // Signature before expiry: do not leak whether a forged token was in range.
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: "bad-signature" };
  if (exp <= nowSeconds) return { ok: false, reason: "expired" };
  return { ok: true, payload };
}
