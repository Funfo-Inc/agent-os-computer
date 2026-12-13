import "server-only";

import { timingSafeEqual } from "node:crypto";

/**
 * Whether a request carries the timed-job secret (`CRON_SECRET`), which
 * `local/up.sh` makes once and hands to both the web app and `local/clock.sh`.
 * For the routes only a local edition has.
 */
export function localCronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization") ?? "";
  if (!secret || secret.length < 16 || !header.startsWith("Bearer ")) return false;
  const given = Buffer.from(header.slice("Bearer ".length));
  const wanted = Buffer.from(secret);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}
