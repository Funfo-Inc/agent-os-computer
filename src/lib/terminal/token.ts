// Short-lived tokens that let a BROWSER open the agent computer's terminal
// socket and type into a shell in one agent's sandbox (the Mac app's
// Terminal, apps/mastra-runtime/src/terminal.ts).
//
// Same scheme as the browser takeover token (src/lib/browser/takeover-token.ts):
// the control plane has authenticated the person and checked they may run
// this agent, so it signs a canonical string with the gateway secret the
// agent computer already holds. The purpose is part of that string, so a
// voice or takeover token never opens a shell. The person is part of it too:
// the shell sees their folder inside the agent's, so who they are is signed,
// not taken from the address.
//
// The runtime copy (apps/mastra-runtime/src/terminal-token.ts) must agree
// byte for byte: the parity test next to this file imports it.

import { createHmac } from "node:crypto";

/** Only needed to OPEN the socket; the shell then lives as long as it is used. */
export const TERMINAL_TOKEN_TTL_SECONDS = 300;

export const TERMINAL_TOKEN_PURPOSE = "terminal";

export type TerminalTokenPayload = {
  tenantId: string;
  agentSlug: string;
  /** The person as the chat route names them to the agent computer: their email, or their id. */
  user: string;
  /** Unix seconds. */
  exp: number;
};

function canonical(payload: TerminalTokenPayload): string {
  // Fixed field order, never JSON.stringify over an object literal.
  return `${TERMINAL_TOKEN_PURPOSE}\n${payload.tenantId}\n${payload.agentSlug}\n${payload.user}\n${payload.exp}`;
}

export function mintTerminalToken(secret: string, payload: TerminalTokenPayload): string {
  const fields = Buffer.from(
    JSON.stringify([payload.tenantId, payload.agentSlug, payload.user, payload.exp]),
    "utf8",
  ).toString("base64url");
  const signature = createHmac("sha256", secret).update(canonical(payload)).digest("base64url");
  return `${fields}.${signature}`;
}
