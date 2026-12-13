// The one check behind every non-public route, and what `/health` says to a
// caller who fails it.
//
// This server has a public address: the provider puts nothing in front of port
// 8080. So `/health`, which the provider's readiness probe has to reach without
// a secret, must not describe the computer. It used to return the tenant id and
// every agent's slug to anyone, which is what an outsider needs to address a
// tenant's rows and its agents by name.

import { createHash, timingSafeEqual } from "node:crypto";

/** Compare two secrets without leaking, through timing, how much matched. */
function sameSecret(presented: string, expected: string): boolean {
  // Hash first so both sides have one length: `timingSafeEqual` throws on a
  // length mismatch, and the length of the real secret is not ours to leak.
  const a = createHash("sha256").update(presented).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * Whether a request carries this computer's gateway secret, as
 * `Authorization: Bearer <secret>` or `X-Mastra-Auth: <secret>` (the control
 * plane sends both).
 *
 * An empty configured secret matches nothing: a computer that booted without
 * one answers 401 instead of accepting an empty header.
 */
export function hasGatewaySecret(
  headers: { authorization?: string | null; mastraAuth?: string | null },
  gatewaySecret: string,
): boolean {
  if (!gatewaySecret) return false;
  const bearer = headers.authorization ?? "";
  const direct = headers.mastraAuth ?? "";
  // Evaluate both, so which header was wrong is not visible either.
  const bearerOk = sameSecret(bearer, `Bearer ${gatewaySecret}`);
  const directOk = sameSecret(direct, gatewaySecret);
  return bearerOk || directOk;
}

export type HealthDetail = {
  tenantId: string;
  uptime: number;
  agents: string[];
  commandSandbox: string;
};

/**
 * The `/health` body. Without the gateway secret: that the server answers, and
 * nothing about whose it is. With it (the control plane, `pnpm ops` scripts):
 * the tenant, the agents and the command sandbox state, as before.
 */
export function healthBody(
  detail: HealthDetail,
  authenticated: boolean,
): { ok: true } | ({ ok: true; svc: "mastra-runtime" } & HealthDetail) {
  if (!authenticated) return { ok: true };
  return { ok: true, svc: "mastra-runtime", ...detail };
}
